import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { main } from '../../scripts/lib/adapter/main.mjs';
import { ADAPTER_VERSION } from '../../scripts/lib/adapter/version.mjs';
import { SCENARIO_KEYS, getScenario } from '../../scripts/lib/adapter/scenarios.mjs';
import { resolveLadder, assertLadderPosition } from '../../scripts/lib/adapter/ladder.mjs';
import {
  K3S_BURST_ARMS,
  K3S_BURST_BASELINE_S,
  K3S_BURST_RECOVERY_S,
  K3S_BURST_REGION,
  K3S_BURST_SCORED_S,
  K3S_MEM_BURST_FIT_LADDER,
  K3S_MEM_BURST_HOLDOUT_V2_LADDER,
  assertK3sBurstTestId,
  k3sWorkloadDir,
  parseK3sBurstTestId,
} from '../../scripts/lib/adapter/k3s-catalog.mjs';
import { MemoryStream } from '../helpers.mjs';
import { SYNTH_SHA, SYNTH_T0, createK3sGcloudMock, k3sOutputs, makeK3sRaw } from './k3s-synthetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MEM_WORKLOAD_SHA256 = createHash('sha256')
  .update(readFileSync(path.join(ROOT, 'app-k3s-mem-burst', 'workload.json'), 'utf8')).digest('hex');

const MEM_FIT_KEYS = ['k3s-mem-burst-fit-10', 'k3s-mem-burst-fit-25', 'k3s-mem-burst-fit-45'];
const MEM_FIT_ID = 'k3s-mem-burst-fit-v1-r1-med-20261221';

function readRepo(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

function validateSchema(doc) {
  const dir = mkdtempSync(path.join(tmpdir(), 'k3s-mem-schema-'));
  const file = path.join(dir, 'collect.json');
  writeFileSync(file, JSON.stringify(doc));
  execFileSync('python3', ['-c',
    'import json, sys, jsonschema; s=json.load(open(sys.argv[1])); d=json.load(open(sys.argv[2])); jsonschema.Draft202012Validator(s).validate(d)',
    path.join(ROOT, 'schema/run-k3s.schema.json'), file]);
}

function runAdapter(argv, { env = {}, deps = {} } = {}) {
  const stdout = new MemoryStream();
  const stderr = new MemoryStream();
  return main(argv, { stdout, stderr, env, deps, now: () => new Date('2026-12-21T18:00:00Z') })
    .then((code) => ({ code, payload: JSON.parse(stdout.toString()), stderr: stderr.toString() }));
}

function memDeps({ testId, machineType = 'e2-medium', burstN = 10, oom = false, extra = {} } = {}) {
  const tfOut = k3sOutputs({ testId, machineType });
  const mock = createK3sGcloudMock({ burstN, oom, testId, workloadSha256: MEM_WORKLOAD_SHA256 });
  return {
    mock,
    deps: {
      runTerraform: async (args) => (args[0] === 'output' ? { code: 0, stdout: tfOut, stderr: '' } : { code: 0, stdout: '', stderr: '' }),
      runGcloud: mock.runGcloud,
      wait: async () => {},
      k3sReadyPollMs: 1,
      k6PollMs: 1,
      ...extra,
    },
  };
}

test('adapter 1.16.0 registers k3s-mem-burst-fit-{10,25,45} with ladder 10 -> 25 -> 45', () => {
  assert.equal(ADAPTER_VERSION, '1.16.0');
  assert.deepEqual([...K3S_MEM_BURST_FIT_LADDER], [10, 25, 45]);
  for (const key of MEM_FIT_KEYS) {
    assert.ok(SCENARIO_KEYS.includes(key), `SCENARIO_KEYS includes ${key}`);
    const spec = getScenario(key);
    const n = Number(key.split('-').pop());
    assert.equal(spec.campaign, 'k3s-mem-burst-fit-v1');
    assert.equal(spec.split, 'fit');
    assert.equal(spec.harness, 'gcp-k3s');
    assert.equal(spec.requiredRegion, K3S_BURST_REGION);
    assert.deepEqual(spec.machineTypes, Object.values(K3S_BURST_ARMS));
    assert.equal(spec.burstJobs, n);
    assert.equal(spec.rps, n);
    assert.deepEqual(spec.ladder, [10, 25, 45]);
    assert.equal(spec.enforceLadder, true);
    assert.equal(spec.workload.script, 'k3s-mem-burst.js');
    assert.equal(spec.expectedProfile, 'k3s-mem-burst');
  }
  assert.equal(k3sWorkloadDir('k3s-mem-burst-fit-v1'), 'app-k3s-mem-burst');
  assert.equal(k3sWorkloadDir('k3s-mem-burst-fit-v1-r1-med-20261221'), 'app-k3s-mem-burst');
  assert.equal(k3sWorkloadDir('k3s-burst-fit-v1'), 'app-k3s-burst');
});

test('k3s-mem-burst-fit-v1 ladder accepts only 10 -> 25 -> 45', () => {
  const history = [];
  for (const key of MEM_FIT_KEYS) {
    const spec = getScenario(key);
    const plan = resolveLadder(spec, {});
    const meta = assertLadderPosition(spec, plan, history);
    assert.equal(meta.rung_pos, history.length + 1);
    history.push({ scenario: spec.key, rps: spec.rps });
  }
  const rung2 = getScenario('k3s-mem-burst-fit-25');
  assert.throws(() => assertLadderPosition(rung2, resolveLadder(rung2, {}), []), /next rung is/);
  const rung3 = getScenario('k3s-mem-burst-fit-45');
  assert.throws(() => assertLadderPosition(rung3, resolveLadder(rung3, {}), [{ scenario: 'k3s-mem-burst-fit-10', rps: 10 }]), /next rung is/);
});

test('k3s-mem-burst-fit-v1 apply ids: all 24 forms accepted; k3s-burst ids refused and vice versa', () => {
  for (const rep of [1, 2, 3]) {
    for (const arm of ['med', 'std2']) {
      for (const letter of ['', 'a', 'b', 'c']) {
        const id = `k3s-mem-burst-fit-v1-r${rep}-${arm}${letter}-20261221`;
        const parsed = parseK3sBurstTestId(id);
        assert.ok(parsed, id);
        assert.equal(parsed.campaign, 'k3s-mem-burst-fit-v1');
        assert.equal(parsed.split, 'fit');
        assert.equal(parsed.rep, rep);
        assert.equal(parsed.arm, arm);
        assert.equal(parsed.machineType, K3S_BURST_ARMS[arm]);
        assert.equal(parsed.replacement, letter || null);
        assertK3sBurstTestId(getScenario('k3s-mem-burst-fit-10'), id);
      }
    }
  }
  for (const bad of [
    'k3s-burst-fit-v1-r1-med-20261221',
    'k3s-burst-holdout-v3-r1-med-20261221',
    'k3s-mem-burst-holdout-v1-r1-med-20261221',
    'k3s-mem-burst-holdout-v2-r1-med-20261221',
    'k3s-mem-burst-fit-v1-r4-med-20261221',
  ]) {
    assert.throws(() => assertK3sBurstTestId(getScenario('k3s-mem-burst-fit-10'), bad), { code: 'TEST_ID_MISMATCH' });
  }
  assert.throws(() => assertK3sBurstTestId(getScenario('k3s-burst-fit-10'), MEM_FIT_ID), { code: 'TEST_ID_MISMATCH' });
});

test('all three k3s-mem-burst-fit-v1 keys run and collect end to end offline on both arms; collect matches run-k3s.schema.json', async () => {
  for (const [testId, machineType] of [[MEM_FIT_ID, 'e2-medium'], ['k3s-mem-burst-fit-v1-r2-std2a-20261221', 'e2-standard-2']]) {
    const tmp = mkdtempSync(path.join(tmpdir(), 'k3s-mem-e2e-'));
    const statePath = path.join(tmp, 'state.json');
    const rawDir = path.join(tmp, 'raw');
    for (const [idx, key] of MEM_FIT_KEYS.entries()) {
      const n = Number(key.split('-').pop());
      const { deps } = memDeps({ testId, machineType, burstN: n, oom: machineType === 'e2-medium' && n === 45 });
      const env = {
        CWM_CAMPAIGN_ID: testId,
        CWM_SCENARIO: key,
        CWM_RUN_ID: `${testId}-${key}`,
        CWM_MEASUREMENT_SHA: SYNTH_SHA,
        CWM_ADAPTER_STATE: statePath,
        CWM_K3S_RAW_DIR: rawDir,
      };
      const run = await runAdapter(['run', '--scenario', key, '--json'], { env, deps });
      assert.equal(run.code, 0, JSON.stringify(run.payload));
      assert.equal(run.payload.adapterVersion, '1.16.0');
      assert.equal(run.payload.rung_pos, idx + 1);
      const col = await runAdapter(['collect', '--scenario', key, '--json'], { env, deps });
      assert.equal(col.code, 0, JSON.stringify(col.payload));
      const doc = col.payload.run;
      validateSchema(doc);
      assert.equal(doc.campaign, 'k3s-mem-burst-fit-v1');
      assert.equal(doc.split, 'fit');
      assert.equal(doc.scenario, key);
      assert.equal(doc.burstN, n);
      assert.equal(doc.workload.sha256, MEM_WORKLOAD_SHA256);
      assert.equal(doc.workload.pod.memoryLimitMiB, 6144);
      assert.equal(doc.node.pod.limitMiB, 6144);
      assert.equal(doc.scoring, null);
      if (machineType === 'e2-medium' && n === 45) {
        assert.equal(doc.oom.oomOrRestart, true);
        assert.equal(doc.oom.oomKilledCount, 1);
        assert.equal(doc.oom.livenessOrErrorRestartCount, 0);
        assert.equal(doc.oom.restartCause, 'mixed'); // synthetic fixture has cgroup OOMKilled + Node OOMKilling event
      } else {
        assert.equal(doc.oom.oomOrRestart, false);
        assert.equal(doc.oom.restartCause, 'none');
      }
    }
  }
});

test('k3s_metrics.py distinguishes OOMKilled, Evicted, liveness Error, and splits probe timeouts vs non-2xx statuses', () => {
  const runMetrics = (dir) => JSON.parse(execFileSync('python3', [path.join(ROOT, 'scripts/lib/adapter/k3s_metrics.py'), dir], { encoding: 'utf8' }));
  const writeBase = (dir, { podsLines, events, kernelLines, extraK6 = [] }) => {
    const raw = makeK3sRaw({ burstN: 25, oom: false, probeTimeouts: 2 });
    const k6Base = Buffer.from(raw.driverFiles['k6.json.gz'], 'base64');
    const k6Text = execFileSync('python3', ['-c', 'import gzip,sys; sys.stdout.buffer.write(gzip.decompress(sys.stdin.buffer.read()))'], { input: k6Base }).toString('utf8');
    const k6All = k6Text + extraK6.map((o) => JSON.stringify(o)).join('\n') + (extraK6.length ? '\n' : '');
    writeFileSync(path.join(dir, 'k6.json.gz'), gzipSync(Buffer.from(k6All)));
    const dec = (b64) => execFileSync('python3', ['-c', 'import gzip,sys; sys.stdout.buffer.write(gzip.decompress(sys.stdin.buffer.read()))'], { input: Buffer.from(b64, 'base64') });
    writeFileSync(path.join(dir, 'samples.csv'), dec(raw.nodeFiles['samples.csv']));
    writeFileSync(path.join(dir, 'pods.jsonl'), podsLines.join('\n') + '\n');
    writeFileSync(path.join(dir, 'events.json'), JSON.stringify(events));
    writeFileSync(path.join(dir, 'kernel-oom.log'), kernelLines.join('\n') + (kernelLines.length ? '\n' : ''));
    writeFileSync(path.join(dir, 'driver-cpu.csv'), dec(raw.driverFiles['driver-cpu.csv']));
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
      scenario: 'k3s-mem-burst-fit-25', burstN: 25, probeIntervalS: 10, probeTimeoutS: 5,
      jobConcurrency: 64, podLimitMiB: 6144, gateMarginMiB: 128, k3sServiceRestarts: 0,
    }));
  };

  // Case 1: Evicted pod + 502 probe errors alongside timeouts
  const d1 = mkdtempSync(path.join(tmpdir(), 'k3s-mem-evict-'));
  const t = new Date((SYNTH_T0 + 30) * 1000).toISOString();
  writeBase(d1, {
    podsLines: [
      JSON.stringify({ ts: SYNTH_T0 - 10, pod: { uid: 'u1', name: 'p1', phase: 'Running', ready: true, restartCount: 0 } }),
      JSON.stringify({ ts: SYNTH_T0 + 40, pod: { uid: 'u2', name: 'p2', phase: 'Running', ready: true, restartCount: 0 } }),
    ],
    events: [{ ts: SYNTH_T0 + 35, reason: 'Evicted', kind: 'Pod', name: 'p1' }],
    kernelLines: [],
    extraK6: [
      { type: 'Point', metric: 'http_req_duration', data: { time: t, value: 15, tags: { cwm_role: 'probe', phase: 'scored', status: '502' } } },
      { type: 'Point', metric: 'k3s_probe_non2xx', data: { time: t, value: 1, tags: { cwm_role: 'probe', phase: 'scored', status: '502', error_code: '0' } } },
      { type: 'Point', metric: 'http_req_duration', data: { time: t, value: 16, tags: { cwm_role: 'probe', phase: 'scored', status: '502' } } },
      { type: 'Point', metric: 'k3s_probe_non2xx', data: { time: t, value: 1, tags: { cwm_role: 'probe', phase: 'scored', status: '502', error_code: '0' } } },
    ],
  });
  const m1 = runMetrics(d1);
  assert.equal(m1.oom.oomOrRestart, true);
  assert.equal(m1.oom.evictedCount, 1);
  assert.equal(m1.oom.oomKilledCount, 0);
  assert.equal(m1.oom.livenessOrErrorRestartCount, 0);
  assert.equal(m1.oom.restartCause, 'evicted');
  assert.equal(m1.probe.scored.timeouts, 2);
  assert.equal(m1.probe.scored.non2xx, 2);
  assert.deepEqual(m1.probe.scored.non2xxByStatus, { '502': 2 });

  // Case 2: Liveness-probe Error restart (not OOM)
  const d2 = mkdtempSync(path.join(tmpdir(), 'k3s-mem-live-'));
  writeBase(d2, {
    podsLines: [
      JSON.stringify({ ts: SYNTH_T0 - 10, pod: { uid: 'u1', name: 'p1', phase: 'Running', ready: true, restartCount: 0 } }),
      JSON.stringify({ ts: SYNTH_T0 + 40, pod: { uid: 'u1', name: 'p1', phase: 'Running', ready: true, restartCount: 1, lastTerminatedReason: 'Error', lastTerminatedExitCode: 137 } }),
    ],
    events: [{ ts: SYNTH_T0 + 35, reason: 'Killing', kind: 'Pod', name: 'p1' }],
    kernelLines: [],
  });
  const m2 = runMetrics(d2);
  assert.equal(m2.oom.oomOrRestart, true);
  assert.equal(m2.oom.livenessOrErrorRestartCount, 1);
  assert.equal(m2.oom.oomKilledCount, 0);
  assert.equal(m2.oom.restartCause, 'liveness_or_error');

  // Case 3: Pure OOMKilled restart
  const d3 = mkdtempSync(path.join(tmpdir(), 'k3s-mem-oomk-'));
  writeBase(d3, {
    podsLines: [
      JSON.stringify({ ts: SYNTH_T0 - 10, pod: { uid: 'u1', name: 'p1', phase: 'Running', ready: true, restartCount: 0 } }),
      JSON.stringify({ ts: SYNTH_T0 + 40, pod: { uid: 'u1', name: 'p1', phase: 'Running', ready: true, restartCount: 1, lastTerminatedReason: 'OOMKilled', lastTerminatedExitCode: 137 } }),
    ],
    events: [],
    kernelLines: [],
  });
  const m3 = runMetrics(d3);
  assert.equal(m3.oom.oomOrRestart, true);
  assert.equal(m3.oom.oomKilledCount, 1);
  assert.equal(m3.oom.livenessOrErrorRestartCount, 0);
  assert.equal(m3.oom.restartCause, 'oom_killed');
});

test('app-k3s-mem-burst server, workload.json, render_manifest.py, and load/k3s-mem-burst.js checks', async () => {
  const require = createRequire(import.meta.url);
  const server = require('../../app-k3s-mem-burst/src/server.js');
  assert.throws(() => server.readConstants({}), { code: 'WORKLOAD_CONSTANTS_PENDING' });
  const constants = {
    PLAN_NODES: 4, JOB_MEM_MIB: 1, JOB_CPU_ROUNDS: 0, JOB_WAIT_S: 0,
    JOB_APPLY_MEM_MIB: 0, JOB_APPLY_CPU_ROUNDS: 0, JOB_CONCURRENCY: 4, QUEUE_LIMIT: 2,
  };
  let gcCalls = 0;
  const app = server.createApp(constants, { sleep: async () => {}, gc: () => { gcCalls += 1; } });
  const results = [app.submit(), app.submit(), app.submit()];
  assert.equal(results.filter(Boolean).length, 2);
  assert.equal(app.status().rejected, 1);
  for (let i = 0; i < 100 && app.status().completed < 2; i += 1) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(app.status().completed, 2);
  assert.ok(gcCalls >= 1, 'post-drain GC scheduled');

  const script = path.join(ROOT, 'app-k3s-mem-burst/deploy/render_manifest.py');
  const src = path.join(ROOT, 'app-k3s-mem-burst');
  const out = execFileSync('python3', [script, '--workload', path.join(src, 'workload.json'), '--git-sha', SYNTH_SHA, '--src-dir', src], { encoding: 'utf8' });
  const list = JSON.parse(out);
  const deploy = list.items.find((item) => item.kind === 'Deployment');
  const container = deploy.spec.template.spec.containers[0];
  assert.deepEqual(container.command, ['node', '--expose-gc', '/app/src/server.js']);
  assert.equal(container.resources.limits.memory, '6144Mi');
  assert.equal(container.resources.limits.cpu, undefined);

  const k6Text = readRepo('load/k3s-mem-burst.js');
  assert.match(k6Text, new RegExp(`export const BASELINE_S = ${K3S_BURST_BASELINE_S};`));
  assert.match(k6Text, new RegExp(`export const SCORED_S = ${K3S_BURST_SCORED_S};`));
  assert.match(k6Text, new RegExp(`export const RECOVERY_S = ${K3S_BURST_RECOVERY_S};`));
  assert.doesNotMatch(k6Text, /thresholds\s*:/);
});

test('wait-ready capability check lists k3s-mem-burst fit and holdout keys at 1.16.0', async () => {
  const { code, payload } = await runAdapter(['wait-ready', '--json'], {
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'The state file either has no outputs defined' }) },
  });
  assert.equal(code, 0);
  assert.equal(payload.adapterVersion, '1.16.0');
  for (const key of MEM_FIT_KEYS) {
    assert.ok(payload.supportedScenarios.includes(key), key);
  }
});

const MEM_HOLDOUT_KEYS = ['k3s-mem-burst-holdout-20', 'k3s-mem-burst-holdout-35', 'k3s-mem-burst-holdout-55'];

test('adapter 1.16.0 registers k3s-mem-burst-holdout-{20,35,55} with ladder 20 -> 35 -> 55', () => {
  assert.equal(ADAPTER_VERSION, '1.16.0');
  const keys = SCENARIO_KEYS;
  for (const key of MEM_HOLDOUT_KEYS) {
    assert.ok(keys.includes(key), `missing ${key}`);
    const spec = getScenario(key);
    assert.equal(spec.campaign, 'k3s-mem-burst-holdout-v1');
    assert.equal(spec.split, 'holdout');
    assert.equal(spec.kind, 'holdout');
    assert.equal(spec.harness, 'gcp-k3s');
    assert.equal(spec.expectedProfile, 'k3s-mem-burst');
    assert.equal(spec.workload.script, 'k3s-mem-burst.js');
    assert.deepEqual(spec.ladder, [20, 35, 55]);
    assert.equal(spec.enforceLadder, true);
  }
  assert.equal(getScenario('k3s-mem-burst-holdout-20').burstJobs, 20);
  assert.equal(getScenario('k3s-mem-burst-holdout-35').burstJobs, 35);
  assert.equal(getScenario('k3s-mem-burst-holdout-55').burstJobs, 55);
});

test('k3s-mem-burst-holdout-v1 apply id and cross-campaign TEST_ID_MISMATCH', () => {
  const holdoutId = 'k3s-mem-burst-holdout-v1-r1-med-20261223';
  const fitId = 'k3s-mem-burst-fit-v1-r1-med-20261223';
  const specHoldout = getScenario('k3s-mem-burst-holdout-20');
  const specFit = getScenario('k3s-mem-burst-fit-10');
  const parsed = assertK3sBurstTestId(specHoldout, holdoutId);
  assert.equal(parsed.campaign, 'k3s-mem-burst-holdout-v1');
  assert.equal(parsed.split, 'holdout');
  assert.equal(parsed.arm, 'med');
  assert.equal(parsed.machineType, 'e2-medium');
  assert.throws(() => assertK3sBurstTestId(specHoldout, fitId), { code: 'TEST_ID_MISMATCH' });
  assert.throws(() => assertK3sBurstTestId(specFit, holdoutId), { code: 'TEST_ID_MISMATCH' });
});

test('k3s-mem-burst-holdout-v1 wait-ready capability check lists holdout keys at 1.16.0', async () => {
  const { code, payload } = await runAdapter(['wait-ready', '--json'], {
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'The state file either has no outputs defined' }) },
  });
  assert.equal(code, 0);
  assert.equal(payload.adapterVersion, '1.16.0');
  for (const key of MEM_HOLDOUT_KEYS) {
    assert.ok(payload.supportedScenarios.includes(key), key);
  }
});

const MEM_HOLDOUT_V2_KEYS = [
  'k3s-mem-burst-holdout-v2-15',
  'k3s-mem-burst-holdout-v2-30',
  'k3s-mem-burst-holdout-v2-55',
];

test('adapter 1.16.0 registers k3s-mem-burst-holdout-v2-{15,30,55} with ladder 15 -> 30 -> 55', () => {
  assert.equal(ADAPTER_VERSION, '1.16.0');
  assert.deepEqual(K3S_MEM_BURST_HOLDOUT_V2_LADDER, [15, 30, 55]);
  for (const [idx, key] of MEM_HOLDOUT_V2_KEYS.entries()) {
    const n = K3S_MEM_BURST_HOLDOUT_V2_LADDER[idx];
    assert.ok(SCENARIO_KEYS.includes(key), `missing ${key}`);
    const spec = getScenario(key);
    assert.equal(spec.campaign, 'k3s-mem-burst-holdout-v2');
    assert.equal(spec.split, 'holdout');
    assert.equal(spec.kind, 'holdout');
    assert.equal(spec.harness, 'gcp-k3s');
    assert.equal(spec.expectedProfile, 'k3s-mem-burst');
    assert.equal(spec.workload.script, 'k3s-mem-burst.js');
    assert.equal(spec.workload.envValue, String(n));
    assert.equal(spec.workload.k6Scenario, `k3s-mem-burst-holdout-${n}`);
    assert.match(spec.workload.k6Scenario, new RegExp(`^k3s-mem-burst-(fit|holdout)-${n}$`));
    assert.deepEqual(spec.ladder, [15, 30, 55]);
    assert.equal(spec.enforceLadder, true);
    assert.equal(spec.burstJobs, n);
  }
  const plan = resolveLadder(getScenario(MEM_HOLDOUT_V2_KEYS[0]), {});
  assert.deepEqual(plan, { ladder: [15, 30, 55], enforce: true });
  const history = [];
  for (const key of MEM_HOLDOUT_V2_KEYS) {
    const meta = assertLadderPosition(getScenario(key), plan, history);
    assert.equal(meta.rung_pos, history.length + 1);
    history.push({ rps: getScenario(key).rps });
  }
  assert.throws(() => assertLadderPosition(getScenario(MEM_HOLDOUT_V2_KEYS[0]), plan, history), { code: 'LADDER_ORDER' });
  assert.throws(() => assertLadderPosition(getScenario(MEM_HOLDOUT_V2_KEYS[1]), plan, []), { code: 'LADDER_ORDER' });
  assert.throws(() => assertLadderPosition(getScenario(MEM_HOLDOUT_V2_KEYS[2]), plan, [{ rps: 15 }]), { code: 'LADDER_ORDER' });
});

test('k3s-mem-burst-holdout-v2 apply id and cross-campaign TEST_ID_MISMATCH', () => {
  const v2Id = 'k3s-mem-burst-holdout-v2-r1-med-20261226';
  const v1Id = 'k3s-mem-burst-holdout-v1-r1-med-20261226';
  const fitId = 'k3s-mem-burst-fit-v1-r1-med-20261226';
  const specV2 = getScenario('k3s-mem-burst-holdout-v2-15');
  const specV1 = getScenario('k3s-mem-burst-holdout-20');
  const specFit = getScenario('k3s-mem-burst-fit-10');
  const parsed = assertK3sBurstTestId(specV2, v2Id);
  assert.equal(parsed.campaign, 'k3s-mem-burst-holdout-v2');
  assert.equal(parsed.split, 'holdout');
  assert.equal(parsed.arm, 'med');
  assert.equal(parsed.machineType, 'e2-medium');
  assert.equal(k3sWorkloadDir(v2Id), 'app-k3s-mem-burst');
  assert.throws(() => assertK3sBurstTestId(specV2, v1Id), { code: 'TEST_ID_MISMATCH' });
  assert.throws(() => assertK3sBurstTestId(specV2, fitId), { code: 'TEST_ID_MISMATCH' });
  assert.throws(() => assertK3sBurstTestId(specV1, v2Id), { code: 'TEST_ID_MISMATCH' });
  assert.throws(() => assertK3sBurstTestId(specFit, v2Id), { code: 'TEST_ID_MISMATCH' });
});

test('k3s-mem-burst-holdout-v2 wait-ready capability check lists v2 keys at 1.16.0', async () => {
  const { code, payload } = await runAdapter(['wait-ready', '--json'], {
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'The state file either has no outputs defined' }) },
  });
  assert.equal(code, 0);
  assert.equal(payload.adapterVersion, '1.16.0');
  for (const key of MEM_HOLDOUT_V2_KEYS) {
    assert.ok(payload.supportedScenarios.includes(key), key);
  }
});
