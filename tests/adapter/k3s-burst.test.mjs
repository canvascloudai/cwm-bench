import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { main } from '../../scripts/lib/adapter/main.mjs';
import { getScenario, listScenarioKeys } from '../../scripts/lib/adapter/scenarios.mjs';
import { assertLadderPosition, resolveLadder } from '../../scripts/lib/adapter/ladder.mjs';
import { ADAPTER_VERSION } from '../../scripts/lib/adapter/version.mjs';
import {
  K3S_BURST_ARMS,
  K3S_BURST_BASELINE_S,
  K3S_BURST_FIT_LADDER,
  K3S_BURST_HOLDOUT_LADDER,
  K3S_BURST_HOLDOUT_V2_LADDER,
  K3S_BURST_HOLDOUT_V3_LADDER,
  K3S_BURST_RECOVERY_S,
  K3S_BURST_REGION,
  K3S_BURST_SCORED_S,
  K3S_BURST_SPEND_CAP_USD,
  K3S_BURST_ZONE_ORDER,
  assertK3sBurstTestId,
  parseK3sBurstTestId,
} from '../../scripts/lib/adapter/k3s-catalog.mjs';
import { MemoryStream } from '../helpers.mjs';
import { SYNTH_PROJECT, SYNTH_SHA, createK3sGcloudMock, k3sOutputs } from './k3s-synthetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIT = ['k3s-burst-fit-10', 'k3s-burst-fit-20', 'k3s-burst-fit-40'];
const HOLDOUT = ['k3s-burst-holdout-30', 'k3s-burst-holdout-50'];
const HOLDOUT_V2 = ['k3s-burst-holdout-25', 'k3s-burst-holdout-45', 'k3s-burst-holdout-60'];
const HOLDOUT_V3 = ['k3s-burst-holdout-15', 'k3s-burst-holdout-35', 'k3s-burst-holdout-55'];
const KEYS = [...FIT, ...HOLDOUT, ...HOLDOUT_V2, ...HOLDOUT_V3];
const readRepo = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('adapter is 1.16.0 and registers the eleven k3s-burst keys', () => {
  assert.equal(ADAPTER_VERSION, '1.16.0');
  const listed = listScenarioKeys();
  for (const key of KEYS) assert.ok(listed.includes(key), `${key} listed`);
  assert.equal(listed.filter((key) => key.startsWith('k3s-burst-')).length, 11);
});

test('k3s-burst keys carry the preregistered ladder, region, arms and timings', () => {
  for (const key of [...FIT, ...HOLDOUT]) {
    const spec = getScenario(key);
    const fit = FIT.includes(key);
    const n = Number(key.split('-').pop());
    assert.equal(spec.cloud, 'gcp');
    assert.equal(spec.harness, 'gcp-k3s');
    assert.equal(spec.split, fit ? 'fit' : 'holdout');
    assert.equal(spec.kind, spec.split);
    assert.equal(spec.campaign, fit ? 'k3s-burst-fit-v1' : 'k3s-burst-holdout-v1');
    assert.equal(spec.requiredRegion, 'us-central1');
    assert.equal(K3S_BURST_REGION, 'us-central1');
    assert.equal(spec.burstJobs, n);
    assert.equal(spec.rps, n, 'rps carries N for ladder order only');
    assert.equal(spec.ladderUnit, 'burst_jobs');
    assert.deepEqual(spec.ladder, fit ? [10, 20, 40] : [30, 50]);
    assert.equal(spec.enforceLadder, true);
    assert.deepEqual(spec.machineTypes, ['e2-medium', 'e2-standard-2']);
    assert.equal(spec.workload.script, 'k3s-burst.js');
    assert.equal(spec.workload.envValue, String(n));
    assert.equal(spec.baselineSeconds, 120);
    assert.equal(spec.scoredSeconds, 600);
    assert.equal(spec.recoverySeconds, 600);
    assert.equal(spec.aliasOf, null);
  }
  assert.deepEqual(K3S_BURST_ARMS, { med: 'e2-medium', std2: 'e2-standard-2' });
  assert.deepEqual(K3S_BURST_ZONE_ORDER, ['us-central1-c', 'us-central1-a', 'us-central1-f']);
  assert.equal(K3S_BURST_SPEND_CAP_USD, 25);
});

test('fit ladder accepts only 10 -> 20 -> 40 and holdout only 30 -> 50', () => {
  for (const [keys, ladder] of [[FIT, K3S_BURST_FIT_LADDER], [HOLDOUT, K3S_BURST_HOLDOUT_LADDER]]) {
    const plan = resolveLadder(getScenario(keys[0]), {});
    assert.deepEqual(plan, { ladder: [...ladder], enforce: true });
    const history = [];
    for (const key of keys) {
      const meta = assertLadderPosition(getScenario(key), plan, history);
      assert.equal(meta.rung_pos, history.length + 1);
      history.push({ rps: getScenario(key).rps });
    }
    assert.throws(() => assertLadderPosition(getScenario(keys[0]), plan, history), { code: 'LADDER_ORDER' });
    assert.throws(() => assertLadderPosition(getScenario(keys[1]), plan, []), { code: 'LADDER_ORDER' });
  }
  assert.throws(() => resolveLadder(getScenario('k3s-burst-fit-10'), { CWM_LADDER: '40,20,10' }), { code: 'LADDER_ORDER' });
  assert.throws(() => resolveLadder(getScenario('k3s-burst-holdout-30'), { CWM_LADDER: '30,40,50' }), { code: 'LADDER_ORDER' });
});

test('k3s-burst apply ids', () => {
  const ok = [
    ['k3s-burst-fit-v1-r1-med-20261220', 'k3s-burst-fit-10', 'e2-medium'],
    ['k3s-burst-fit-v1-r3-std2c-20261221', 'k3s-burst-fit-40', 'e2-standard-2'],
    ['k3s-burst-holdout-v1-r2-meda-20261222', 'k3s-burst-holdout-50', 'e2-medium'],
  ];
  for (const [id, key, machine] of ok) {
    const parsed = assertK3sBurstTestId(getScenario(key), id);
    assert.equal(parsed.machineType, machine);
  }
  for (const [id, key] of [
    ['k3s-burst-holdout-v1-r1-med-20261220', 'k3s-burst-fit-10'],
    ['k3s-burst-fit-v1-r1-med-20261220', 'k3s-burst-holdout-30'],
    ['k3s-burst-fit-v1-r4-med-20261220', 'k3s-burst-fit-10'],
    ['k3s-burst-fit-v1-r1-std4-20261220', 'k3s-burst-fit-10'],
    ['k3s-burst-fit-v1-r1-med-d-20261220', 'k3s-burst-fit-10'],
    ['k3s-burst-fit-v1-r1-medd-20261220', 'k3s-burst-fit-10'],
    ['k3s-burst-fit-v1-r1-med-20261340', 'k3s-burst-fit-10'],
    ['k3s-burst-fit-v2-r1-med-20261220', 'k3s-burst-fit-10'],
    ['gcp-holdout-v2-r1-20261220', 'k3s-burst-fit-10'],
  ]) {
    assert.throws(() => assertK3sBurstTestId(getScenario(key), id), { code: 'TEST_ID_MISMATCH' }, id);
  }
  assert.equal(parseK3sBurstTestId('k3s-burst-fit-v1-r1-med-20261230').campaign, 'k3s-burst-fit-v1');
  assert.equal(assertK3sBurstTestId(getScenario('gcp-fit-200'), 'anything'), null, 'other keys are untouched');
});

// ---- adapter 1.11.0 harness: run, collect, gates (mocked gcloud, synthetic raw files) ----

const FIT_ID = 'k3s-burst-fit-v1-r1-med-20270104';
const HOLDOUT_ID = 'k3s-burst-holdout-v1-r2-std2-20270111';

function harnessContext({ testId = FIT_ID, machineType = 'e2-medium', statePath, rawDir, mockOptions = {}, env = {}, outputs = {}, deps = {} } = {}) {
  const dir = rawDir || mkdtempSync(path.join(tmpdir(), 'k3s-raw-'));
  return {
    statePath: statePath || path.join(mkdtempSync(path.join(tmpdir(), 'k3s-state-')), 'state.json'),
    rawDir: dir,
    env: { CWM_CAMPAIGN_ID: testId, CWM_MEASUREMENT_SHA: SYNTH_SHA, CWM_K3S_RAW_DIR: dir, CWM_HARNESS: 'gcp-k3s', ...env },
    outputs: () => k3sOutputs({ testId, machineType, ...outputs }),
    mockOptions: { testId, ...mockOptions },
    deps,
  };
}

async function adapter(command, key, h, mock, runId) {
  const stdout = new MemoryStream();
  const env = { ...h.env, CWM_RUN_ID: runId || `${h.env.CWM_CAMPAIGN_ID}-${key}`, CWM_SCENARIO: key };
  const forbidden = () => { throw new Error('no AWS call expected'); };
  const args = command === 'wait-ready' ? [command, '--json'] : [command, '--scenario', key, '--json'];
  const code = await main(args, {
    stdout, stderr: new MemoryStream(), env, statePath: h.statePath, repoRoot: ROOT,
    deps: {
      runAws: forbidden, runGcloud: mock.runGcloud, fs: {},
      runTerraform: async () => ({ code: 0, stdout: h.outputs(), stderr: '' }),
      wait: async () => {}, k6PollMs: 1, k3sReadyPollMs: 1, ...h.deps,
    },
  });
  return { code, payload: JSON.parse(stdout.toString()) };
}

function validateK3sSchema(doc) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'k3s-doc-')), 'run.json');
  writeFileSync(file, JSON.stringify(doc));
  const code = [
    'import json, sys',
    'from jsonschema import Draft202012Validator',
    'schema = json.load(open(sys.argv[1])); doc = json.load(open(sys.argv[2]))',
    'errors = [f"{e.json_path}: {e.message}" for e in Draft202012Validator(schema).iter_errors(doc)]',
    'print("\\n".join(errors)); sys.exit(1 if errors else 0)',
  ].join('\n');
  const out = spawnSync('python3', ['-c', code, path.join(ROOT, 'schema/run-k3s.schema.json'), file], { encoding: 'utf8' });
  assert.equal(out.status, 0, `run-k3s schema: ${out.stdout}${out.stderr}`);
}

test('all five k3s-burst keys run and collect end to end offline; collect matches run-k3s.schema.json', async () => {
  for (const [testId, machineType, keys] of [[FIT_ID, 'e2-medium', FIT], [HOLDOUT_ID, 'e2-standard-2', HOLDOUT]]) {
    const h = harnessContext({ testId, machineType });
    for (const [index, key] of keys.entries()) {
      const n = Number(key.split('-').pop());
      const mock = createK3sGcloudMock({ burstN: n, testId });
      const run = await adapter('run', key, h, mock);
      assert.equal(run.code, 0, JSON.stringify(run.payload.error));
      assert.equal(run.payload.adapterVersion, '1.16.0');
      assert.equal(run.payload.rung_pos, index + 1);
      const kinds = mock.calls.map((c) => c.kind);
      assert.equal(kinds.includes('node-restart'), index > 0, 'baseline gate restarts the Deployment between rungs only');
      const start = mock.calls.find((c) => c.kind === 'k6-start');
      assert.equal(start.vm, 'driver');
      assert.match(start.command, new RegExp(`export SCENARIO='${key}'`));
      assert.match(start.command, new RegExp(`export BURST_N='${n}'`));
      assert.match(start.command, /export PROBE_INTERVAL_S='10'/);
      assert.match(start.command, /export PROBE_TIMEOUT_S='5'/);
      assert.match(start.command, /jobs\/log/);
      assert.doesNotMatch(start.command, /threshold/i);
      const collected = await adapter('collect', key, h, mock);
      assert.equal(collected.code, 0, JSON.stringify(collected.payload.error));
      const doc = collected.payload.run;
      validateK3sSchema(doc);
      assert.equal(doc.scoring, null, 'the runner never scores');
      assert.equal(doc.isExample, false);
      assert.equal(doc.burstN, n);
      assert.equal(doc.machineType, machineType);
      // 2a: node memory incl. idle K3s memory before the burst, pod peak, OOM and restarts.
      assert.equal(doc.node.memory.idleUsedMiB, 1000);
      assert.ok(doc.node.memory.peakUsedPct > 0);
      assert.equal(doc.node.pod.peakMiB, 600);
      assert.equal(doc.node.pod.limitMiB, 2048);
      assert.equal(doc.oom.oomOrRestart, false);
      assert.equal(doc.oom.podRestarts, 0);
      // 2b: per-job queued/started/completed timestamps and the regime label.
      assert.equal(doc.jobs.regime, 'concurrency_ge_n');
      assert.equal(doc.jobs.jobs.length, n);
      for (const job of doc.jobs.jobs) {
        assert.ok(job.queuedAtMs <= job.startedAtMs && job.startedAtMs <= job.completedAtMs);
        assert.equal(job.startLagMs, job.startedAtMs - job.queuedAtMs);
      }
      assert.deepEqual([doc.eventLoopDelay.p99Ms, doc.eventLoopDelay.maxMs], [12.345, 40]);
      assert.ok(doc.node.cpuBaseline.meanBusyPct > 0, 'rung-start CPU covariate');
      assert.equal(doc.probe.scored.count, 60);
      assert.equal(doc.probe.scored.timeouts, 1);
      assert.equal(doc.validity.valid, true);
      assert.ok(doc.rawFiles.sha256['k6.json.gz'] && doc.rawFiles.sha256['samples.csv']);
      assert.ok(readdirSync(path.join(h.rawDir, testId, `${testId}-${key}`)).includes('k6.json.gz'));
      assert.doesNotMatch(JSON.stringify(doc), new RegExp(SYNTH_PROJECT), 'no project id in the collect');
    }
  }
});

test('collect records OOM kills, restarts and kernel OOM lines, and driver CPU above 70% invalidates the rung', async () => {
  const h = harnessContext();
  const mock = createK3sGcloudMock({ burstN: 10, oom: true, driverBusyPct: 80, testId: FIT_ID });
  assert.equal((await adapter('run', 'k3s-burst-fit-10', h, mock)).code, 0);
  const { payload } = await adapter('collect', 'k3s-burst-fit-10', h, mock);
  const doc = payload.run;
  validateK3sSchema(doc);
  assert.equal(doc.oom.podCgroupOomKills, 1);
  assert.equal(doc.oom.podRestarts, 1);
  assert.deepEqual(doc.oom.podRestartReasons, ['OOMKilled']);
  assert.equal(doc.oom.kernelOomLines.length, 1);
  assert.equal(doc.oom.nodeLevelOomLines, 0, 'a cgroup OOM is not a node-level OOM');
  assert.equal(doc.oom.oomOrRestart, true);
  assert.equal(doc.validity.valid, false);
  assert.deepEqual(doc.validity.reasons, ['DRIVER_CPU_ABOVE_70_PCT']);
});

test('CWM_RAMP_GAP_NOT_ERRORS true, false or unset leaves run and collect byte-identical', async () => {
  const docs = [];
  for (const flag of ['true', 'false', undefined]) {
    const rawDir = mkdtempSync(path.join(tmpdir(), 'k3s-raw-'));
    const env = flag === undefined ? {} : { CWM_RAMP_GAP_NOT_ERRORS: flag };
    const h = harnessContext({ rawDir, env, deps: { nowMs: () => 1798199000000 } });
    const mock = createK3sGcloudMock({ burstN: 10, testId: FIT_ID });
    const run = await adapter('run', 'k3s-burst-fit-10', h, mock);
    assert.equal(run.code, 0);
    const { payload } = await adapter('collect', 'k3s-burst-fit-10', h, mock);
    docs.push({ run: run.payload, collect: payload.run, commands: mock.calls.map((c) => c.command || c.filter || '') });
  }
  assert.deepEqual(docs[0], docs[1]);
  assert.deepEqual(docs[0], docs[2]);
  const source = ['k3s-burst.mjs', 'k3s_metrics.py', 'k3s_remote.py']
    .map((name) => readRepo(`scripts/lib/adapter/${name}`)).join('\n');
  assert.doesNotMatch(source, /CWM_RAMP_GAP_NOT_ERRORS/, 'the harness never reads the engine flag');
});

test('the scorer recomputes a collect from its raw files without mismatches, under either ramp-gap flag value', async () => {
  const h = harnessContext();
  const mock = createK3sGcloudMock({ burstN: 10, testId: FIT_ID });
  assert.equal((await adapter('run', 'k3s-burst-fit-10', h, mock)).code, 0);
  const { payload } = await adapter('collect', 'k3s-burst-fit-10', h, mock);
  const dir = mkdtempSync(path.join(tmpdir(), 'k3s-score-'));
  writeFileSync(path.join(dir, 'collect.json'), JSON.stringify(payload));
  const outputs = [];
  for (const rampGap of [true, false]) {
    const predictions = {
      schema: 'cwm-bench/k3s-burst-predictions/v1', campaign: 'k3s-burst-fit-v1', kind: 'before',
      frozenAt: '2027-01-02T00:00:00Z', engine: { version: 'synthetic', revision: null },
      flags: { CWM_ENABLE_GCP_FIT_V1: true, CWM_RAMP_GAP_NOT_ERRORS: rampGap, CWM_ENABLE_OCI_FIT_V1: true },
      predictions: ['med', 'std2'].flatMap((arm) => [10, 20, 40].map((burstN) => ({
        arm, burstN, nodeMemPeakPct: 40, podMemPeakPct: 30, probeP95Ms: 500, probeFailureRatePct: 2, oomOrRestart: false,
      }))),
    };
    const file = path.join(dir, `predictions-${rampGap}.json`);
    writeFileSync(file, JSON.stringify(predictions));
    const out = spawnSync('python3', [path.join(ROOT, 'scripts/k3s_burst_score.py'), '--predictions', file,
      '--raw-root', h.rawDir, '--collects', path.join(dir, 'collect.json')], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    const result = JSON.parse(out.stdout);
    assert.deepEqual(result.problems, []);
    assert.equal(result.flagsAtFreeze.CWM_RAMP_GAP_NOT_ERRORS, rampGap);
    outputs.push(result.cells);
  }
  assert.deepEqual(outputs[0], outputs[1]);
});

test('K3s-ready gate timeout and a failing baseline gate are runner faults that replace the apply', async () => {
  let clock = 0;
  const h = harnessContext({ deps: { nowMs: () => (clock += 60_000), k3sReadyTimeoutMs: 120_000 } });
  const notReady = createK3sGcloudMock({ burstN: 10, readyFailures: 99, testId: FIT_ID });
  const timedOut = await adapter('run', 'k3s-burst-fit-10', h, notReady);
  assert.equal(timedOut.code, 1);
  assert.equal(timedOut.payload.error.code, 'K3S_READY_TIMEOUT');
  assert.equal(notReady.calls.some((c) => c.kind === 'k6-start'), false, 'no load before the K3s-ready gate passes');

  const g = harnessContext();
  assert.equal((await adapter('run', 'k3s-burst-fit-10', g, createK3sGcloudMock({ burstN: 10, testId: FIT_ID }))).code, 0);
  const failing = createK3sGcloudMock({ burstN: 20, baselineGate: [false, false], testId: FIT_ID });
  const gate = await adapter('run', 'k3s-burst-fit-20', g, failing);
  assert.equal(gate.code, 1);
  assert.equal(gate.payload.error.code, 'K3S_BASELINE_GATE_FAILED');
  assert.equal(failing.calls.filter((c) => c.kind === 'node-restart').length, 2);
  assert.equal(failing.calls.some((c) => c.kind === 'k6-start'), false);
  const memory = createK3sGcloudMock({ burstN: 20, nodeUsedMiB: 1000 + 129, testId: FIT_ID });
  const memFail = await adapter('run', 'k3s-burst-fit-20', g, memory);
  assert.equal(memFail.payload.error.code, 'K3S_BASELINE_GATE_FAILED');
  assert.equal(Array.isArray(memFail.payload.error.detail), true);
  assert.equal(memFail.payload.error.detail.length, 2);
  for (const a of memFail.payload.error.detail) {
    assert.equal(a.restartOk, true);
    assert.equal(a.probeFailures, 0);
    assert.equal(a.nodeUsedMiB, 1129);
    assert.equal(a.postBootUsedMiB, 1000);
    assert.equal(a.deltaMiB, 129);
    assert.equal(a.marginMiB, 128);
    assert.equal(a.memoryOk, false);
    assert.equal(a.ok, false);
  }
  // One-sided gate: node memory far below post-boot baseline passes (reclaim).
  const lowMemCtx = harnessContext();
  assert.equal((await adapter('run', 'k3s-burst-fit-10', lowMemCtx, createK3sGcloudMock({ burstN: 10, testId: FIT_ID }))).code, 0);
  const lowMem = createK3sGcloudMock({ burstN: 20, nodeUsedMiB: 1000 - 300, testId: FIT_ID });
  const lowPassed = await adapter('run', 'k3s-burst-fit-20', lowMemCtx, lowMem);
  assert.equal(lowPassed.code, 0);
  assert.equal(lowPassed.payload.baselineGate.attempts.length, 1);
  assert.equal(lowPassed.payload.baselineGate.attempts[0].deltaMiB, -300);
  assert.equal(lowPassed.payload.baselineGate.attempts[0].memoryOk, true);
  const retry = createK3sGcloudMock({ burstN: 20, baselineGate: [false, true], testId: FIT_ID });
  const passed = await adapter('run', 'k3s-burst-fit-20', g, retry);
  assert.equal(passed.code, 0);
  assert.equal(passed.payload.baselineGate.attempts.length, 2);
});

test('k3s-burst run refuses mismatched identity, SHA, arm, zone, ladder order and non-k3s stacks before any load', async () => {
  const cases = [
    [{ env: { CWM_MEASUREMENT_SHA: 'f'.repeat(40) } }, 'k3s-burst-fit-10', 'MEASUREMENT_SHA_MISMATCH'],
    [{ machineType: 'e2-standard-2' }, 'k3s-burst-fit-10', 'MACHINE_TYPE_MISMATCH'],
    [{ outputs: { zone: 'us-central1-b' } }, 'k3s-burst-fit-10', 'GCP_REGION_CONSTRAINT'],
    [{ outputs: { harness: 'gcp' } }, 'k3s-burst-fit-10', 'K3S_TOPOLOGY_MISMATCH'],
    [{}, 'k3s-burst-fit-20', 'LADDER_ORDER'],
    [{ testId: HOLDOUT_ID, machineType: 'e2-standard-2' }, 'k3s-burst-fit-10', 'TEST_ID_MISMATCH'],
  ];
  for (const [options, key, code] of cases) {
    const h = harnessContext(options);
    const mock = createK3sGcloudMock({ burstN: 10, testId: options.testId || FIT_ID });
    const result = await adapter('run', key, h, mock);
    assert.equal(result.code, 1, code);
    assert.equal(result.payload.error.code, code);
    assert.equal(mock.calls.some((c) => c.kind === 'k6-start'), false);
  }
  const h = harnessContext();
  const mock = createK3sGcloudMock({ burstN: 10, testId: FIT_ID });
  const early = await adapter('collect', 'k3s-burst-fit-10', h, mock);
  assert.equal(early.payload.error.code, 'K3S_COLLECT_RUN_MISSING');
});

test('wait-ready with CWM_HARNESS=gcp-k3s runs the K3s-ready gate on a provisioned stack', async () => {
  const h = harnessContext();
  const mock = createK3sGcloudMock({ burstN: 10, testId: FIT_ID });
  const ready = await adapter('wait-ready', null, h, mock);
  assert.equal(ready.code, 0);
  assert.equal(ready.payload.harness, 'gcp-k3s');
  assert.equal(ready.payload.ready.k3sReady, true);
  for (const empty of ['', '{}']) {
    const none = await adapter('wait-ready', null, { ...h, outputs: () => empty }, mock);
    assert.equal(none.code, 0);
    assert.equal(none.payload.provisioned, false, 'no stack yet: capability only');
  }
  const wrong = await adapter('wait-ready', null, { ...h, outputs: () => k3sOutputs({ testId: FIT_ID, harness: 'gcp' }) }, mock);
  assert.equal(wrong.payload.error.code, 'K3S_TOPOLOGY_MISMATCH');
});

test('the remote helper and the metrics script are standard-library Python that compiles; unknown subcommands fail', () => {
  for (const name of ['k3s_remote.py', 'k3s_metrics.py']) {
    const file = path.join(ROOT, 'scripts/lib/adapter', name);
    const out = spawnSync('python3', ['-m', 'py_compile', file], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^(?:import|from) ([a-z0-9_.]+)/);
      if (m) assert.ok(['__future__', 'base64', 'csv', 'gzip', 'json', 'math', 'os', 're', 'statistics', 'subprocess', 'sys', 'time', 'urllib.request', 'pathlib'].includes(m[1]), `${name} imports ${m[1]}`);
    }
  }
  const bad = spawnSync('python3', [path.join(ROOT, 'scripts/lib/adapter/k3s_remote.py'), 'delete-everything'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  const remote = readRepo('scripts/lib/adapter/k3s_remote.py');
  assert.doesNotMatch(remote, /kubectl.*(delete|apply|scale|patch)|"delete"|"apply"/, 'only rollout restart changes anything');
});

test('the GCP VM CPU selector admits k3s-node and driver additively', async () => {
  const { parseVmCpuSelector, VM_ROLES } = await import('../../scripts/lib/adapter/gcp-vm-selector.mjs');
  const { vmCpuFilter } = await import('../../scripts/lib/adapter/gcp.mjs');
  assert.deepEqual(VM_ROLES, ['app', 'generator', 'k3s-node', 'driver']);
  for (const role of VM_ROLES) assert.deepEqual(parseVmCpuSelector(vmCpuFilter(role, FIT_ID)), { role, testId: FIT_ID });
  assert.throws(() => parseVmCpuSelector(vmCpuFilter('database', FIT_ID)));
});

test('preflight adds the read-only e2 scheduler-wait check only for k3s-burst', async () => {
  const { gcpPreflight } = await import('../../scripts/gcp-preflight.mjs');
  const probeVmInventory = async () => ({ code: 0, stdout: JSON.stringify({ inventoryOnly: true, roleCounts: { app: 0, generator: 0 } }) });
  const base = {
    probeVmInventory, env: { GOOGLE_CLOUD_PROJECT: SYNTH_PROJECT }, now: () => new Date('2027-01-01T00:00:00Z'),
    runBq: async () => ({ code: 0, stdout: '', stderr: '' }),
  };
  const calls = [];
  const runGcloud = async (input) => { calls.push(input); return { code: 0, stdout: input[0] === 'monitoring' ? '[]' : '{}', stderr: '' }; };
  const plain = await gcpPreflight({ ...base, runGcloud });
  assert.equal(plain.checks.some((c) => c.name === 'monitoring-e2-cpu-scheduler-wait-metric'), false);
  const k3s = await gcpPreflight({ ...base, runGcloud, k3sBurst: true });
  assert.equal(k3s.ok, true);
  assert.equal(k3s.checks.at(-1).name, 'monitoring-e2-cpu-scheduler-wait-metric');
  assert.ok(calls.at(-1).includes('--filter=metric.type="compute.googleapis.com/instance/cpu/scheduler_wait_time"'));
  assert.equal(k3s.billedQueryExecuted, false);
});

test('wait-ready capability check lists the k3s-burst keys at 1.16.0 before provisioning', async () => {
  const stdout = new MemoryStream();
  const code = await main(['wait-ready', '--json'], {
    stdout,
    stderr: new MemoryStream(),
    env: {},
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'No outputs found' }) },
  });
  const payload = JSON.parse(stdout.toString());
  assert.equal(code, 0);
  assert.equal(payload.adapterVersion, '1.16.0');
  assert.equal(payload.provisioned, false);
  for (const key of KEYS) assert.ok(payload.supportedScenarios.includes(key), key);
  for (const key of ['gcp-fit-200', 'gcp-holdout-500', 'oci-holdout-1000', 'typical-fit-20']) {
    assert.ok(payload.supportedScenarios.includes(key), `existing key ${key} still listed`);
  }
});

test('an unknown k3s key is still UNKNOWN_SCENARIO', async () => {
  const stdout = new MemoryStream();
  const code = await main(['run', '--scenario', 'k3s-burst-fit-30', '--json'], { stdout, stderr: new MemoryStream(), env: {} });
  assert.equal(code, 1);
  assert.equal(JSON.parse(stdout.toString()).error.code, 'UNKNOWN_SCENARIO');
});

test('load/k3s-burst.js timings match the catalog and it has no defaults or thresholds', () => {
  const text = readRepo('load/k3s-burst.js');
  assert.match(text, new RegExp(`export const BASELINE_S = ${K3S_BURST_BASELINE_S};`));
  assert.match(text, new RegExp(`export const SCORED_S = ${K3S_BURST_SCORED_S};`));
  assert.match(text, new RegExp(`export const RECOVERY_S = ${K3S_BURST_RECOVERY_S};`));
  assert.doesNotMatch(text, /thresholds\s*:/);
  for (const name of ['TARGET', 'SCENARIO', 'BURST_N', 'PROBE_INTERVAL_S', 'PROBE_TIMEOUT_S']) {
    assert.match(text, new RegExp(`'${name}'`));
  }
});

test('terraform/gcp-k3s keeps the cleanup-compat addresses and has no LB, database or MIG', () => {
  const spec = JSON.parse(readRepo('scripts/cleanup-compat.json'));
  assert.equal(spec.gcp.module, 'terraform/gcp');
  assert.equal(spec['gcp-k3s'].module, 'terraform/gcp-k3s');
  const dir = path.join(ROOT, 'terraform/gcp-k3s');
  const tf = readdirSync(dir).filter((n) => n.endsWith('.tf')).map((n) => readFileSync(path.join(dir, n), 'utf8')).join('\n');
  for (const address of spec['gcp-k3s'].resourceAddresses) {
    const [type, name] = address.split('.');
    assert.match(tf, new RegExp(`resource\\s+"${type}"\\s+"${name}"`), address);
  }
  const declared = [...tf.matchAll(/resource\s+"([a-z0-9_]+)"\s+"([a-z0-9_]+)"/g)].map((m) => `${m[1]}.${m[2]}`).sort();
  assert.deepEqual(declared, [...spec['gcp-k3s'].resourceAddresses].sort(), 'every resource is in the cleanup list');
  for (const banned of ['forwarding_rule', 'backend_service', 'sql_database', 'instance_group_manager', 'service_account']) {
    assert.doesNotMatch(tf, new RegExp(`resource\\s+"google_[a-z_]*${banned}`), banned);
  }
});

test('node startup refuses an unfrozen workload before installing K3s', () => {
  const text = readRepo('terraform/gcp-k3s/userdata/node.sh.tftpl');
  const render = text.indexOf('render_manifest.py');
  const install = text.indexOf('install.sh');
  assert.ok(render > 0 && install > render);
  assert.match(text, /WORKLOAD_CONSTANTS_PENDING|not frozen/);
});

test('server refuses missing constants and enforces QUEUE_LIMIT and JOB_CONCURRENCY', async () => {
  const require = createRequire(import.meta.url);
  const server = require('../../app-k3s-burst/src/server.js');
  assert.throws(() => server.readConstants({}), { code: 'WORKLOAD_CONSTANTS_PENDING' });
  const constants = {
    PLAN_NODES: 4, JOB_MEM_MIB: 0, JOB_CPU_ROUNDS: 1, JOB_WAIT_S: 0,
    JOB_APPLY_MEM_MIB: 0, JOB_APPLY_CPU_ROUNDS: 1, JOB_CONCURRENCY: 1, QUEUE_LIMIT: 2,
  };
  const env = Object.fromEntries(Object.entries(constants).map(([k, v]) => [k, String(v)]));
  assert.deepEqual(server.readConstants(env), constants);
  const app = server.createApp(constants, { sleep: async () => {} });
  const results = [app.submit(), app.submit(), app.submit()];
  assert.equal(results.filter(Boolean).length, 2);
  assert.equal(app.status().rejected, 1);
  for (let i = 0; i < 50 && app.status().completed < 2; i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(
    { completed: app.status().completed, failed: app.status().failed, queued: app.status().queued, inFlight: app.status().inFlight },
    { completed: 2, failed: 0, queued: 0, inFlight: 0 },
  );
  const log = app.jobLog();
  assert.equal(log.length, 2, 'rejected jobs are not in the per-job log');
  for (const job of log) {
    assert.ok(Number.isFinite(job.queuedAt) && Number.isFinite(job.startedAt) && Number.isFinite(job.completedAt));
    assert.ok(job.queuedAt <= job.startedAt && job.startedAt <= job.completedAt);
    assert.equal(job.failedAt, null);
  }
  const text = readRepo('app-k3s-burst/src/server.js');
  assert.match(text, /url === '\/jobs\/log'/);
});

test('render_manifest.py refuses the pending workload and renders a frozen one', () => {
  const script = path.join(ROOT, 'app-k3s-burst/deploy/render_manifest.py');
  const src = path.join(ROOT, 'app-k3s-burst');
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const workload = JSON.parse(readRepo('app-k3s-burst/workload.json'));
  if (workload.status !== 'frozen') {
    const pending = spawnSync('python3', [script, '--workload', path.join(src, 'workload.json'), '--git-sha', sha, '--src-dir', src], { encoding: 'utf8' });
    assert.notEqual(pending.status, 0);
    assert.match(pending.stderr, /WORKLOAD_CONSTANTS_PENDING/);
  }
  const fill = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v && typeof v === 'object' ? fill(v) : (v === null ? 1 : v)]));
  const frozen = { ...workload, status: 'frozen', job: fill(workload.job), pod: { ...fill(workload.pod), cpuLimitMilli: 0 }, probe: { intervalS: 10, timeoutS: 5 } };
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'k3s-workload-')), 'workload.json');
  writeFileSync(file, JSON.stringify(frozen));
  const out = execFileSync('python3', [script, '--workload', file, '--git-sha', sha, '--src-dir', src], { encoding: 'utf8' });
  const list = JSON.parse(out);
  const deploy = list.items.find((item) => item.kind === 'Deployment');
  const container = deploy.spec.template.spec.containers[0];
  assert.equal(deploy.spec.replicas, 1);
  assert.equal(container.image, workload.containerImage);
  assert.equal(container.resources.limits.cpu, undefined, 'cpuLimitMilli 0 leaves the CPU limit unset');
  assert.equal(container.env.find((e) => e.name === 'GIT_SHA').value, sha);
  assert.ok(list.items.some((item) => item.kind === 'Ingress' && item.spec.ingressClassName === 'traefik'));
});

// ---- adapter 1.12.0: k3s-burst-holdout-v2 keys, ladder 25 -> 45 -> 60 and apply ids ----

const HOLDOUT_V2_ID = 'k3s-burst-holdout-v2-r1-med-20270118';

test('k3s-burst-holdout-v2 keys carry campaign k3s-burst-holdout-v2, split holdout and ladder 25 -> 45 -> 60', () => {
  assert.deepEqual([...K3S_BURST_HOLDOUT_V2_LADDER], [25, 45, 60]);
  for (const key of HOLDOUT_V2) {
    const spec = getScenario(key);
    const n = Number(key.split('-').pop());
    assert.equal(spec.campaign, 'k3s-burst-holdout-v2');
    assert.equal(spec.split, 'holdout');
    assert.equal(spec.kind, 'holdout');
    assert.equal(spec.burstJobs, n);
    assert.equal(spec.rps, n, 'rps carries N for ladder order only');
    assert.deepEqual(spec.ladder, [25, 45, 60]);
    assert.equal(spec.enforceLadder, true);
    assert.equal(spec.requiredRegion, 'us-central1');
    assert.deepEqual(spec.machineTypes, ['e2-medium', 'e2-standard-2']);
    assert.equal(spec.workload.script, 'k3s-burst.js');
    assert.equal(spec.workload.envValue, String(n));
    assert.deepEqual([spec.baselineSeconds, spec.scoredSeconds, spec.recoverySeconds], [120, 600, 600]);
    // load/k3s-burst.js (byte-identical to pin 9bcda16a) accepts the key for its BURST_N.
    assert.match(key, new RegExp('^k3s-burst-(fit|holdout)-' + n + '$'));
  }
  // The earlier campaigns keep their own ladders and campaigns.
  assert.deepEqual(getScenario('k3s-burst-holdout-30').ladder, [30, 50]);
  assert.equal(getScenario('k3s-burst-holdout-50').campaign, 'k3s-burst-holdout-v1');
  assert.deepEqual(getScenario('k3s-burst-fit-10').ladder, [10, 20, 40]);
});

test('k3s-burst-holdout-v2 ladder accepts only 25 -> 45 -> 60', () => {
  const plan = resolveLadder(getScenario(HOLDOUT_V2[0]), {});
  assert.deepEqual(plan, { ladder: [25, 45, 60], enforce: true });
  const history = [];
  for (const key of HOLDOUT_V2) {
    const meta = assertLadderPosition(getScenario(key), plan, history);
    assert.equal(meta.rung_pos, history.length + 1);
    history.push({ rps: getScenario(key).rps });
  }
  assert.throws(() => assertLadderPosition(getScenario(HOLDOUT_V2[0]), plan, history), { code: 'LADDER_ORDER' });
  assert.throws(() => assertLadderPosition(getScenario('k3s-burst-holdout-45'), plan, []), { code: 'LADDER_ORDER' });
  assert.throws(() => assertLadderPosition(getScenario('k3s-burst-holdout-60'), plan, [{ rps: 25 }]), { code: 'LADDER_ORDER' });
  assert.throws(() => resolveLadder(getScenario('k3s-burst-holdout-25'), { CWM_LADDER: '60,45,25' }), { code: 'LADDER_ORDER' });
  assert.throws(() => resolveLadder(getScenario('k3s-burst-holdout-25'), { CWM_LADDER: '30,50' }), { code: 'LADDER_ORDER' });
});

test('k3s-burst-holdout-v2 apply ids: all 24 forms accepted; fit-v1 and holdout-v1 ids refused and the reverse', () => {
  let accepted = 0;
  for (const rep of ['1', '2', '3']) {
    for (const arm of ['med', 'std2']) {
      for (const letter of ['', 'a', 'b', 'c']) {
        const id = 'k3s-burst-holdout-v2-r' + rep + '-' + arm + letter + '-20270118';
        for (const key of HOLDOUT_V2) {
          const parsed = assertK3sBurstTestId(getScenario(key), id);
          assert.equal(parsed.campaign, 'k3s-burst-holdout-v2');
          assert.equal(parsed.split, 'holdout');
          assert.equal(parsed.rep, Number(rep));
          assert.equal(parsed.machineType, arm === 'med' ? 'e2-medium' : 'e2-standard-2');
          assert.equal(parsed.replacement, letter || null);
        }
        accepted += 1;
      }
    }
  }
  assert.equal(accepted, 24);
  for (const id of ['k3s-burst-fit-v1-r1-med-20261220', 'k3s-burst-holdout-v1-r1-med-20261220',
    'k3s-burst-holdout-v1-r3-std2c-20261218', 'k3s-burst-holdout-v3-r1-med-20261220',
    'k3s-burst-holdout-v2-r4-med-20261220', 'k3s-burst-holdout-v2-r1-medd-20261220',
    'k3s-burst-holdout-v2-r1-med-20261340']) {
    for (const key of HOLDOUT_V2) assert.throws(() => assertK3sBurstTestId(getScenario(key), id), { code: 'TEST_ID_MISMATCH' }, id + ' on ' + key);
  }
  for (const key of [...FIT, ...HOLDOUT]) {
    assert.throws(() => assertK3sBurstTestId(getScenario(key), HOLDOUT_V2_ID), { code: 'TEST_ID_MISMATCH' }, key);
  }
  // v1 ids still parse exactly as before.
  assert.deepEqual(parseK3sBurstTestId('k3s-burst-holdout-v1-r2-std2a-20261218'), {
    campaign: 'k3s-burst-holdout-v1', split: 'holdout', rep: 2, arm: 'std2', machineType: 'e2-standard-2', replacement: 'a', stamp: '20261218',
  });
  assert.equal(parseK3sBurstTestId('k3s-burst-fit-v2-r1-med-20261220'), null);
});

test('k3s-burst-holdout-v2 keys run and collect end to end offline on a v2 apply id; collect matches run-k3s.schema.json', async () => {
  for (const [testId, machineType] of [[HOLDOUT_V2_ID, 'e2-medium'], ['k3s-burst-holdout-v2-r2-std2b-20270119', 'e2-standard-2']]) {
    const h = harnessContext({ testId, machineType });
    for (const [index, key] of HOLDOUT_V2.entries()) {
      const n = Number(key.split('-').pop());
      const mock = createK3sGcloudMock({ burstN: n, testId });
      const run = await adapter('run', key, h, mock);
      assert.equal(run.code, 0, JSON.stringify(run.payload.error));
      assert.equal(run.payload.rung_pos, index + 1);
      const start = mock.calls.find((c) => c.kind === 'k6-start');
      assert.match(start.command, new RegExp("export SCENARIO='" + key + "'"));
      assert.match(start.command, new RegExp("export BURST_N='" + n + "'"));
      const collected = await adapter('collect', key, h, mock);
      assert.equal(collected.code, 0, JSON.stringify(collected.payload.error));
      const doc = collected.payload.run;
      validateK3sSchema(doc);
      assert.equal(doc.campaign, 'k3s-burst-holdout-v2');
      assert.equal(doc.split, 'holdout');
      assert.equal(doc.scenario, key);
      assert.equal(doc.burstN, n);
      assert.deepEqual(doc.ladder, [25, 45, 60]);
      assert.equal(doc.scoring, null);
    }
  }
});

test('k3s-burst run refuses a holdout-v1 id on a holdout-v2 key and a v2 id on holdout-v1 and fit keys before any load', async () => {
  for (const [testId, key] of [[HOLDOUT_ID, 'k3s-burst-holdout-25'], [HOLDOUT_V2_ID, 'k3s-burst-holdout-30'],
    [HOLDOUT_V2_ID, 'k3s-burst-fit-10'], [FIT_ID, 'k3s-burst-holdout-60']]) {
    const h = harnessContext({ testId, machineType: 'e2-medium' });
    const mock = createK3sGcloudMock({ burstN: 25, testId });
    const run = await adapter('run', key, h, mock);
    assert.equal(run.code, 1);
    assert.equal(run.payload.error.code, 'TEST_ID_MISMATCH', testId + ' on ' + key);
    assert.ok(!mock.calls.some((c) => c.kind === 'k6-start'), 'no load started');
  }
});

test('wait-ready capability check lists the k3s-burst-holdout-v2 keys', async () => {
  const stdout = new MemoryStream();
  const code = await main(['wait-ready', '--json'], {
    stdout,
    stderr: new MemoryStream(),
    env: {},
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'No outputs found' }) },
  });
  const payload = JSON.parse(stdout.toString());
  assert.equal(code, 0);
  for (const key of HOLDOUT_V2) assert.ok(payload.supportedScenarios.includes(key), key);
});

// ---- adapter 1.16.0: k3s-burst-holdout-v3 keys, ladder 15 -> 35 -> 55 and apply ids ----

const HOLDOUT_V3_ID = 'k3s-burst-holdout-v3-r1-med-20270118';

test('k3s-burst-holdout-v3 keys carry campaign k3s-burst-holdout-v3, split holdout and ladder 15 -> 35 -> 55', () => {
  assert.deepEqual([...K3S_BURST_HOLDOUT_V3_LADDER], [15, 35, 55]);
  for (const key of HOLDOUT_V3) {
    const spec = getScenario(key);
    const n = Number(key.split('-').pop());
    assert.equal(spec.campaign, 'k3s-burst-holdout-v3');
    assert.equal(spec.split, 'holdout');
    assert.equal(spec.kind, 'holdout');
    assert.equal(spec.burstJobs, n);
    assert.equal(spec.rps, n, 'rps carries N for ladder order only');
    assert.deepEqual(spec.ladder, [15, 35, 55]);
    assert.equal(spec.enforceLadder, true);
    assert.equal(spec.requiredRegion, 'us-central1');
    assert.deepEqual(spec.machineTypes, ['e2-medium', 'e2-standard-2']);
    assert.equal(spec.workload.script, 'k3s-burst.js');
    assert.equal(spec.workload.envValue, String(n));
    assert.deepEqual([spec.baselineSeconds, spec.scoredSeconds, spec.recoverySeconds], [120, 600, 600]);
    // load/k3s-burst.js (byte-identical to the earlier k3s-burst pins) accepts the key for its BURST_N.
    assert.match(key, new RegExp('^k3s-burst-(fit|holdout)-' + n + '$'));
  }
  // The earlier campaigns keep their own ladders and campaigns.
  assert.deepEqual(getScenario('k3s-burst-holdout-25').ladder, [25, 45, 60]);
  assert.equal(getScenario('k3s-burst-holdout-60').campaign, 'k3s-burst-holdout-v2');
  assert.deepEqual(getScenario('k3s-burst-holdout-30').ladder, [30, 50]);
  assert.equal(getScenario('k3s-burst-holdout-50').campaign, 'k3s-burst-holdout-v1');
  assert.deepEqual(getScenario('k3s-burst-fit-10').ladder, [10, 20, 40]);
});

test('k3s-burst-holdout-v3 ladder accepts only 15 -> 35 -> 55', () => {
  const plan = resolveLadder(getScenario(HOLDOUT_V3[0]), {});
  assert.deepEqual(plan, { ladder: [15, 35, 55], enforce: true });
  const history = [];
  for (const key of HOLDOUT_V3) {
    const meta = assertLadderPosition(getScenario(key), plan, history);
    assert.equal(meta.rung_pos, history.length + 1);
    history.push({ rps: getScenario(key).rps });
  }
  assert.throws(() => assertLadderPosition(getScenario(HOLDOUT_V3[0]), plan, history), { code: 'LADDER_ORDER' });
  assert.throws(() => assertLadderPosition(getScenario('k3s-burst-holdout-35'), plan, []), { code: 'LADDER_ORDER' });
  assert.throws(() => assertLadderPosition(getScenario('k3s-burst-holdout-55'), plan, [{ rps: 15 }]), { code: 'LADDER_ORDER' });
  assert.throws(() => resolveLadder(getScenario('k3s-burst-holdout-15'), { CWM_LADDER: '55,35,15' }), { code: 'LADDER_ORDER' });
  assert.throws(() => resolveLadder(getScenario('k3s-burst-holdout-15'), { CWM_LADDER: '25,45,60' }), { code: 'LADDER_ORDER' });
});

test('k3s-burst-holdout-v3 apply ids: all 24 forms accepted; fit-v1, holdout-v1 and holdout-v2 ids refused and the reverse', () => {
  let accepted = 0;
  for (const rep of ['1', '2', '3']) {
    for (const arm of ['med', 'std2']) {
      for (const letter of ['', 'a', 'b', 'c']) {
        const id = 'k3s-burst-holdout-v3-r' + rep + '-' + arm + letter + '-20270118';
        for (const key of HOLDOUT_V3) {
          const parsed = assertK3sBurstTestId(getScenario(key), id);
          assert.equal(parsed.campaign, 'k3s-burst-holdout-v3');
          assert.equal(parsed.split, 'holdout');
          assert.equal(parsed.rep, Number(rep));
          assert.equal(parsed.machineType, arm === 'med' ? 'e2-medium' : 'e2-standard-2');
          assert.equal(parsed.replacement, letter || null);
        }
        accepted += 1;
      }
    }
  }
  assert.equal(accepted, 24);
  for (const id of ['k3s-burst-fit-v1-r1-med-20261220', 'k3s-burst-holdout-v1-r1-med-20261220',
    'k3s-burst-holdout-v2-r1-med-20261220', 'k3s-burst-holdout-v2-r3-std2c-20261219',
    'k3s-burst-holdout-v4-r1-med-20261220', 'k3s-burst-holdout-v3-r4-med-20261220',
    'k3s-burst-holdout-v3-r1-medd-20261220', 'k3s-burst-holdout-v3-r1-med-20261340']) {
    for (const key of HOLDOUT_V3) assert.throws(() => assertK3sBurstTestId(getScenario(key), id), { code: 'TEST_ID_MISMATCH' }, id + ' on ' + key);
  }
  for (const key of [...FIT, ...HOLDOUT, ...HOLDOUT_V2]) {
    assert.throws(() => assertK3sBurstTestId(getScenario(key), HOLDOUT_V3_ID), { code: 'TEST_ID_MISMATCH' }, key);
  }
  // Earlier ids still parse exactly as before.
  assert.deepEqual(parseK3sBurstTestId('k3s-burst-holdout-v2-r2-std2a-20261218'), {
    campaign: 'k3s-burst-holdout-v2', split: 'holdout', rep: 2, arm: 'std2', machineType: 'e2-standard-2', replacement: 'a', stamp: '20261218',
  });
  assert.equal(parseK3sBurstTestId('k3s-burst-fit-v3-r1-med-20261220'), null);
});

test('k3s-burst-holdout-v3 keys run and collect end to end offline on a v3 apply id; collect matches run-k3s.schema.json', async () => {
  for (const [testId, machineType] of [[HOLDOUT_V3_ID, 'e2-medium'], ['k3s-burst-holdout-v3-r2-std2b-20270119', 'e2-standard-2']]) {
    const h = harnessContext({ testId, machineType });
    for (const [index, key] of HOLDOUT_V3.entries()) {
      const n = Number(key.split('-').pop());
      const mock = createK3sGcloudMock({ burstN: n, testId });
      const run = await adapter('run', key, h, mock);
      assert.equal(run.code, 0, JSON.stringify(run.payload.error));
      assert.equal(run.payload.adapterVersion, '1.16.0');
      assert.equal(run.payload.rung_pos, index + 1);
      const start = mock.calls.find((c) => c.kind === 'k6-start');
      assert.match(start.command, new RegExp("export SCENARIO='" + key + "'"));
      assert.match(start.command, new RegExp("export BURST_N='" + n + "'"));
      const collected = await adapter('collect', key, h, mock);
      assert.equal(collected.code, 0, JSON.stringify(collected.payload.error));
      const doc = collected.payload.run;
      validateK3sSchema(doc);
      assert.equal(doc.campaign, 'k3s-burst-holdout-v3');
      assert.equal(doc.split, 'holdout');
      assert.equal(doc.scenario, key);
      assert.equal(doc.burstN, n);
      assert.deepEqual(doc.ladder, [15, 35, 55]);
      assert.equal(doc.scoring, null);
    }
  }
});

test('k3s-burst run refuses earlier ids on a holdout-v3 key and a v3 id on holdout-v2, holdout-v1 and fit keys before any load', async () => {
  for (const [testId, key] of [[HOLDOUT_ID, 'k3s-burst-holdout-15'], [HOLDOUT_V2_ID, 'k3s-burst-holdout-55'],
    [HOLDOUT_V3_ID, 'k3s-burst-holdout-25'], [HOLDOUT_V3_ID, 'k3s-burst-holdout-30'],
    [HOLDOUT_V3_ID, 'k3s-burst-fit-10'], [FIT_ID, 'k3s-burst-holdout-35']]) {
    const h = harnessContext({ testId, machineType: 'e2-medium' });
    const mock = createK3sGcloudMock({ burstN: 15, testId });
    const run = await adapter('run', key, h, mock);
    assert.equal(run.code, 1);
    assert.equal(run.payload.error.code, 'TEST_ID_MISMATCH', testId + ' on ' + key);
    assert.ok(!mock.calls.some((c) => c.kind === 'k6-start'), 'no load started');
  }
});

test('wait-ready capability check lists the k3s-burst-holdout-v3 keys', async () => {
  const stdout = new MemoryStream();
  const code = await main(['wait-ready', '--json'], {
    stdout,
    stderr: new MemoryStream(),
    env: {},
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'No outputs found' }) },
  });
  const payload = JSON.parse(stdout.toString());
  assert.equal(code, 0);
  assert.equal(payload.adapterVersion, '1.16.0');
  for (const key of HOLDOUT_V3) assert.ok(payload.supportedScenarios.includes(key), key);
});
