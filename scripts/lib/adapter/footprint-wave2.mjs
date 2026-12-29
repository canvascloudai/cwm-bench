// k8s-footprint-wave2 harness (adapter 1.18.0): wait-ready, run and collect on
// the same terraform/gcp-k3s footprint_mode stack as k8s-footprint-wave1.
// One run measures bare-os, stock-k3s and then six images one at a time, each
// idle and loaded. Collect returns measurements only, never scores.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ADAPTER_VERSION } from './version.mjs';
import { redact } from './redact.mjs';
import { requireRunIdentity } from './identity.mjs';
import { loadState, updateAdapterState } from './state.mjs';
import { runRemoteShell } from './gcp.mjs';
import { K3S_BURST_REGION, K3S_BURST_ZONE_ORDER } from './k3s-catalog.mjs';
import { parseRemoteJson, readFootprintOutputs } from './footprint.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REMOTE_SCRIPT = readFileSync(path.join(HERE, 'footprint_wave2_remote.py'), 'utf8');
export const FOOTPRINT_WAVE2_REDUCE_SCRIPT = path.resolve(HERE, '../../..', 'footprint-k8s-wave2', 'node', 'wave2-reduce.py');

export const FOOTPRINT_WAVE2_CAMPAIGN = 'k8s-footprint-wave2';
export const FOOTPRINT_WAVE2_IMAGES = Object.freeze(['postgres', 'redis', 'mongo', 'prometheus', 'grafana', 'ollama']);
export const FOOTPRINT_WAVE2_STAGES = Object.freeze(['bare-os', 'stock-k3s',
  ...FOOTPRINT_WAVE2_IMAGES.flatMap((k) => [`${k}-idle`, `${k}-loaded`])]);
export const FOOTPRINT_WAVE2_SETTLE_S = 300;
export const FOOTPRINT_WAVE2_WINDOW_S = 600;
export const FOOTPRINT_WAVE2_WARMUP_S = 60;
// Load keeps running past the window end so the whole window is covered.
export const FOOTPRINT_WAVE2_LOAD_SLACK_S = 30;
export const FOOTPRINT_WAVE2_TEST_ID_RE = /^k8s-footprint-wave2-r([123])-std2([a-c]?)-(\d{8})$/;
const MACHINE = 'e2-standard-2';

const DEFAULT_READY_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_READY_POLL_MS = 15 * 1000;
const DEFAULT_RUN_POLL_MS = 20 * 1000;
// About 3.2 hours of fixed timing plus pulls, handshakes and teardown.
const DEFAULT_RUN_WAIT_MS = 7 * 60 * 60 * 1000;
const DEFAULT_LOAD_STOP_WAIT_MS = 10 * 60 * 1000;
const FETCH_BATCH = 4;
const IAP_RETRIES = 5;
const IAP_RETRY_DELAY_MS = 60 * 1000;
const TRANSIENT_IAP_RE = /\[(?:4003|4047):/;

function fail(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function runnerFault(code, message, detail) {
  return fail(code, message, { faultClass: 'runner', replaceApply: true, detail: detail || null });
}

function sleep(ms, wait) {
  return (wait || ((n) => new Promise((resolve) => setTimeout(resolve, n))))(ms);
}

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function nowMs(ctx) {
  return (ctx.deps.nowMs || Date.now)();
}

export function isFootprintWave2Scenario(spec) {
  return Boolean(spec) && spec.campaign === FOOTPRINT_WAVE2_CAMPAIGN;
}

export function parseFootprintWave2TestId(testId) {
  const match = FOOTPRINT_WAVE2_TEST_ID_RE.exec(String(testId || ''));
  if (!match) return null;
  const [, rep, replacement, stamp] = match;
  const date = new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10).replaceAll('-', '') !== stamp) return null;
  return { campaign: FOOTPRINT_WAVE2_CAMPAIGN, rep: Number(rep), arm: 'std2', machineType: MACHINE, replacement: replacement || null, stamp };
}

export function assertFootprintWave2Identity(env, fields) {
  const identity = requireRunIdentity(env, FOOTPRINT_WAVE2_CAMPAIGN);
  const parsed = parseFootprintWave2TestId(identity.campaignId);
  if (!parsed) throw fail('TEST_ID_MISMATCH', `scenario ${FOOTPRINT_WAVE2_CAMPAIGN} requires test id k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD; got ${identity.campaignId || 'unset'}`);
  if (identity.campaignId !== fields.testId) throw fail('TEST_ID_MISMATCH', `CWM_CAMPAIGN_ID ${identity.campaignId} is not this stack's test_id ${fields.testId}`);
  if (!fields.footprintMode) throw fail('FOOTPRINT_MODE_REQUIRED', 'k8s-footprint-wave2 requires terraform/gcp-k3s applied with footprint_mode = true');
  if (fields.machineType !== MACHINE) throw fail('MACHINE_TYPE_MISMATCH', `k8s-footprint-wave2 measures ${MACHINE}; stack is ${fields.machineType}`);
  if (fields.region !== K3S_BURST_REGION || !K3S_BURST_ZONE_ORDER.includes(fields.zone)) {
    throw fail('GCP_REGION_CONSTRAINT', `k8s-footprint-wave2 requires ${K3S_BURST_REGION} zones ${K3S_BURST_ZONE_ORDER.join(', ')}`);
  }
  if (Number(fields.nodeCount) !== 1) throw fail('K3S_TOPOLOGY_MISMATCH', 'k8s-footprint-wave2 is one node');
  const sha = env.CWM_MEASUREMENT_SHA;
  if (!/^[0-9a-f]{40}$/.test(sha || '') || sha !== fields.gitRef) {
    throw fail('MEASUREMENT_SHA_MISMATCH', 'CWM_MEASUREMENT_SHA must be the 40-hex app_source_git_ref of this stack');
  }
  return { ...identity, parsed, measurementSha: sha };
}

function remoteCommand(subcommand, args = []) {
  const encoded = Buffer.from(REMOTE_SCRIPT, 'utf8').toString('base64');
  return [
    'set -euo pipefail',
    `printf '%s' '${encoded}' | base64 -d > /tmp/cwm-footprint-w2-remote.py`,
    `python3 /tmp/cwm-footprint-w2-remote.py ${[subcommand, ...args].map(shellQuote).join(' ')}`,
  ].join('\n');
}

async function remoteShell(ctx, target) {
  for (let retries = 0; ; retries += 1) {
    try {
      return await runRemoteShell(ctx.deps.runGcloud, target);
    } catch (err) {
      const transient = err && err.code === 'GCP_SSH_FAILED' && TRANSIENT_IAP_RE.test(String(err.message || ''));
      if (!transient || retries >= IAP_RETRIES) throw err;
      await sleep(IAP_RETRY_DELAY_MS, ctx.deps.wait);
    }
  }
}

async function remote(ctx, fields, vm, subcommand, args = [], { rawStdout = false } = {}) {
  const name = vm === 'node' ? fields.nodeName : fields.driverName;
  const out = await remoteShell(ctx, { name, zone: fields.zone, project: fields.project, command: remoteCommand(subcommand, args), rawStdout });
  const parsed = parseRemoteJson(out.stdout);
  if (!parsed) throw runnerFault('FOOTPRINT_REMOTE_OUTPUT_INVALID', `${vm} ${subcommand} returned no JSON`);
  return parsed;
}

function requireGcloud(ctx) {
  if (typeof ctx.deps.runGcloud !== 'function') throw fail('GCP_UNAVAILABLE', 'gcloud runner is not configured');
}

function footprintNodeDir(campaignId) {
  return `/opt/cwm-bench/footprint/${campaignId}`;
}

function footprintDriverDir(campaignId, runId) {
  return `/opt/cwm-bench/results/raw/${campaignId}/${runId}`;
}

function bareOsProblems(status, sha) {
  const problems = [];
  const ready = status.footprintReady;
  if (!ready) problems.push('FOOTPRINT_READY.json missing (node not booted in footprint mode)');
  else if (ready.gitSha !== sha) problems.push('FOOTPRINT_READY.json gitSha is not the measurement SHA');
  if (status.k3sBinaryPresent || status.k3sUnitPresent) problems.push('K3s is already installed before the bare-os stage');
  if (!status.controllerPresent) problems.push('footprint controller missing from the pinned checkout');
  if (!status.cgroupV2) problems.push('cgroup v2 is not mounted');
  return problems;
}

async function bareOsGate(ctx, fields, sha) {
  const deadline = nowMs(ctx) + Number(ctx.deps.footprintReadyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
  for (;;) {
    const status = await remote(ctx, fields, 'node', 'node-status');
    const problems = bareOsProblems(status, sha);
    if (!problems.length) return status;
    // A node that booted the burst startup script never becomes a bare-OS node.
    if (status.footprintReady == null && nowMs(ctx) >= deadline) {
      throw runnerFault('FOOTPRINT_READY_TIMEOUT', `bare-OS gate timed out: ${problems.join('; ')}`, problems);
    }
    if (status.footprintReady && problems.length) {
      throw runnerFault('FOOTPRINT_BARE_OS_INVALID', `bare-OS gate failed: ${problems.join('; ')}`, problems);
    }
    if (nowMs(ctx) >= deadline) {
      throw runnerFault('FOOTPRINT_READY_TIMEOUT', `bare-OS gate timed out: ${problems.join('; ')}`, problems);
    }
    await sleep(ctx.deps.footprintReadyPollMs || DEFAULT_READY_POLL_MS, ctx.deps.wait);
  }
}

function driverProblems(status, sha) {
  const problems = [];
  if (!status.optCwmBenchPresent) problems.push('/opt/cwm-bench missing (driver bootstrap not finished)');
  if (!status.resultsRawPresent) problems.push('/opt/cwm-bench/results/raw missing (driver bootstrap not finished)');
  else if (!status.resultsRawWritable) problems.push('/opt/cwm-bench/results/raw is not writable by the SSH user');
  if (!status.loadScriptsPresent) problems.push('wave 2 load scripts missing from the pinned checkout on the driver');
  if (!status.k6Present) problems.push('k6 missing on the driver');
  if (!status.targetEnvPresent) problems.push('/opt/cwm-bench/TARGET.env missing (driver bootstrap not finished)');
  else if (sha && status.measurementSha !== sha) problems.push('driver TARGET.env CWM_MEASUREMENT_SHA is not the measurement SHA');
  return problems;
}

// Bounded wait for the driver VM bootstrap, so driver-stub-start cannot race
// cloud-init and fail with PermissionError on /opt/cwm-bench.
async function driverReadyGate(ctx, fields, sha) {
  const deadline = nowMs(ctx) + Number(ctx.deps.footprintReadyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
  for (;;) {
    const status = await remote(ctx, fields, 'driver', 'driver-status');
    const problems = driverProblems(status, sha);
    if (!problems.length) return status;
    if (nowMs(ctx) >= deadline) {
      throw runnerFault('FOOTPRINT_READY_TIMEOUT', `driver bootstrap gate timed out: ${problems.join('; ')}`, problems);
    }
    await sleep(ctx.deps.footprintReadyPollMs || DEFAULT_READY_POLL_MS, ctx.deps.wait);
  }
}

function pickDriverIp(info, nodeIp) {
  const candidates = (info.addresses || []).filter((a) => /^10\.\d+\.\d+\.\d+$/.test(a) || /^192\.168\.\d+\.\d+$/.test(a) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(a));
  if (nodeIp) {
    const prefix = nodeIp.split('.').slice(0, 3).join('.');
    const same = candidates.find((a) => a.startsWith(`${prefix}.`));
    if (same) return same;
  }
  return candidates[0] || null;
}

async function prepare(ctx) {
  const fields = await readFootprintOutputs(ctx.deps);
  const identity = assertFootprintWave2Identity(ctx.env, fields);
  return { fields, identity };
}

export function imageOfStage(stage) {
  const key = String(stage || '').replace(/-(idle|loaded)$/, '');
  return FOOTPRINT_WAVE2_IMAGES.includes(key) ? key : null;
}

export async function runFootprintWave2Scenario(ctx, spec) {
  const { fields, identity } = await prepare(ctx);
  requireGcloud(ctx);
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  const prior = (state.footprintByCampaign || {})[identity.campaignId] || null;
  if (prior && prior.runs && Object.keys(prior.runs).length) {
    throw fail('FOOTPRINT_ALREADY_RUN', 'k8s-footprint-wave2 runs once per fresh apply; replace the apply for another run');
  }
  await bareOsGate(ctx, fields, identity.measurementSha);
  await driverReadyGate(ctx, fields, identity.measurementSha);
  const driverIp = pickDriverIp(await remote(ctx, fields, 'driver', 'driver-info'), fields.nodeIp);
  if (!driverIp) throw runnerFault('FOOTPRINT_DRIVER_IP_MISSING', 'could not determine the driver internal address');
  if (!fields.nodeIp) throw fail('TERRAFORM_OUTPUT_INCOMPLETE', 'gcp-k3s outputs missing: node_internal_ip');

  const nodeDir = footprintNodeDir(identity.campaignId);
  const driverDir = footprintDriverDir(identity.campaignId, identity.runId);
  const started = await remote(ctx, fields, 'node', 'node-start', [
    nodeDir, driverIp, String(FOOTPRINT_WAVE2_SETTLE_S), String(FOOTPRINT_WAVE2_WINDOW_S), String(FOOTPRINT_WAVE2_WARMUP_S),
  ]);
  if (!started.ok) throw runnerFault('FOOTPRINT_START_FAILED', started.error || 'controller did not start');

  const deadline = nowMs(ctx) + Number(ctx.deps.footprintRunWaitMs || DEFAULT_RUN_WAIT_MS);
  const poll = ctx.deps.footprintRunPollMs || DEFAULT_RUN_POLL_MS;
  const duration = String(FOOTPRINT_WAVE2_WARMUP_S + FOOTPRINT_WAVE2_WINDOW_S + FOOTPRINT_WAVE2_LOAD_SLACK_S);
  const handled = new Set();
  const loads = {};
  let status = null;
  for (;;) {
    status = (await remote(ctx, fields, 'node', 'node-controller-status', [nodeDir])).status;
    const stateName = status && status.state;
    if (stateName === 'done') break;
    if (stateName === 'failed') {
      throw runnerFault('FOOTPRINT_STAGE_FAILED', `stage controller failed at ${status.stage || 'unknown'}: ${status.error || 'no error'}`, status);
    }
    const token = `${stateName}:${status && status.stage}`;
    if (String(stateName || '').startsWith('waiting-') && !handled.has(token)) {
      const key = imageOfStage(status.stage);
      if (!key) throw runnerFault('FOOTPRINT_STAGE_FAILED', `controller handshake for unknown stage ${status.stage}`, status);
      let marker;
      if (stateName === 'waiting-seed') {
        const seeded = await remote(ctx, fields, 'driver', 'driver-seed', [driverDir, key, fields.nodeIp]);
        if (!seeded.ok) throw runnerFault('FOOTPRINT_SEED_FAILED', `${key} could not be prepared from the driver: ${seeded.error || 'no error'}`, seeded);
        marker = 'seed-done';
      } else if (stateName === 'waiting-load') {
        const load = await remote(ctx, fields, 'driver', 'driver-load-start', [driverDir, key, fields.nodeIp, duration]);
        if (!load.ok) throw runnerFault('FOOTPRINT_LOAD_NOT_STARTED', `${key} load did not start`, load);
        marker = 'load-started';
      } else if (stateName === 'waiting-load-stop') {
        const stopBy = nowMs(ctx) + Number(ctx.deps.footprintLoadStopWaitMs ?? DEFAULT_LOAD_STOP_WAIT_MS);
        for (;;) {
          const load = await remote(ctx, fields, 'driver', 'driver-load-status', [driverDir, key]);
          if (load.complete) { loads[key] = load; break; }
          if (nowMs(ctx) >= stopBy) throw runnerFault('FOOTPRINT_LOAD_STOP_TIMEOUT', `${key} load did not finish`);
          await sleep(Math.min(poll, 10000), ctx.deps.wait);
        }
        marker = 'load-done';
      } else {
        throw runnerFault('FOOTPRINT_STAGE_FAILED', `unknown controller state ${stateName}`, status);
      }
      await remote(ctx, fields, 'node', 'node-mark', [nodeDir, marker, key]);
      handled.add(token);
    }
    if (nowMs(ctx) >= deadline) throw runnerFault('FOOTPRINT_RUN_TIMEOUT', 'stage controller did not finish before the wait deadline', status);
    await sleep(poll, ctx.deps.wait);
  }
  const missing = FOOTPRINT_WAVE2_IMAGES.filter((k) => !loads[k]);
  if (missing.length) throw runnerFault('FOOTPRINT_LOAD_NOT_STARTED', `controller finished without load for ${missing.join(', ')}`);
  const at = (ctx.now || (() => new Date()))().toISOString();
  await updateAdapterState(ctx.statePath, (next) => {
    next.footprintByCampaign = next.footprintByCampaign && typeof next.footprintByCampaign === 'object' ? next.footprintByCampaign : {};
    const entry = next.footprintByCampaign[identity.campaignId] || { runs: {} };
    entry.runs = entry.runs || {};
    entry.runs[identity.runId] = { scenario: spec.key, at, driverIp, loads };
    next.footprintByCampaign[identity.campaignId] = entry;
    next.lastRun = { scenario: spec.key, runId: identity.runId, campaignId: identity.campaignId, at };
  }, ctx.deps.fs || {});
  return {
    ok: true, adapterVersion: ADAPTER_VERSION, scenario: spec.key, cloud: 'gcp', harness: 'gcp-k3s', footprintMode: true,
    runId: identity.runId, campaignId: identity.campaignId, stages: FOOTPRINT_WAVE2_STAGES.slice(), controller: status, loads,
  };
}

function writeRawFiles(dir, files) {
  mkdirSync(dir, { recursive: true });
  const hashes = {};
  for (const [name, b64] of Object.entries(files || {})) {
    if (!/^[a-z0-9._-]+$/i.test(name)) continue;
    const bytes = gunzipSync(Buffer.from(b64, 'base64'));
    writeFileSync(path.join(dir, name), bytes);
    hashes[name] = createHash('sha256').update(bytes).digest('hex');
  }
  return hashes;
}

async function fetchAll(ctx, fields, vm, from, to) {
  const names = (await remote(ctx, fields, vm, 'list', [from])).files || [];
  const hashes = {};
  for (let i = 0; i < names.length; i += FETCH_BATCH) {
    const batch = names.slice(i, i + FETCH_BATCH);
    const got = await remote(ctx, fields, vm, 'fetch', [from, ...batch], { rawStdout: true });
    Object.assign(hashes, writeRawFiles(to, got.files));
  }
  const lost = names.filter((n) => !hashes[n]);
  if (lost.length) throw runnerFault('FOOTPRINT_RAW_MISSING', `raw files could not be collected from ${vm}: ${lost.join(', ')}`);
  return hashes;
}

export async function collectFootprintWave2Scenario(ctx, spec) {
  const { fields, identity } = await prepare(ctx);
  requireGcloud(ctx);
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  const runState = ((state.footprintByCampaign || {})[identity.campaignId] || {}).runs?.[identity.runId];
  if (!runState) throw fail('FOOTPRINT_COLLECT_RUN_MISSING', `scenario ${spec.key} requires one completed run for CWM_RUN_ID ${identity.runId} on this apply`);
  const root = ctx.env.CWM_K3S_RAW_DIR || path.join(ctx.repoRoot, 'results', 'raw');
  const dir = path.join(root, identity.campaignId, identity.runId);
  const rawSha256 = {
    ...await fetchAll(ctx, fields, 'node', footprintNodeDir(identity.campaignId), dir),
    ...await fetchAll(ctx, fields, 'driver', footprintDriverDir(identity.campaignId, identity.runId), dir),
  };
  const required = ['stages.json', 'status.json', 'samples-stock-k3s.jsonl'].filter((n) => !rawSha256[n]);
  if (required.length) throw runnerFault('FOOTPRINT_RAW_MISSING', `raw files could not be collected: ${required.join(', ')}`);

  const reducedDir = path.join(dir, 'reduced');
  const reduced = spawnSync('python3', [FOOTPRINT_WAVE2_REDUCE_SCRIPT, '--raw', dir, '--out', reducedDir,
    '--settle', String(FOOTPRINT_WAVE2_SETTLE_S), '--window', String(FOOTPRINT_WAVE2_WINDOW_S),
    '--warmup', String(FOOTPRINT_WAVE2_WARMUP_S)], { encoding: 'utf8' });
  if (reduced.status !== 0) throw runnerFault('FOOTPRINT_REDUCE_FAILED', redact(reduced.stderr || 'wave2-reduce.py failed'));
  const apply = JSON.parse(readFileSync(path.join(reducedDir, 'apply.json'), 'utf8'));
  const stages = {};
  for (const stage of FOOTPRINT_WAVE2_STAGES) {
    try {
      stages[stage] = JSON.parse(readFileSync(path.join(reducedDir, `stage-${stage}.json`), 'utf8'));
    } catch {
      stages[stage] = null;
    }
  }
  const doc = {
    schemaVersion: 'run-k8s-footprint-wave2/1',
    ok: true,
    adapterVersion: ADAPTER_VERSION,
    measurementSha: identity.measurementSha,
    campaign: FOOTPRINT_WAVE2_CAMPAIGN,
    campaign_id: identity.campaignId,
    run_id: identity.runId,
    scenario: spec.key,
    rep: identity.parsed.rep,
    replacement: identity.parsed.replacement,
    arm: 'std2',
    machineType: fields.machineType,
    driverMachineType: fields.driverMachineType,
    region: fields.region,
    zone: fields.zone,
    stages: FOOTPRINT_WAVE2_STAGES.slice(),
    timing: apply.timing,
    stageCollects: stages,
    k3sBaseline: apply.k3sBaseline,
    images: apply.images,
    loadStatus: runState.loads || null,
    pins: apply.pins,
    pinChecks: apply.pinChecks,
    covariates: { ...(apply.covariates || {}), k6Version: fields.k6Version },
    kernelOomLines: apply.kernelOomLines,
    validity: apply.validity,
    rawFiles: { directory: path.join(identity.campaignId, identity.runId), sha256: rawSha256 },
    scoring: null,
    scoringNote: 'The runner does not score. Catalog values are the median across the three reps, computed later from the raw archive.',
  };
  return { ok: true, adapterVersion: ADAPTER_VERSION, scenario: spec.key, cloud: 'gcp', harness: 'gcp-k3s', run: JSON.parse(redact(JSON.stringify(doc))) };
}

export async function waitReadyFootprintWave2(ctx, payload) {
  let fields;
  try {
    fields = await readFootprintOutputs(ctx.deps);
  } catch (err) {
    if (err.code === 'NOT_PROVISIONED') {
      payload.ok = true;
      payload.provisioned = false;
      payload.ready.note = 'No gcp-k3s terraform state; capability only.';
      return payload;
    }
    throw err;
  }
  payload.provisioned = true;
  payload.cloud = 'gcp';
  payload.harness = 'gcp-k3s';
  payload.ready.terraformOutputs = true;
  if (!fields.footprintMode) {
    payload.ok = false;
    payload.error = { code: 'FOOTPRINT_MODE_REQUIRED', message: 'k8s-footprint-wave2 requires terraform/gcp-k3s applied with footprint_mode = true' };
    return payload;
  }
  if (typeof ctx.deps.runGcloud !== 'function') {
    payload.ready.note = 'gcp-k3s outputs are present. gcloud ssh was not run.';
    return payload;
  }
  try {
    await bareOsGate(ctx, fields, fields.gitRef);
    payload.ready.bareOs = true;
  } catch (err) {
    payload.ok = false;
    payload.ready.bareOs = false;
    payload.error = { code: err.code, message: redact(err.message), faultClass: err.faultClass || null };
    return payload;
  }
  try {
    await driverReadyGate(ctx, fields, fields.gitRef);
    payload.ready.driverBootstrap = true;
  } catch (err) {
    payload.ok = false;
    payload.ready.driverBootstrap = false;
    payload.error = { code: err.code, message: redact(err.message), faultClass: err.faultClass || null };
  }
  return payload;
}
