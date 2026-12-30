// k8s-footprint-litellm-refresh harness (adapter 1.19.0): the unchanged
// k8s-footprint-wave1 protocol (same five stages, timings, load, reducer and
// validity rules) with the LiteLLM image supplied as an input:
//   CWM_LITELLM_VERSION       stable LiteLLM tag, e.g. v1.116.0
//   CWM_LITELLM_INDEX_DIGEST  sha256:<64 hex> index digest of that tag
//   CWM_LITELLM_AMD64_DIGEST  sha256:<64 hex> linux/amd64 manifest digest
// The inputs are validated before anything is started, passed to the refresh
// controller on the node, and checked again at collect against the pins the
// controller recorded. scripts/lib/adapter/footprint.mjs (wave 1) is unchanged.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ADAPTER_VERSION } from './version.mjs';
import { redact } from './redact.mjs';
import { requireRunIdentity } from './identity.mjs';
import { decodeTerraformOutput, isNoStateError } from './terraform.mjs';
import { loadState, updateAdapterState } from './state.mjs';
import { runRemoteShell } from './gcp.mjs';
import { K3S_BURST_REGION, K3S_BURST_ZONE_ORDER } from './k3s-catalog.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REMOTE_SCRIPT = readFileSync(path.join(HERE, 'footprint_refresh_remote.py'), 'utf8');
export const REFRESH_REDUCE_SCRIPT = path.resolve(HERE, '../../..', 'footprint-k8s-wave1', 'node', 'footprint-reduce.py');

export const REFRESH_CAMPAIGN = 'k8s-footprint-litellm-refresh';
export const REFRESH_SCENARIO = 'k8s-footprint-litellm-refresh';
export const REFRESH_STAGES = Object.freeze(['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded']);
export const REFRESH_SETTLE_S = 300;
export const REFRESH_WINDOW_S = 600;
export const REFRESH_WARMUP_S = 60;
export const REFRESH_RATE = 10;
export const REFRESH_MACHINE = 'e2-standard-2';
export const REFRESH_TEST_ID_RE = /^k8s-litellm-refresh-r([123])-std2([a-c]?)-(\d{8})$/;
export const REFRESH_TEST_ID_FORM = 'k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD';

// Stable LiteLLM release tags (same rule as refresh-controller.py): v1.116.0,
// 1.116.0, and the older -stable, -stable.N and -stable.patch.N forms.
// Pre-releases (-rc.N, -dev.N, nightly) and main-* aliases are refused.
export const LITELLM_STABLE_TAG_RE = /^v?\d+\.\d+\.\d+(?:-stable(?:\.\d+|\.patch\.\d+)?)?$/;
export const SHA256_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export const LITELLM_REPOSITORY = 'docker.io/litellm/litellm';
const WAVE1_LITELLM_IMAGE = 'docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110';

export function readLitellmInput(env) {
  const version = typeof env.CWM_LITELLM_VERSION === 'string' ? env.CWM_LITELLM_VERSION.trim() : '';
  const indexDigest = typeof env.CWM_LITELLM_INDEX_DIGEST === 'string' ? env.CWM_LITELLM_INDEX_DIGEST.trim() : '';
  const amd64Digest = typeof env.CWM_LITELLM_AMD64_DIGEST === 'string' ? env.CWM_LITELLM_AMD64_DIGEST.trim() : '';
  const problems = [];
  if (!LITELLM_STABLE_TAG_RE.test(version)) problems.push(`CWM_LITELLM_VERSION ${version || 'unset'} is not a stable LiteLLM tag`);
  if (!SHA256_DIGEST_RE.test(indexDigest)) problems.push(`CWM_LITELLM_INDEX_DIGEST ${indexDigest || 'unset'} is not sha256:<64 lowercase hex>`);
  if (!SHA256_DIGEST_RE.test(amd64Digest)) problems.push(`CWM_LITELLM_AMD64_DIGEST ${amd64Digest || 'unset'} is not sha256:<64 lowercase hex>`);
  if (!problems.length && indexDigest === amd64Digest) problems.push('CWM_LITELLM_INDEX_DIGEST and CWM_LITELLM_AMD64_DIGEST are identical; the index digest must name the image index');
  if (problems.length) throw fail('LITELLM_INPUT_INVALID', problems.join('; '), { problems });
  return { version, indexDigest, amd64Digest, image: LITELLM_REPOSITORY + ':' + version + '@' + indexDigest };
}

const DEFAULT_READY_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_READY_POLL_MS = 15 * 1000;
const DEFAULT_RUN_POLL_MS = 30 * 1000;
// Five stages of settle + window, installs, warm-up and margin: 3 hours.
const DEFAULT_RUN_WAIT_MS = 3 * 60 * 60 * 1000;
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

export function isFootprintRefreshScenario(spec) {
  return Boolean(spec) && spec.campaign === REFRESH_CAMPAIGN;
}

export function parseFootprintRefreshTestId(testId) {
  const match = REFRESH_TEST_ID_RE.exec(String(testId || ''));
  if (!match) return null;
  const [, rep, replacement, stamp] = match;
  const date = new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}T00:00:00Z`);
  const validDate = Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10).replaceAll('-', '') === stamp;
  if (!validDate) return null;
  return { campaign: REFRESH_CAMPAIGN, rep: Number(rep), arm: 'std2', machineType: REFRESH_MACHINE, replacement: replacement || null, stamp };
}

export function assertFootprintRefreshTestId(testId) {
  const parsed = parseFootprintRefreshTestId(testId);
  if (!parsed) {
    throw fail('TEST_ID_MISMATCH', `scenario ${REFRESH_SCENARIO} requires test id ${REFRESH_TEST_ID_FORM}; got ${testId || 'unset'}`);
  }
  return parsed;
}

export async function readFootprintOutputs(deps) {
  if (typeof deps.runTerraform !== 'function') throw fail('NOT_PROVISIONED', 'terraform runner is not configured');
  const result = await deps.runTerraform(['output', '-json']);
  if (result.code !== 0) {
    const text = `${result.stderr || ''} ${result.stdout || ''}`;
    throw fail(isNoStateError(text) ? 'NOT_PROVISIONED' : 'TERRAFORM_OUTPUT_FAILED', redact(text.trim() || 'terraform output failed'));
  }
  const text = String(result.stdout || '').trim();
  if (!text || text === '{}' || /no outputs found/i.test(`${result.stderr || ''} ${text}`)) {
    throw fail('NOT_PROVISIONED', 'no gcp-k3s terraform outputs');
  }
  const values = decodeTerraformOutput(text);
  const topology = values.topology_declaration || {};
  if (topology.harness !== 'gcp-k3s') {
    throw fail('K3S_TOPOLOGY_MISMATCH', 'terraform outputs are not a gcp-k3s stack (topology_declaration.harness)');
  }
  const fields = {
    project: values.project_id || null,
    region: values.region || topology.region || null,
    zone: values.zone || topology.zone || null,
    nodeName: values.node_name || null,
    driverName: values.driver_name || null,
    nodeIp: values.node_internal_ip || null,
    testId: topology.test_id || null,
    machineType: topology.machine_type || null,
    driverMachineType: topology.driver_machine_type || null,
    gitRef: topology.app_source_git_ref || null,
    k3sVersion: topology.k3s_version || null,
    k6Version: topology.k6_version || null,
    nodeCount: topology.node_count,
    footprintMode: values.footprint_mode === true,
    topology,
  };
  const missing = ['project', 'region', 'zone', 'nodeName', 'driverName', 'testId', 'machineType', 'gitRef']
    .filter((key) => !fields[key]);
  if (missing.length) throw fail('TERRAFORM_OUTPUT_INCOMPLETE', `gcp-k3s outputs missing: ${missing.join(', ')}`);
  return fields;
}

export function assertFootprintIdentity(env, fields) {
  const identity = requireRunIdentity(env, REFRESH_SCENARIO);
  const parsed = assertFootprintRefreshTestId(identity.campaignId);
  if (identity.campaignId !== fields.testId) {
    throw fail('TEST_ID_MISMATCH', `CWM_CAMPAIGN_ID ${identity.campaignId} is not this stack's test_id ${fields.testId}`);
  }
  if (!fields.footprintMode) {
    throw fail('FOOTPRINT_MODE_REQUIRED', 'k8s-footprint-litellm-refresh requires terraform/gcp-k3s applied with footprint_mode = true');
  }
  if (fields.machineType !== REFRESH_MACHINE) {
    throw fail('MACHINE_TYPE_MISMATCH', `k8s-footprint-litellm-refresh measures ${REFRESH_MACHINE}; stack is ${fields.machineType}`);
  }
  if (fields.region !== K3S_BURST_REGION || !K3S_BURST_ZONE_ORDER.includes(fields.zone)) {
    throw fail('GCP_REGION_CONSTRAINT', `k8s-footprint-litellm-refresh requires ${K3S_BURST_REGION} zones ${K3S_BURST_ZONE_ORDER.join(', ')}`);
  }
  if (Number(fields.nodeCount) !== 1) throw fail('K3S_TOPOLOGY_MISMATCH', 'k8s-footprint-litellm-refresh is one node');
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
    `printf '%s' '${encoded}' | base64 -d > /tmp/cwm-footprint-refresh-remote.py`,
    `python3 /tmp/cwm-footprint-refresh-remote.py ${[subcommand, ...args].map(shellQuote).join(' ')}`,
  ].join('\n');
}

export function parseRemoteJson(stdout) {
  const match = String(stdout || '').match(/---K3S_JSON---\n([\s\S]*?)\n---END_K3S_JSON---/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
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

export function refreshNodeDir(campaignId) {
  return `/opt/cwm-bench/footprint/${campaignId}`;
}

export function refreshDriverDir(campaignId, runId) {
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
  if (!status.stubPresent) problems.push('stub upstream missing from the pinned checkout on the driver');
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
  const identity = assertFootprintIdentity(ctx.env, fields);
  return { fields, identity };
}

export async function runFootprintRefreshScenario(ctx, spec) {
  const litellm = readLitellmInput(ctx.env);
  const { fields, identity } = await prepare(ctx);
  requireGcloud(ctx);
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  const prior = ((state.footprintByCampaign || {})[identity.campaignId]) || null;
  if (prior && prior.runs && Object.keys(prior.runs).length) {
    throw fail('FOOTPRINT_ALREADY_RUN', 'k8s-footprint-litellm-refresh runs once per fresh apply; replace the apply for another run');
  }
  await bareOsGate(ctx, fields, identity.measurementSha);
  await driverReadyGate(ctx, fields, identity.measurementSha);
  const driverIp = pickDriverIp(await remote(ctx, fields, 'driver', 'driver-info'), fields.nodeIp);
  if (!driverIp) throw runnerFault('FOOTPRINT_DRIVER_IP_MISSING', 'could not determine the driver internal address');
  if (!fields.nodeIp) throw fail('TERRAFORM_OUTPUT_INCOMPLETE', 'gcp-k3s outputs missing: node_internal_ip');

  const nodeDir = refreshNodeDir(identity.campaignId);
  const driverDir = refreshDriverDir(identity.campaignId, identity.runId);
  // The stub upstream runs from the start so LiteLLM can reach it as soon as it is deployed (stage 4).
  const stubAtStart = await remote(ctx, fields, 'driver', 'driver-stub-start', [driverDir]);
  if (!stubAtStart.ok) throw runnerFault('FOOTPRINT_STUB_FAILED', 'stub upstream did not answer on the driver');

  const started = await remote(ctx, fields, 'node', 'node-start', [
    nodeDir, driverIp, String(REFRESH_SETTLE_S), String(REFRESH_WINDOW_S), String(REFRESH_WARMUP_S),
    litellm.version, litellm.indexDigest, litellm.amd64Digest,
  ]);
  if (started.status && started.status.state === 'failed') {
    throw fail('LITELLM_INPUT_REFUSED', `refresh controller refused to start: ${started.status.error || 'no error'}`, { detail: started.status });
  }
  if (!started.ok) throw runnerFault('FOOTPRINT_START_FAILED', started.error || 'controller did not start');

  const deadline = nowMs(ctx) + Number(ctx.deps.footprintRunWaitMs || DEFAULT_RUN_WAIT_MS);
  const poll = ctx.deps.footprintRunPollMs || DEFAULT_RUN_POLL_MS;
  let loadStarted = false;
  let stub = null;
  let status = null;
  for (;;) {
    status = (await remote(ctx, fields, 'node', 'node-controller-status', [nodeDir])).status;
    const stateName = status && status.state;
    if (stateName === 'done') break;
    if (stateName === 'failed') {
      throw runnerFault('FOOTPRINT_STAGE_FAILED', `stage controller failed at ${status.stage || 'unknown'}: ${status.error || 'no error'}`, status);
    }
    if (stateName === 'waiting-load' && !loadStarted) {
      stub = await remote(ctx, fields, 'driver', 'driver-stub-start', [driverDir]);
      if (!stub.ok) throw runnerFault('FOOTPRINT_STUB_FAILED', 'stub upstream did not answer on the driver');
      await remote(ctx, fields, 'driver', 'driver-load-start', [
        driverDir, fields.nodeIp, String(REFRESH_RATE), String(REFRESH_WARMUP_S), String(REFRESH_WINDOW_S),
      ]);
      await remote(ctx, fields, 'node', 'node-load-started', [nodeDir]);
      loadStarted = true;
    }
    if (nowMs(ctx) >= deadline) throw runnerFault('FOOTPRINT_RUN_TIMEOUT', 'stage controller did not finish before the wait deadline', status);
    await sleep(poll, ctx.deps.wait);
  }
  if (!loadStarted) throw runnerFault('FOOTPRINT_LOAD_NOT_STARTED', 'controller finished without the loaded stage handshake');
  const load = await remote(ctx, fields, 'driver', 'driver-load-status', [driverDir]);
  const at = (ctx.now || (() => new Date()))().toISOString();
  await updateAdapterState(ctx.statePath, (next) => {
    next.footprintByCampaign = next.footprintByCampaign && typeof next.footprintByCampaign === 'object' ? next.footprintByCampaign : {};
    const entry = next.footprintByCampaign[identity.campaignId] || { runs: {} };
    entry.runs = entry.runs || {};
    entry.runs[identity.runId] = { scenario: spec.key, at, driverIp, loadStarted, k6: load, stubOk: stub ? stub.ok : null, litellm };
    next.footprintByCampaign[identity.campaignId] = entry;
    next.lastRun = { scenario: spec.key, runId: identity.runId, campaignId: identity.campaignId, at };
  }, ctx.deps.fs || {});
  return {
    ok: true,
    adapterVersion: ADAPTER_VERSION,
    scenario: spec.key,
    cloud: 'gcp',
    harness: 'gcp-k3s',
    footprintMode: true,
    runId: identity.runId,
    campaignId: identity.campaignId,
    litellmInput: litellm,
    stages: REFRESH_STAGES.slice(),
    controller: status,
    k6: load,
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

export async function collectFootprintRefreshScenario(ctx, spec) {
  const litellm = readLitellmInput(ctx.env);
  const { fields, identity } = await prepare(ctx);
  requireGcloud(ctx);
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  const runState = (((state.footprintByCampaign || {})[identity.campaignId]) || {}).runs?.[identity.runId];
  if (!runState) throw fail('FOOTPRINT_COLLECT_RUN_MISSING', `scenario ${spec.key} requires one completed run for CWM_RUN_ID ${identity.runId} on this apply`);

  const node = await remote(ctx, fields, 'node', 'node-fetch', [refreshNodeDir(identity.campaignId)], { rawStdout: true });
  const driver = await remote(ctx, fields, 'driver', 'driver-fetch', [refreshDriverDir(identity.campaignId, identity.runId)], { rawStdout: true });
  const root = ctx.env.CWM_K3S_RAW_DIR || path.join(ctx.repoRoot, 'results', 'raw');
  const dir = path.join(root, identity.campaignId, identity.runId);
  const rawSha256 = { ...writeRawFiles(dir, node.files), ...writeRawFiles(dir, driver.files) };
  const required = ['stages.json', 'samples.jsonl', 'status.json'].filter((name) => !rawSha256[name]);
  if (required.length) throw runnerFault('FOOTPRINT_RAW_MISSING', `raw files could not be collected: ${required.join(', ')}`);

  const reducedDir = path.join(dir, 'reduced');
  const reduced = spawnSync('python3', [REFRESH_REDUCE_SCRIPT, '--raw', dir, '--out', reducedDir,
    '--settle', String(REFRESH_SETTLE_S), '--window', String(REFRESH_WINDOW_S)], { encoding: 'utf8' });
  if (reduced.status !== 0) throw runnerFault('FOOTPRINT_REDUCE_FAILED', redact(reduced.stderr || 'footprint-reduce.py failed'));
  const apply = JSON.parse(readFileSync(path.join(reducedDir, 'apply.json'), 'utf8'));
  const stages = {};
  for (const stage of REFRESH_STAGES) {
    try {
      stages[stage] = JSON.parse(readFileSync(path.join(reducedDir, `stage-${stage}.json`), 'utf8'));
    } catch {
      stages[stage] = null;
    }
  }
  const validity = { ...apply.validity };
  if (runState.k6 && runState.k6.complete && runState.k6.exitCode !== 0) {
    validity.k6ExitZero = false;
    validity.valid = false;
    validity.problems = [...(validity.problems || []), 'k6ExitZero'];
  } else {
    validity.k6ExitZero = runState.k6 ? runState.k6.exitCode === 0 : null;
  }
  // The LiteLLM input must be the one this apply ran with, and the node must
  // have recorded exactly that image and digest in stages.json.
  const inputChecks = {};
  const ran = runState.litellm || null;
  inputChecks.litellmInputSameAsRun = Boolean(ran) && ran.version === litellm.version
    && ran.indexDigest === litellm.indexDigest && ran.amd64Digest === litellm.amd64Digest;
  const pins = apply.pins || {};
  inputChecks.litellmVersionMatchesInput = pins.litellmVersion === litellm.version;
  inputChecks.litellmImageMatchesInput = pins.litellmImage === litellm.image;
  inputChecks.litellmIndexDigestMatchesInput = pins.litellmIndexDigest === litellm.indexDigest;
  inputChecks.litellmAmd64DigestMatchesInput = pins.litellmAmd64Digest === litellm.amd64Digest;
  let rendered = '';
  try {
    rendered = readFileSync(path.join(dir, 'litellm.rendered.yaml'), 'utf8');
  } catch {
    rendered = '';
  }
  inputChecks.litellmManifestMatchesInput = rendered.includes(`image: ${litellm.image}`)
    && (litellm.image === WAVE1_LITELLM_IMAGE || !rendered.includes(WAVE1_LITELLM_IMAGE));
  let markers = {};
  try {
    markers = JSON.parse(readFileSync(path.join(dir, 'stages.json'), 'utf8'));
  } catch {
    markers = {};
  }
  const refreshRecord = markers.litellmRefresh || null;
  inputChecks.litellmRefreshRecordMatchesInput = Boolean(refreshRecord) && refreshRecord.litellmImage === litellm.image
    && refreshRecord.litellmAmd64Digest === litellm.amd64Digest;
  const imageId = String((apply.covariates || {}).litellmImageId || '');
  inputChecks.litellmImageIdMatchesInput = imageId.includes(litellm.indexDigest) || imageId.includes(litellm.amd64Digest);
  for (const [name, ok] of Object.entries(inputChecks)) {
    validity[name] = ok;
    if (!ok) {
      validity.valid = false;
      validity.problems = [...(validity.problems || []), name];
    }
  }
  const doc = {
    schemaVersion: 'run-k8s-footprint-litellm-refresh/1',
    ok: true,
    adapterVersion: ADAPTER_VERSION,
    measurementSha: identity.measurementSha,
    campaign: REFRESH_CAMPAIGN,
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
    stages: REFRESH_STAGES.slice(),
    timing: apply.timing,
    stageCollects: stages,
    components: apply.components,
    litellm: apply.litellm,
    loadedStage: { ...apply.loadedStage, k6Status: runState.k6 || null, stubOk: runState.stubOk },
    pins: apply.pins,
    litellmInput: litellm,
    litellmRefresh: refreshRecord,
    litellmInputChecks: inputChecks,
    covariates: { ...(apply.covariates || {}), k6Version: fields.k6Version },
    kernelOomLines: apply.kernelOomLines,
    validity,
    rawFiles: { directory: path.join(identity.campaignId, identity.runId), sha256: rawSha256 },
    scoring: null,
    scoringNote: 'The runner does not score. Catalog values are the median across the three reps, computed later from the raw archive.',
  };
  return { ok: true, adapterVersion: ADAPTER_VERSION, scenario: spec.key, cloud: 'gcp', harness: 'gcp-k3s', run: JSON.parse(redact(JSON.stringify(doc))) };
}

export async function waitReadyFootprintRefresh(ctx, payload) {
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
    payload.error = { code: 'FOOTPRINT_MODE_REQUIRED', message: 'k8s-footprint-litellm-refresh requires terraform/gcp-k3s applied with footprint_mode = true' };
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
