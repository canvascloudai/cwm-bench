// Offline tests for the k8s-footprint-wave1 adapter key (adapter 1.17.0).
// gcloud and terraform are mocked; raw files come from the synthetic generator
// in tests/test_k8s_footprint_wave1.py. No number here is a measurement.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { main } from '../../scripts/lib/adapter/main.mjs';
import { ADAPTER_VERSION } from '../../scripts/lib/adapter/version.mjs';
import { getScenario, listScenarioKeys } from '../../scripts/lib/adapter/scenarios.mjs';
import {
  FOOTPRINT_STAGES,
  assertFootprintTestId,
  parseFootprintTestId,
} from '../../scripts/lib/adapter/footprint.mjs';
import { MemoryStream } from '../helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHA = '0123456789abcdef0123456789abcdef01234567';
const ID = 'k8s-footprint-wave1-r1-std2-20261228';

function outputs({ testId = ID, footprintMode = true, machineType = 'e2-standard-2' } = {}) {
  const v = (value) => ({ value });
  return JSON.stringify({
    project_id: v('cwm-example-proj'),
    region: v('us-central1'),
    zone: v('us-central1-c'),
    node_name: v(`cwm-k3s-k3s-${testId}`),
    driver_name: v(`cwm-k3s-drv-${testId}`),
    node_internal_ip: v('10.44.0.2'),
    footprint_mode: v(footprintMode),
    topology_declaration: v({
      harness: 'gcp-k3s', region: 'us-central1', zone: 'us-central1-c', machine_type: machineType,
      driver_machine_type: 'e2-standard-2', node_count: 1, k3s_version: 'v1.37.3+k3s1', k6_version: 'v0.54.0',
      app_source_git_ref: SHA, test_id: testId,
    }),
  });
}

function syntheticRaw() {
  const dir = mkdtempSync(path.join(tmpdir(), 'footprint-raw-'));
  execFileSync('python3', ['-c', [
    'import sys, importlib.util',
    'spec = importlib.util.spec_from_file_location("t", sys.argv[1])',
    'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
    'm.synth_raw(sys.argv[2])',
  ].join('\n'), path.join(ROOT, 'tests/test_k8s_footprint_wave1.py'), dir]);
  const files = {};
  for (const name of readdirSync(dir)) files[name] = gzipSync(readFileSync(path.join(dir, name))).toString('base64');
  return files;
}

const wrap = (o) => `---K3S_JSON---\n${JSON.stringify(o)}\n---END_K3S_JSON---\n`;

const driverReady = () => ({
  optCwmBenchPresent: true, resultsRawPresent: true, resultsRawWritable: true, stubPresent: true,
  k6Present: true, targetEnvPresent: true, measurementSha: SHA,
});
const driverBooting = () => ({
  optCwmBenchPresent: false, resultsRawPresent: false, resultsRawWritable: false, stubPresent: false,
  k6Present: true, targetEnvPresent: false, measurementSha: null,
});

function mockGcloud({ bareOs = true, k3sInstalled = false, driverStatuses = null } = {}) {
  const calls = [];
  let polls = 0;
  let loadStarted = false;
  const raw = syntheticRaw();
  const nodeFiles = Object.fromEntries(Object.entries(raw).filter(([n]) => !['driver-cpu.csv', 'k6-summary.json'].includes(n)));
  const driverFiles = Object.fromEntries(Object.entries(raw).filter(([n]) => ['driver-cpu.csv', 'k6-summary.json'].includes(n)));
  driverFiles['k6-exit.code'] = gzipSync(Buffer.from('0\n')).toString('base64');
  async function runGcloud(args) {
    if (args[0] !== 'compute' || args[1] !== 'ssh') throw new Error(`unexpected gcloud ${args.slice(0, 3).join(' ')}`);
    const vm = args[2].includes('-drv-') ? 'driver' : 'node';
    const command = args[args.indexOf('--command') + 1];
    const sub = (command.match(/cwm-footprint-remote\.py '([a-z-]+)'/) || [])[1];
    calls.push({ sub, vm, command });
    const ok = (o) => ({ code: 0, stdout: wrap(o), stderr: '' });
    switch (sub) {
      case 'node-status':
        return ok({
          footprintReady: bareOs ? { gitSha: SHA, footprintMode: true, k3sInstalled: false } : null,
          k3sBinaryPresent: k3sInstalled, k3sUnitPresent: false, controllerPresent: true, cgroupV2: true,
        });
      case 'driver-info':
        return ok({ addresses: ['10.44.0.3'] });
      case 'driver-status': {
        if (!driverStatuses || !driverStatuses.length) return ok(driverReady());
        return ok(driverStatuses.length > 1 ? driverStatuses.shift() : driverStatuses[0]);
      }
      case 'node-start':
        return ok({ ok: true, pid: 1, status: { state: 'running', stage: 'bare-os' } });
      case 'node-controller-status': {
        polls += 1;
        if (polls < 2) return ok({ status: { state: 'running', stage: 'argo-cd' } });
        if (!loadStarted) return ok({ status: { state: 'waiting-load', stage: 'litellm-loaded' } });
        return ok({ status: { state: 'done', stage: 'litellm-loaded' } });
      }
      case 'driver-stub-start':
        return ok({ ok: true, health: '{"status": "ok"}' });
      case 'driver-load-start':
        return ok({ ok: true, cpuPid: 2 });
      case 'node-load-started':
        loadStarted = true;
        return ok({ ok: true });
      case 'driver-load-status':
        return ok({ complete: true, exitCode: 0 });
      case 'node-fetch':
        return ok({ files: nodeFiles });
      case 'driver-fetch':
        return ok({ files: driverFiles });
      default:
        throw new Error(`unexpected remote subcommand ${sub}`);
    }
  }
  return { runGcloud, calls };
}

async function runAdapter(argv, { env = {}, deps = {} } = {}) {
  const stdout = new MemoryStream();
  const stderr = new MemoryStream();
  const code = await main(argv, { stdout, stderr, env, deps, now: () => new Date('2026-12-28T12:00:00Z') });
  return { code, payload: JSON.parse(stdout.toString()), stderr: stderr.toString() };
}

function setup(opts = {}) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'footprint-adapter-'));
  const mock = mockGcloud(opts.mock || {});
  const env = {
    CWM_CAMPAIGN_ID: opts.testId || ID,
    CWM_RUN_ID: 'footprint-run-1',
    CWM_SCENARIO: 'k8s-footprint-wave1',
    CWM_MEASUREMENT_SHA: SHA,
    CWM_HARNESS: 'gcp-k3s',
    CWM_ADAPTER_STATE: path.join(tmp, 'state.json'),
    CWM_K3S_RAW_DIR: path.join(tmp, 'raw'),
    ...(opts.env || {}),
  };
  const deps = {
    runTerraform: async (args) => (args[0] === 'output' ? { code: 0, stdout: outputs(opts.outputs || {}), stderr: '' } : { code: 0, stdout: '', stderr: '' }),
    runGcloud: mock.runGcloud,
    wait: async () => {},
    footprintRunPollMs: 1,
    footprintReadyPollMs: 1,
  };
  return { tmp, mock, env, deps, statePath: path.join(tmp, 'state.json'), repoRoot: ROOT };
}

test('adapter 1.17.0 registers k8s-footprint-wave1 with the five stages', () => {
  assert.equal(ADAPTER_VERSION, '1.17.0');
  assert.ok(listScenarioKeys().includes('k8s-footprint-wave1'));
  const spec = getScenario('k8s-footprint-wave1');
  assert.equal(spec.campaign, 'k8s-footprint-wave1');
  assert.equal(spec.harness, 'gcp-k3s');
  assert.equal(spec.footprintMode, true);
  assert.deepEqual(spec.stages, ['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded']);
  assert.deepEqual([...FOOTPRINT_STAGES], spec.stages);
  assert.equal(spec.settleSeconds, 300);
  assert.equal(spec.windowSeconds, 600);
  assert.deepEqual(spec.machineTypes, ['e2-standard-2']);
  assert.equal(spec.ladder, null);
});

test('k8s-footprint-wave1 apply ids: r1-r3 std2 with optional replacement letter; other ids refused', () => {
  for (const rep of [1, 2, 3]) {
    for (const letter of ['', 'a', 'b', 'c']) {
      const parsed = parseFootprintTestId(`k8s-footprint-wave1-r${rep}-std2${letter}-20261228`);
      assert.ok(parsed);
      assert.equal(parsed.rep, rep);
      assert.equal(parsed.replacement, letter || null);
    }
  }
  for (const bad of [
    'k8s-footprint-wave1-r4-std2-20261228',
    'k8s-footprint-wave1-r1-med-20261228',
    'k8s-footprint-wave1-r1-std2d-20261228',
    'k8s-footprint-wave1-r1-std2-20260230',
    'k3s-burst-fit-v1-r1-std2-20261228',
    'k3s-mem-burst-holdout-v2-r1-std2-20261226',
  ]) {
    assert.equal(parseFootprintTestId(bad), null, bad);
    assert.throws(() => assertFootprintTestId(bad), { code: 'TEST_ID_MISMATCH' });
  }
});

test('k8s-footprint-wave1 runs and collects end to end offline; collect has stage collects and deltas', async () => {
  const s = setup();
  const run = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: { ...s.deps }, });
  // state path isolation
  assert.equal(run.code, 0, JSON.stringify(run.payload));
  assert.equal(run.payload.ok, true);
  assert.equal(run.payload.adapterVersion, '1.17.0');
  const subs = s.mock.calls.map((c) => c.sub);
  assert.deepEqual(subs.slice(0, 5), ['node-status', 'driver-status', 'driver-info', 'driver-stub-start', 'node-start']);
  assert.ok(subs.includes('driver-stub-start'));
  assert.ok(subs.indexOf('driver-load-start') < subs.indexOf('node-load-started'));
  const start = s.mock.calls.find((c) => c.sub === 'node-start');
  assert.match(start.command, /node-start' '[^']+' '10\.44\.0\.3' '300' '600' '60'/);
  const load = s.mock.calls.find((c) => c.sub === 'driver-load-start');
  assert.match(load.command, /'10\.44\.0\.2' '10' '60' '600'/);

  const again = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: s.deps });
  assert.equal(again.payload.ok, false);
  assert.equal(again.payload.error.code, 'FOOTPRINT_ALREADY_RUN');

  const col = await runAdapter(['collect', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: s.deps });
  assert.equal(col.code, 0, JSON.stringify(col.payload));
  const doc = col.payload.run;
  assert.equal(doc.schemaVersion, 'run-k8s-footprint/1');
  assert.equal(doc.ok, true);
  assert.equal(doc.campaign, 'k8s-footprint-wave1');
  assert.equal(doc.measurementSha, SHA);
  assert.deepEqual(Object.keys(doc.stageCollects).sort(), [...FOOTPRINT_STAGES].sort());
  for (const stage of FOOTPRINT_STAGES) assert.equal(doc.stageCollects[stage].ok, true, stage);
  assert.equal(doc.components.k3s.memoryMiB, 900);
  assert.equal(doc.components['argo-cd'].memoryMiB, 800);
  assert.equal(doc.litellm.idle.memoryRssMiB, 400);
  assert.equal(doc.litellm.loaded.memoryRssMiB, 520);
  assert.equal(doc.validity.valid, true, JSON.stringify(doc.validity));
  assert.equal(doc.scoring, null);
  assert.ok(doc.rawFiles.sha256['samples.jsonl']);
  assert.ok(doc.rawFiles.sha256['driver-cpu.csv']);
});

test('k8s-footprint-wave1 refuses a stack that is not in footprint mode, a burst apply id, and e2-medium', async () => {
  const notMode = setup({ outputs: { footprintMode: false } });
  const a = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: notMode.env, deps: notMode.deps });
  assert.equal(a.payload.error.code, 'FOOTPRINT_MODE_REQUIRED');

  const burstId = setup({ testId: 'k3s-burst-fit-v1-r1-std2-20261220' });
  const b = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: burstId.env, deps: burstId.deps });
  assert.equal(b.payload.error.code, 'TEST_ID_MISMATCH');

  const med = setup({ outputs: { machineType: 'e2-medium' } });
  const c = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: med.env, deps: med.deps });
  assert.equal(c.payload.error.code, 'MACHINE_TYPE_MISMATCH');
});

test('k8s-footprint-wave1 refuses a node where K3s is already installed', async () => {
  const s = setup({ mock: { k3sInstalled: true } });
  const run = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: s.deps });
  assert.equal(run.payload.ok, false);
  assert.equal(run.payload.error.code, 'FOOTPRINT_BARE_OS_INVALID');
  assert.equal(run.payload.error.replaceApply ?? true, true);
});

test('collect before run fails with FOOTPRINT_COLLECT_RUN_MISSING', async () => {
  const s = setup();
  const col = await runAdapter(['collect', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: s.deps });
  assert.equal(col.payload.ok, false);
  assert.equal(col.payload.error.code, 'FOOTPRINT_COLLECT_RUN_MISSING');
});

test('wait-ready lists k8s-footprint-wave1 and uses the bare-OS gate only with CWM_FOOTPRINT_MODE=true', async () => {
  const s = setup();
  const cap = await runAdapter(['wait-ready', '--json'], {
    env: { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true' },
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'No state file was found!' }) },
  });
  assert.equal(cap.payload.adapterVersion, '1.17.0');
  assert.ok(cap.payload.supportedScenarios.includes('k8s-footprint-wave1'));
  assert.equal(cap.payload.provisioned, false);

  const ready = await runAdapter(['wait-ready', '--json'], { env: { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true' }, deps: s.deps });
  assert.equal(ready.payload.ok, true, JSON.stringify(ready.payload));
  assert.equal(ready.payload.ready.bareOs, true);

  const burstPath = setup();
  const burst = await runAdapter(['wait-ready', '--json'], { env: { CWM_HARNESS: 'gcp-k3s' }, deps: burstPath.deps });
  // Without CWM_FOOTPRINT_MODE the existing K3s-ready gate runs (it calls node-ready, unknown to this mock).
  assert.equal(burst.payload.ok, false);
  assert.ok(!burstPath.mock.calls.some((c) => c.sub === 'node-status'));
});

test('dry-run validate: the adapter accepts k8s-footprint-wave1 and rejects unknown footprint keys', async () => {
  const s = setup();
  const unknown = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1-r1', '--json'], { env: s.env, deps: s.deps });
  assert.equal(unknown.payload.error.code, 'UNKNOWN_SCENARIO');
  const known = await runAdapter(['collect', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: s.deps });
  assert.notEqual(known.payload.error && known.payload.error.code, 'UNKNOWN_SCENARIO');
});

test('wait-ready in footprint mode waits for the driver bootstrap before reporting ready', async () => {
  const s = setup({ mock: { driverStatuses: [driverBooting(), driverBooting(), driverReady()] } });
  const ready = await runAdapter(['wait-ready', '--json'], { env: { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true' }, deps: s.deps });
  assert.equal(ready.payload.ok, true, JSON.stringify(ready.payload));
  assert.equal(ready.payload.ready.bareOs, true);
  assert.equal(ready.payload.ready.driverBootstrap, true);
  const driverPolls = s.mock.calls.filter((c) => c.sub === 'driver-status');
  assert.equal(driverPolls.length, 3);
  assert.ok(driverPolls.every((c) => c.vm === 'driver'));
});

test('wait-ready fails with FOOTPRINT_READY_TIMEOUT when the driver bootstrap never finishes', async () => {
  const s = setup({ mock: { driverStatuses: [driverBooting()] } });
  const ready = await runAdapter(['wait-ready', '--json'], {
    env: { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true' },
    deps: { ...s.deps, footprintReadyTimeoutMs: 0 },
  });
  assert.equal(ready.payload.ok, false);
  assert.equal(ready.payload.ready.bareOs, true);
  assert.equal(ready.payload.ready.driverBootstrap, false);
  assert.equal(ready.payload.error.code, 'FOOTPRINT_READY_TIMEOUT');
  assert.match(ready.payload.error.message, /driver bootstrap/);
});

test('wait-ready does not accept a driver bootstrapped at a different measurement SHA', async () => {
  const s = setup({ mock: { driverStatuses: [{ ...driverReady(), measurementSha: 'f'.repeat(40) }] } });
  const ready = await runAdapter(['wait-ready', '--json'], {
    env: { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true' },
    deps: { ...s.deps, footprintReadyTimeoutMs: 0 },
  });
  assert.equal(ready.payload.ok, false);
  assert.equal(ready.payload.error.code, 'FOOTPRINT_READY_TIMEOUT');
});

test('run waits for the driver bootstrap before driver-stub-start', async () => {
  const s = setup({ mock: { driverStatuses: [driverBooting(), driverReady()] } });
  const run = await runAdapter(['run', '--scenario', 'k8s-footprint-wave1', '--json'], { env: s.env, deps: s.deps });
  assert.equal(run.payload.ok, true, JSON.stringify(run.payload));
  const subs = s.mock.calls.map((c) => c.sub);
  assert.ok(subs.lastIndexOf('driver-status') < subs.indexOf('driver-stub-start'));
  assert.equal(subs.filter((x) => x === 'driver-status').length, 2);
});

test('driver-status reports the driver bootstrap files created by driver.sh.tftpl', () => {
  const remote = readFileSync(path.join(ROOT, 'scripts/lib/adapter/footprint_remote.py'), 'utf8');
  assert.match(remote, /driver-status/);
  for (const needle of ['/opt/cwm-bench/results/raw', '/opt/cwm-bench/TARGET.env', 'CWM_MEASUREMENT_SHA', 'stub-upstream.py']) {
    assert.ok(remote.includes(needle), needle);
  }
  const driver = readFileSync(path.join(ROOT, 'terraform/gcp-k3s/userdata/driver.sh.tftpl'), 'utf8');
  assert.ok(driver.includes('install -d -m 1777 /opt/cwm-bench/results /opt/cwm-bench/results/raw'));
  assert.ok(driver.includes('/opt/cwm-bench/TARGET.env'));
});
