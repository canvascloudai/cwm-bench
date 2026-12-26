// k3s-burst-fit-v1 / k3s-burst-holdout-v1 harness: wait-ready, run and collect
// for one K3s node plus one driver VM (terraform/gcp-k3s). It follows
// typical/k3s-burst-fit-v1/PREREGISTRATION.md ("Rung timing", "Measurements",
// "Replacement"). The adapter never scores; collect returns measurements only.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ADAPTER_VERSION } from './version.mjs';
import { redact } from './redact.mjs';
import { requireRunIdentity } from './identity.mjs';
import { assertLadderPosition, ladderHistory, resolveLadder } from './ladder.mjs';
import { decodeTerraformOutput, isNoStateError } from './terraform.mjs';
import { loadState, updateAdapterState } from './state.mjs';
import { averageRatioPercent, gcloudJson, runRemoteShell, vmCpuFilter } from './gcp.mjs';
import { createProcessRunner } from './exec.mjs';
import {
  K3S_BURST_BASELINE_S,
  K3S_BURST_RECOVERY_S,
  K3S_BURST_REGION,
  K3S_BURST_SCORED_S,
  K3S_BURST_ZONE_ORDER,
  assertK3sBurstTestId,
  k3sWorkloadDir,
} from './k3s-catalog.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REMOTE_SCRIPT = readFileSync(path.join(HERE, 'k3s_remote.py'), 'utf8');
const METRICS_SCRIPT = path.join(HERE, 'k3s_metrics.py');

export const K3S_GATE_MARGIN_MIB = 128;
export const K3S_READY_STATUS_SECONDS = 60;
export const K3S_BASELINE_GATE_SECONDS = 120;
export const K3S_BASELINE_GATE_ATTEMPTS = 2;
// One rung is 120 s baseline + 600 s scored + 600 s recovery = 22 minutes.
export const K3S_RUNG_SECONDS = K3S_BURST_BASELINE_S + K3S_BURST_SCORED_S + K3S_BURST_RECOVERY_S;
const DEFAULT_READY_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_READY_POLL_MS = 15 * 1000;
const DEFAULT_K6_POLL_MS = 30 * 1000;
const DEFAULT_K6_WAIT_MS = (K3S_RUNG_SECONDS + 10 * 60) * 1000;

function fail(code, message, extra = {}) {
  const err = new Error(message);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

// A runner or infrastructure fault replaces the whole apply (prereg
// "Replacement"); it is never a result.
function runnerFault(code, message, detail) {
  return fail(code, message, { faultClass: 'runner', replaceApply: true, detail: detail || null });
}

function sleep(ms, wait) {
  return (wait || ((n) => new Promise((resolve) => setTimeout(resolve, n))))(ms);
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function nowMs(ctx) {
  return (ctx.deps.nowMs || Date.now)();
}

export function loadFrozenWorkload(repoRoot, workloadDir = 'app-k3s-burst') {
  const file = path.join(repoRoot, workloadDir, 'workload.json');
  const text = readFileSync(file, 'utf8');
  const workload = JSON.parse(text);
  const hasNull = (value) => value === null ||
    (value && typeof value === 'object' && Object.values(value).some(hasNull));
  if (workload.status !== 'frozen' || hasNull(workload)) {
    throw fail('WORKLOAD_CONSTANTS_PENDING', `${workloadDir}/workload.json is not frozen`);
  }
  return { workload, sha256: createHash('sha256').update(text).digest('hex') };
}

export async function readK3sOutputs(deps) {
  if (typeof deps.runTerraform !== 'function') {
    throw fail('NOT_PROVISIONED', 'terraform runner is not configured');
  }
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
    nodeInstanceId: values.node_instance_id == null ? null : String(values.node_instance_id),
    testId: topology.test_id || null,
    machineType: topology.machine_type || null,
    driverMachineType: topology.driver_machine_type || null,
    arm: topology.arm || null,
    gitRef: topology.app_source_git_ref || null,
    k3sVersion: topology.k3s_version || null,
    k6Version: topology.k6_version || null,
    nodeCount: topology.node_count,
    topology,
  };
  const missing = ['project', 'region', 'zone', 'nodeName', 'driverName', 'testId', 'machineType', 'gitRef']
    .filter((key) => !fields[key]);
  if (missing.length) throw fail('TERRAFORM_OUTPUT_INCOMPLETE', `gcp-k3s outputs missing: ${missing.join(', ')}`);
  return fields;
}

// Identity: the apply id names campaign, rep, arm and replacement; it must be
// the stack's test_id, its arm must be the stack's machine type, and the
// stack must be in us-central1 on a rotation zone at the measurement pin.
export function assertK3sIdentity(spec, env, fields) {
  const identity = requireRunIdentity(env, spec.key);
  const parsed = assertK3sBurstTestId(spec, identity.campaignId);
  if (identity.campaignId !== fields.testId) {
    throw fail('TEST_ID_MISMATCH', `CWM_CAMPAIGN_ID ${identity.campaignId} is not this stack's test_id ${fields.testId}`);
  }
  if (parsed.machineType !== fields.machineType) {
    throw fail('MACHINE_TYPE_MISMATCH', `apply id arm ${parsed.arm} is ${parsed.machineType}; stack is ${fields.machineType}`);
  }
  if (fields.region !== K3S_BURST_REGION || !K3S_BURST_ZONE_ORDER.includes(fields.zone)) {
    throw fail('GCP_REGION_CONSTRAINT', `k3s-burst requires ${K3S_BURST_REGION} zones ${K3S_BURST_ZONE_ORDER.join(', ')}`);
  }
  if (Number(fields.nodeCount) !== 1) throw fail('K3S_TOPOLOGY_MISMATCH', 'k3s-burst is one K3s node');
  const sha = env.CWM_MEASUREMENT_SHA;
  if (!/^[0-9a-f]{40}$/.test(sha || '') || sha !== fields.gitRef) {
    throw fail('MEASUREMENT_SHA_MISMATCH', 'CWM_MEASUREMENT_SHA must be the 40-hex app_source_git_ref of this stack');
  }
  return { ...identity, parsed, measurementSha: sha };
}

function installRemoteLines() {
  const encoded = Buffer.from(REMOTE_SCRIPT, 'utf8').toString('base64');
  return [
    'set -euo pipefail',
    `printf '%s' '${encoded}' | base64 -d > /tmp/cwm-k3s-remote.py`,
  ];
}

function remoteCommand(subcommand, args = []) {
  return [
    ...installRemoteLines(),
    `python3 /tmp/cwm-k3s-remote.py ${[subcommand, ...args].map(shellQuote).join(' ')}`,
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

// Transient IAP tunnel failures on a fresh or briefly unreachable VM:
// 4003 'failed to connect to backend' and 4047 'Failed to lookup instance'.
// They happen before the remote command runs, so the same command is retried,
// at most K3S_IAP_RETRIES times, K3S_IAP_RETRY_DELAY_MS apart. Any other SSH
// failure is not retried.
export const K3S_IAP_RETRIES = 5;
export const K3S_IAP_RETRY_DELAY_MS = 60 * 1000;
const TRANSIENT_IAP_RE = /\[(?:4003|4047):/;

export function isTransientIapFailure(err) {
  return Boolean(err) && err.code === 'GCP_SSH_FAILED' && TRANSIENT_IAP_RE.test(String(err.message || ''));
}

async function k3sRemoteShell(ctx, target) {
  for (let retries = 0; ; retries += 1) {
    try {
      return await runRemoteShell(ctx.deps.runGcloud, target);
    } catch (err) {
      if (!isTransientIapFailure(err) || retries >= K3S_IAP_RETRIES) throw err;
      await sleep(K3S_IAP_RETRY_DELAY_MS, ctx.deps.wait);
    }
  }
}

// rawStdout: driver-fetch and node-fetch return base64 file payloads. The
// generic stdout redaction replaces 40-character mixed-case base64 slices with
// [REDACTED_SECRET], which corrupts those payloads, so the fetch path skips it.
// The payload is parsed, never printed; SSH errors stay redacted.
async function remote(ctx, fields, vm, subcommand, args, { rawStdout = false } = {}) {
  const name = vm === 'node' ? fields.nodeName : fields.driverName;
  const out = await k3sRemoteShell(ctx, {
    name, zone: fields.zone, project: fields.project, command: remoteCommand(subcommand, args), rawStdout,
  });
  const parsed = parseRemoteJson(out.stdout);
  if (!parsed) {
    const hint = rawStdout && out.stdout.includes('[REDACTED_SECRET]') ? ' (stdout was redacted in transit)' : '';
    throw fail('K3S_REMOTE_OUTPUT_INVALID', `${vm} ${subcommand} returned no JSON${hint}`);
  }
  return parsed;
}

function requireGcloud(ctx) {
  if (typeof ctx.deps.runGcloud !== 'function') throw fail('GCP_UNAVAILABLE', 'gcloud runner is not configured');
  return ctx.deps.runGcloud;
}

function readyProblems(node, gate, sha, workloadSha) {
  const problems = [];
  if (!node.nodeReady) problems.push('node not Ready');
  if (!node.traefikReady) problems.push('Traefik not ready');
  if (node.appPods !== 1 || !node.pod || !node.pod.ready) problems.push('app pod not Ready');
  if (node.pod && node.pod.gitSha !== sha) problems.push('app pod GIT_SHA is not the measurement SHA');
  if (!node.samplerActive) problems.push('guest sampler not running');
  if (!node.readyInfo || node.readyInfo.gitSha !== sha) problems.push('READY.json missing or wrong SHA');
  if (gate) {
    if (!gate.ok) problems.push(`/status failed ${gate.failures} of ${gate.attempts} from the driver`);
    if (gate.healthGitSha !== sha) problems.push('/healthz gitSha is not the measurement SHA');
    if (gate.workloadSha256 !== workloadSha) problems.push('driver workload.json differs from the pinned file');
  }
  return problems;
}

// K3s-ready gate (prereg): node Ready, Traefik ready, app pod Ready at the
// pinned SHA, /status answering from the driver for 60 consecutive seconds,
// sampler running. A timeout is a runner fault.
export async function k3sReadyGate(ctx, fields, identity, workloadSha) {
  const deadline = nowMs(ctx) + Number(ctx.deps.k3sReadyTimeoutMs || DEFAULT_READY_TIMEOUT_MS);
  let last = null;
  for (;;) {
    const node = await remote(ctx, fields, 'node', 'node-ready');
    let gate = null;
    let problems = readyProblems(node, null, identity.measurementSha, workloadSha);
    if (!problems.length) {
      gate = await remote(ctx, fields, 'driver', 'driver-gate', [String(K3S_READY_STATUS_SECONDS), '1', '5']);
      problems = readyProblems(node, gate, identity.measurementSha, workloadSha);
    }
    last = { node, gate, problems };
    if (!problems.length) return last;
    if (nowMs(ctx) >= deadline) {
      throw runnerFault('K3S_READY_TIMEOUT', `K3s-ready gate timed out: ${problems.join('; ')}`, problems);
    }
    await sleep(ctx.deps.k3sReadyPollMs || DEFAULT_READY_POLL_MS, ctx.deps.wait);
  }
}

// Baseline gate between rungs (prereg): restart the app Deployment, then the
// pod is Ready, the probe is 100% successful for 2 minutes, and node memory is
// at or below post-boot baseline + 128 MiB (one-sided: lower idle memory after
// reclaim passes). It reads baseline data only. Two failures replace the apply
// (runner fault).
export async function k3sBaselineGate(ctx, fields, workload, postBootMiB) {
  const attempts = [];
  for (let attempt = 1; attempt <= K3S_BASELINE_GATE_ATTEMPTS; attempt += 1) {
    const restart = await remote(ctx, fields, 'node', 'node-restart');
    let probe = null;
    let memory = null;
    if (restart.ok) {
      probe = await remote(ctx, fields, 'driver', 'driver-gate', [
        String(K3S_BASELINE_GATE_SECONDS), String(workload.probe.intervalS), String(workload.probe.timeoutS),
      ]);
      memory = (await remote(ctx, fields, 'node', 'node-memory')).memory;
    }
    const used = memory && memory.usedMiBMedian30s;
    const deltaMiB = used != null && postBootMiB != null ? Number((used - postBootMiB).toFixed(2)) : null;
    const memoryOk = used != null && postBootMiB != null && used <= postBootMiB + K3S_GATE_MARGIN_MIB;
    const ok = Boolean(restart.ok && probe && probe.ok && memoryOk);
    attempts.push({
      attempt,
      restartOk: Boolean(restart.ok),
      probeAttempts: probe ? probe.attempts : null,
      probeFailures: probe ? probe.failures : null,
      nodeUsedMiB: used == null ? null : used,
      postBootUsedMiB: postBootMiB,
      deltaMiB,
      marginMiB: K3S_GATE_MARGIN_MIB,
      memoryOk,
      ok,
    });
    if (ok) return { passed: true, attempts };
  }
  throw runnerFault('K3S_BASELINE_GATE_FAILED', 'baseline gate failed twice; replace the apply', attempts);
}

export function k3sResultsDir(campaignId, runId) {
  return `/opt/cwm-bench/results/raw/${campaignId}/${runId}`;
}

export function buildK3sK6Command(spec, workload, { campaignId, runId }) {
  const dir = k3sResultsDir(campaignId, runId);
  const identity = JSON.stringify({ campaignId, runId, scenario: spec.key });
  const runner = [
    'set +e',
    'python3 /tmp/cwm-k3s-remote.py driver-cpu "$RESULTS_DIR/driver-cpu.csv" > /dev/null 2>&1 &',
    'CPU_PID=$!',
    `k6 run --out json="$RESULTS_DIR/k6.json" -e TARGET="$TARGET" -e SCENARIO="$SCENARIO" -e BURST_N="$BURST_N" -e PROBE_INTERVAL_S="$PROBE_INTERVAL_S" -e PROBE_TIMEOUT_S="$PROBE_TIMEOUT_S" load/${spec.workload.script}`,
    'K6_EXIT=$?',
    'kill "$CPU_PID" 2>/dev/null',
    'curl -fsS --max-time 30 "$TARGET/jobs/log" > "$RESULTS_DIR/jobs.json" || rm -f "$RESULTS_DIR/jobs.json"',
    'curl -fsS --max-time 30 "$TARGET/metrics" > "$RESULTS_DIR/metrics-end.txt" || rm -f "$RESULTS_DIR/metrics-end.txt"',
    'if [ -f "$RESULTS_DIR/k6.json" ]; then gzip -nf "$RESULTS_DIR/k6.json"; fi',
    'date -u +%Y-%m-%dT%H:%M:%SZ > "$RESULTS_DIR/completed_at"',
    'printf "%s\\n" "$K6_EXIT" > "$RESULTS_DIR/exit.code"',
    'exit "$K6_EXIT"',
  ].join('\n');
  return [
    ...installRemoteLines(),
    '# ADAPTER_K3S_K6_START',
    '. /opt/cwm-bench/TARGET.env',
    'test -n "${TARGET:-}"',
    'cd /opt/cwm-bench',
    `export RESULTS_DIR=${shellQuote(dir)}`,
    `export SCENARIO=${shellQuote(spec.workload.k6Scenario || spec.key)}`,
    `export BURST_N=${shellQuote(spec.burstJobs)}`,
    `export PROBE_INTERVAL_S=${shellQuote(workload.probe.intervalS)}`,
    `export PROBE_TIMEOUT_S=${shellQuote(workload.probe.timeoutS)}`,
    'if [ -e "$RESULTS_DIR" ]; then echo "results dir exists; refusing to reuse a run id" >&2; exit 3; fi',
    'mkdir -p "$RESULTS_DIR"',
    `printf '%s\\n' ${shellQuote(identity)} > "$RESULTS_DIR/identity.json"`,
    'date -u +%Y-%m-%dT%H:%M:%SZ > "$RESULTS_DIR/started_at"',
    `nohup setsid sh -c ${shellQuote(runner)} > "$RESULTS_DIR/runner.log" 2>&1 < /dev/null &`,
    'printf "ADAPTER_K6_STARTED pid=%s\\n" "$!"',
  ].join('\n');
}

function statusCommand(campaignId, runId) {
  return [
    'set -u',
    '# ADAPTER_K3S_K6_STATUS',
    `DIR=${shellQuote(k3sResultsDir(campaignId, runId))}`,
    'if [ -f "$DIR/exit.code" ]; then printf "ADAPTER_K6_COMPLETE exit=%s\\n" "$(tr -d "[:space:]" < "$DIR/exit.code")"; exit 0; fi',
    'printf "%s\\n" "ADAPTER_K6_RUNNING"',
  ].join('\n');
}

async function prepare(ctx, spec) {
  const fields = await readK3sOutputs(ctx.deps);
  const identity = assertK3sIdentity(spec, ctx.env, fields);
  const { workload, sha256: workloadSha } = loadFrozenWorkload(ctx.repoRoot, k3sWorkloadDir(spec.campaign));
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  const ladderPlan = resolveLadder(spec, ctx.env);
  return { fields, identity, workload, workloadSha, state, ladderPlan };
}

export async function runK3sScenario(ctx, spec) {
  const { fields, identity, workload, workloadSha, state, ladderPlan } = await prepare(ctx, spec);
  const ladderMeta = assertLadderPosition(spec, ladderPlan, ladderHistory(state, identity.campaignId));
  requireGcloud(ctx);
  const ready = await k3sReadyGate(ctx, fields, identity, workloadSha);
  const k3sState = (state.k3sBurstByCampaign || {})[identity.campaignId] || {};
  let postBootUsedMiB = k3sState.postBootUsedMiB == null ? null : k3sState.postBootUsedMiB;
  let baselineGate = null;
  if (ladderMeta.rung_pos === 1) {
    // Post-boot baseline: the idle node before any burst on this apply.
    postBootUsedMiB = ready.node.memory ? ready.node.memory.usedMiBMedian30s : null;
    if (postBootUsedMiB == null) throw runnerFault('K3S_READY_TIMEOUT', 'no guest memory samples for the post-boot baseline');
  } else {
    baselineGate = await k3sBaselineGate(ctx, fields, workload, postBootUsedMiB);
  }
  const runId = identity.runId;
  const startedAtMs = nowMs(ctx);
  await k3sRemoteShell(ctx, {
    name: fields.driverName, zone: fields.zone, project: fields.project,
    command: buildK3sK6Command(spec, workload, { campaignId: identity.campaignId, runId }),
  });
  const deadline = nowMs(ctx) + Number(ctx.deps.k6WaitMs || DEFAULT_K6_WAIT_MS);
  let exitCode = null;
  for (;;) {
    const status = await k3sRemoteShell(ctx, {
      name: fields.driverName, zone: fields.zone, project: fields.project,
      command: statusCommand(identity.campaignId, runId),
    });
    const match = String(status.stdout).match(/ADAPTER_K6_COMPLETE exit=(\d+)/);
    if (match) {
      exitCode = Number(match[1]);
      break;
    }
    if (nowMs(ctx) >= deadline) throw runnerFault('K3S_RUN_TIMEOUT', 'k6 did not finish before the wait deadline');
    await sleep(ctx.deps.k6PollMs || DEFAULT_K6_POLL_MS, ctx.deps.wait);
  }
  const ok = exitCode === 0;
  const at = (ctx.now || (() => new Date()))().toISOString();
  if (ok) {
    await updateAdapterState(ctx.statePath, (next) => {
      next.lastRun = { scenario: spec.key, runId, campaignId: identity.campaignId, at };
      next.lastRuns = next.lastRuns && typeof next.lastRuns === 'object' ? next.lastRuns : {};
      next.lastRuns[spec.key] = next.lastRun;
      next.ladderByCampaign = next.ladderByCampaign && typeof next.ladderByCampaign === 'object' ? next.ladderByCampaign : {};
      const rows = Array.isArray(next.ladderByCampaign[identity.campaignId]) ? next.ladderByCampaign[identity.campaignId] : [];
      rows.push({ scenario: spec.key, rps: spec.rps, runId, at, rung_pos: ladderMeta.rung_pos });
      next.ladderByCampaign[identity.campaignId] = rows;
      next.k3sBurstByCampaign = next.k3sBurstByCampaign && typeof next.k3sBurstByCampaign === 'object' ? next.k3sBurstByCampaign : {};
      const entry = next.k3sBurstByCampaign[identity.campaignId] || { postBootUsedMiB, runs: {} };
      entry.postBootUsedMiB = postBootUsedMiB;
      entry.runs = entry.runs || {};
      entry.runs[runId] = {
        scenario: spec.key,
        startedAtEpochS: Math.floor(startedAtMs / 1000),
        k3sServiceRestartsAtReady: ready.node.k3sServiceRestarts == null ? null : ready.node.k3sServiceRestarts,
        readyGate: { passed: true, statusAttempts: ready.gate.attempts, statusFailures: ready.gate.failures },
        baselineGate,
      };
      next.k3sBurstByCampaign[identity.campaignId] = entry;
    }, ctx.deps.fs || {});
  }
  return {
    ok,
    adapterVersion: ADAPTER_VERSION,
    scenario: spec.key,
    cloud: 'gcp',
    harness: 'gcp-k3s',
    runId,
    campaignId: identity.campaignId,
    rung_pos: ladderMeta.rung_pos,
    ladder: ladderPlan.ladder,
    exitCode,
    readyGate: { passed: true },
    baselineGate,
    ...(ok ? {} : { error: { code: 'K6_FAILED', message: `k6 exit ${exitCode}`, faultClass: 'runner', replaceApply: true } }),
  };
}

function writeRawFiles(dir, files) {
  mkdirSync(dir, { recursive: true });
  const hashes = {};
  for (const [name, b64] of Object.entries(files || {})) {
    if (!/^[a-z0-9._-]+$/i.test(name)) continue;
    const raw = Buffer.from(b64, 'base64');
    const bytes = name.endsWith('.gz') ? raw : gunzipSync(raw);
    writeFileSync(path.join(dir, name), bytes);
    hashes[name] = createHash('sha256').update(bytes).digest('hex');
  }
  return hashes;
}

async function monitoringCpu(ctx, fields, filter, window) {
  try {
    const series = await gcloudJson(ctx.deps.runGcloud, [
      'monitoring', 'time-series', 'list',
      `--project=${fields.project}`,
      `--filter=${filter}`,
      `--interval-start-time=${window.start}`,
      `--interval-end-time=${window.end}`,
      '--format=json',
    ], { wait: ctx.deps.wait });
    const values = [...averageRatioPercent(series).values()];
    return { meanPct: values.length === 1 ? Number(values[0].toFixed(3)) : null, series: values.length };
  } catch (err) {
    return { meanPct: null, series: 0, error: err.code || 'GCP_CLI_FAILED' };
  }
}

async function schedulerWait(ctx, fields, window) {
  if (!fields.nodeInstanceId) return { meanSecondsPerSecond: null, note: 'node_instance_id output missing' };
  try {
    const series = await gcloudJson(ctx.deps.runGcloud, [
      'monitoring', 'time-series', 'list',
      `--project=${fields.project}`,
      `--filter=metric.type="compute.googleapis.com/instance/cpu/scheduler_wait_time" AND resource.labels.instance_id="${fields.nodeInstanceId}"`,
      `--interval-start-time=${window.start}`,
      `--interval-end-time=${window.end}`,
      '--format=json',
    ], { wait: ctx.deps.wait });
    const values = [];
    for (const item of series || []) {
      for (const point of item.points || []) {
        const v = point && point.value ? Number(point.value.doubleValue ?? point.value.int64Value) : NaN;
        if (Number.isFinite(v)) values.push(v);
      }
    }
    return {
      meanSecondsPerSecond: values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(6)) : null,
      points: values.length,
    };
  } catch (err) {
    return { meanSecondsPerSecond: null, points: 0, error: err.code || 'GCP_CLI_FAILED' };
  }
}

function runMetrics(ctx, dir) {
  const runPython = typeof ctx.deps.runPython === 'function' ? ctx.deps.runPython : createProcessRunner('python3');
  return runPython([METRICS_SCRIPT, dir]);
}

export async function collectK3sScenario(ctx, spec) {
  const { fields, identity, workload, workloadSha, state, ladderPlan } = await prepare(ctx, spec);
  const history = ladderHistory(state, identity.campaignId);
  const matches = history.filter((row) => row.runId === identity.runId);
  if (matches.length !== 1 || matches[0].scenario !== spec.key || matches[0].rps !== spec.rps) {
    throw fail('K3S_COLLECT_RUN_MISSING', `scenario ${spec.key} requires one completed matching run for CWM_RUN_ID ${identity.runId} on this apply`);
  }
  for (let index = 0; index < history.length; index += 1) {
    const row = history[index];
    assertLadderPosition({ key: row.scenario, rps: row.rps }, ladderPlan, history.slice(0, index));
  }
  requireGcloud(ctx);
  const k3sState = ((state.k3sBurstByCampaign || {})[identity.campaignId]) || {};
  const runState = (k3sState.runs || {})[identity.runId];
  if (!runState) throw fail('K3S_COLLECT_RUN_MISSING', 'no k3s-burst run record for this run id');

  const driver = await remote(ctx, fields, 'driver', 'driver-fetch', [k3sResultsDir(identity.campaignId, identity.runId)], { rawStdout: true });
  const node = await remote(ctx, fields, 'node', 'node-fetch', [String(runState.startedAtEpochS - 300)], { rawStdout: true });
  const root = ctx.env.CWM_K3S_RAW_DIR || path.join(ctx.repoRoot, 'results', 'raw');
  const dir = path.join(root, identity.campaignId, identity.runId);
  const rawSha256 = {
    ...writeRawFiles(dir, driver.files),
    ...writeRawFiles(dir, node.files),
  };
  const restartsNow = node.k3sServiceRestarts;
  const restartsThen = runState.k3sServiceRestartsAtReady;
  const meta = {
    scenario: spec.key,
    burstN: spec.burstJobs,
    probeIntervalS: workload.probe.intervalS,
    probeTimeoutS: workload.probe.timeoutS,
    jobConcurrency: workload.job.JOB_CONCURRENCY,
    podLimitMiB: workload.pod.memoryLimitMiB,
    gateMarginMiB: K3S_GATE_MARGIN_MIB,
    k3sServiceRestarts: restartsNow == null || restartsThen == null ? null : restartsNow - restartsThen,
  };
  writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  const required = ['k6.json.gz', 'samples.csv'].filter((name) => !rawSha256[name]);
  if (required.length) {
    throw runnerFault('K3S_RAW_MISSING', `raw files could not be collected: ${required.join(', ')}`);
  }
  const exitText = driver.files && driver.files['exit.code']
    ? gunzipSync(Buffer.from(driver.files['exit.code'], 'base64')).toString('utf8').trim()
    : null;
  const derived = await runMetrics(ctx, dir);
  let metrics;
  try {
    metrics = JSON.parse(derived.stdout);
  } catch {
    throw fail('K3S_METRICS_FAILED', redact(derived.stderr || 'k3s_metrics.py returned no JSON'));
  }
  if (metrics.error) throw runnerFault(metrics.error.code, metrics.error.message);

  const t0 = metrics.t0.epochS;
  const scored = {
    start: new Date(t0 * 1000).toISOString(),
    end: new Date((t0 + K3S_BURST_SCORED_S) * 1000).toISOString(),
  };
  const nodeCpu = await monitoringCpu(ctx, fields, vmCpuFilter('k3s-node', identity.campaignId), scored);
  const driverCpu = await monitoringCpu(ctx, fields, vmCpuFilter('driver', identity.campaignId), scored);
  const wait = await schedulerWait(ctx, fields, scored);
  const readyInfo = (() => {
    try { return JSON.parse(readFileSync(path.join(dir, 'ready.json'), 'utf8')); } catch { return null; }
  })();
  const validity = { ...metrics.validity };
  const doc = {
    schemaVersion: 'run-k3s/1',
    isExample: false,
    adapterVersion: ADAPTER_VERSION,
    measurementSha: identity.measurementSha,
    campaign: identity.parsed.campaign,
    split: identity.parsed.split,
    campaign_id: identity.campaignId,
    run_id: identity.runId,
    scenario: spec.key,
    rep: identity.parsed.rep,
    arm: identity.parsed.arm,
    machineType: fields.machineType,
    driverMachineType: fields.driverMachineType,
    region: fields.region,
    zone: fields.zone,
    burstN: spec.burstJobs,
    rung_pos: matches[0].rung_pos,
    ladder: ladderPlan.ladder,
    timing: { baselineS: K3S_BURST_BASELINE_S, scoredS: K3S_BURST_SCORED_S, recoveryS: K3S_BURST_RECOVERY_S },
    workload: { sha256: workloadSha, job: workload.job, pod: workload.pod, probe: workload.probe, containerImage: workload.containerImage },
    covariates: {
      k3sVersion: readyInfo ? readyInfo.k3sVersion : fields.k3sVersion,
      kernel: readyInfo ? readyInfo.kernel : null,
      osId: readyInfo && readyInfo.osRelease ? `${readyInfo.osRelease.ID || ''} ${readyInfo.osRelease.VERSION_ID || ''}`.trim() : null,
      cgroupV2: readyInfo ? readyInfo.cgroupV2 : null,
      containerImageId: readyInfo ? readyInfo.containerImageId : null,
      k6Version: fields.k6Version,
      k6ExitCode: exitText == null ? null : Number(exitText),
      kernelLogSource: node.kernelLogSource || null,
    },
    gates: {
      readyGate: runState.readyGate,
      baselineGate: runState.baselineGate,
      postBootUsedMiB: k3sState.postBootUsedMiB == null ? null : k3sState.postBootUsedMiB,
    },
    t0: metrics.t0,
    probe: metrics.probe,
    burst: metrics.burst,
    jobsFromProbe: metrics.jobsFromProbe,
    jobs: metrics.jobs,
    node: metrics.node,
    oom: metrics.oom,
    driver: { ...metrics.driver, cloudMonitoringMeanPct: driverCpu.meanPct },
    cloudMonitoring: {
      window: scored,
      nodeCpuMeanPct: nodeCpu.meanPct,
      driverCpuMeanPct: driverCpu.meanPct,
      nodeSchedulerWait: wait,
      errors: [nodeCpu.error, driverCpu.error, wait.error].filter(Boolean),
    },
    eventLoopDelay: metrics.eventLoopDelay,
    cost: { usd: null, source: 'unmeasured', note: 'reported per apply from final billing, not per rung' },
    validity,
    rawFiles: { directory: path.join(identity.campaignId, identity.runId), sha256: rawSha256 },
    scoring: null,
    scoringNote: 'The runner does not score. Scores are computed later from the raw archive and freeze/predictions.json.',
  };
  return { ok: true, adapterVersion: ADAPTER_VERSION, scenario: spec.key, cloud: 'gcp', harness: 'gcp-k3s', run: JSON.parse(redact(JSON.stringify(doc))) };
}

// wait-ready for a gcp-k3s stack: outputs present, identity-free K3s-ready
// gate (the measurement SHA comes from the stack itself).
export async function waitReadyK3s(ctx, payload) {
  let fields;
  try {
    fields = await readK3sOutputs(ctx.deps);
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
  if (fields.region !== K3S_BURST_REGION || !K3S_BURST_ZONE_ORDER.includes(fields.zone)) {
    payload.ok = false;
    payload.error = { code: 'GCP_REGION_CONSTRAINT', message: `k3s-burst requires ${K3S_BURST_REGION}` };
    return payload;
  }
  if (typeof ctx.deps.runGcloud !== 'function') {
    payload.ready.note = 'gcp-k3s outputs are present. gcloud ssh was not run.';
    return payload;
  }
  const { sha256 } = loadFrozenWorkload(ctx.repoRoot, k3sWorkloadDir(fields.testId));
  try {
    const ready = await k3sReadyGate(ctx, fields, { measurementSha: fields.gitRef }, sha256);
    payload.ready.k3sReady = true;
    payload.ready.memoryUsedMiB = ready.node.memory ? ready.node.memory.usedMiBMedian30s : null;
  } catch (err) {
    payload.ok = false;
    payload.ready.k3sReady = false;
    payload.error = { code: err.code, message: redact(err.message), faultClass: err.faultClass || null };
  }
  return payload;
}
