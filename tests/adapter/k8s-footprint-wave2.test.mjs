// Offline tests for the k8s-footprint-wave2 adapter key (adapter 1.18.0).
// gcloud and terraform are mocked. No number here is a measurement.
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
import { FOOTPRINT_WAVE2_IMAGES as IMAGES, FOOTPRINT_WAVE2_STAGES as STAGES, parseFootprintWave2TestId } from '../../scripts/lib/adapter/footprint-wave2.mjs';
import { parseFootprintTestId } from '../../scripts/lib/adapter/footprint.mjs';
import { MemoryStream } from '../helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHA = '0123456789abcdef0123456789abcdef01234567';
const ID = 'k8s-footprint-wave2-r1-std2-20261230';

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

const KEY = 'k8s-footprint-wave2';
const RUN = ['run', '--scenario', KEY, '--json'];
const COLLECT = ['collect', '--scenario', KEY, '--json'];

let cachedRaw = null;
function syntheticRaw() {
  if (cachedRaw) return cachedRaw;
  const dir = mkdtempSync(path.join(tmpdir(), 'footprint2-raw-'));
  execFileSync('python3', ['-c', [
    'import sys, importlib.util',
    'spec = importlib.util.spec_from_file_location("t", sys.argv[1])',
    'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
    'm.synth_raw(sys.argv[2])',
  ].join('\n'), path.join(ROOT, 'tests/test_k8s_footprint_wave2.py'), dir]);
  cachedRaw = {};
  for (const name of readdirSync(dir)) cachedRaw[name] = gzipSync(readFileSync(path.join(dir, name))).toString('base64');
  return cachedRaw;
}

const wrap = (o) => `---K3S_JSON---\n${JSON.stringify(o)}\n---END_K3S_JSON---\n`;
const isDriverFile = (n) => /^(driver-cpu|load|exporter|seed)-/.test(n);

function mockGcloud({ seedFails = null, failAt = null, skipLoads = false, driverBoots = 0, loadHangs = false } = {}) {
  const calls = [];
  const queue = skipLoads ? [] : IMAGES.flatMap((k) => [
    { state: 'waiting-seed', stage: `${k}-idle` },
    { state: 'waiting-load', stage: `${k}-loaded` },
    { state: 'waiting-load-stop', stage: `${k}-loaded` },
  ]);
  let stale = null;
  const files = (vm) => Object.fromEntries(Object.entries(syntheticRaw()).filter(([n]) => isDriverFile(n) === (vm === 'driver')));
  async function runGcloud(args) {
    const vm = args[2].includes('-drv-') ? 'driver' : 'node';
    const command = args[args.indexOf('--command') + 1];
    const line = command.split('\n').pop();
    const [sub, ...rest] = [...line.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    calls.push({ sub, vm, rest });
    const ok = (o) => ({ code: 0, stdout: wrap(o), stderr: '' });
    switch (sub) {
      case 'node-status':
        return ok({ footprintReady: { gitSha: SHA }, k3sBinaryPresent: false, k3sUnitPresent: false, controllerPresent: true, cgroupV2: true });
      case 'driver-info':
        return ok({ addresses: ['10.44.0.3'] });
      case 'driver-status': {
        const up = driverBoots-- <= 0;
        return ok({ optCwmBenchPresent: up, resultsRawPresent: up, resultsRawWritable: up, loadScriptsPresent: true, k6Present: true, targetEnvPresent: up, measurementSha: up ? SHA : null });
      }
      case 'node-start':
        return ok({ ok: true, status: { state: 'running', stage: 'bare-os' } });
      case 'node-controller-status':
        if (failAt) return ok({ status: { state: 'failed', stage: failAt, error: 'boom' } });
        if (stale) { const s = stale; stale = null; return ok({ status: s }); }
        return ok({ status: queue[0] || { state: 'done', stage: 'ollama-loaded' } });
      case 'driver-seed':
        return ok(rest[1] === seedFails ? { ok: false, error: 'refused' } : { ok: true });
      case 'driver-load-start':
        return ok({ ok: true });
      case 'driver-load-status':
        return ok(loadHangs ? { complete: false } : { complete: true, exitCode: 0 });
      case 'node-mark':
        stale = queue.shift(); // the controller may report the same state once more
        return ok({ ok: true });
      case 'list':
        return ok({ files: Object.keys(files(vm)) });
      case 'fetch': {
        const all = files(vm);
        return ok({ files: Object.fromEntries(rest.slice(1).map((n) => [n, all[n]])) });
      }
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
    CWM_SCENARIO: KEY,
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

test('adapter 1.18.0 registers k8s-footprint-wave2 beside wave 1', () => {
  assert.equal(ADAPTER_VERSION, '1.18.0');
  assert.ok(listScenarioKeys().includes(KEY));
  assert.ok(listScenarioKeys().includes('k8s-footprint-wave1'));
  const spec = getScenario(KEY);
  assert.equal(spec.campaign, KEY);
  assert.equal(spec.footprintMode, true);
  assert.deepEqual(spec.stages, [...STAGES]);
  assert.deepEqual([spec.settleSeconds, spec.windowSeconds, spec.warmupSeconds], [300, 600, 60]);
  const images = JSON.parse(readFileSync(path.join(ROOT, 'footprint-k8s-wave2/images.json'), 'utf8')).images;
  assert.deepEqual(images.map((i) => i.key), [...IMAGES]);
});

test('wave 2 apply ids are accepted only by wave 2', () => {
  for (const r of [1, 2, 3]) for (const l of ['', 'a', 'b', 'c']) {
    const id = `k8s-footprint-wave2-r${r}-std2${l}-20261230`;
    assert.equal(parseFootprintWave2TestId(id).rep, r);
    assert.equal(parseFootprintTestId(id), null);
  }
  for (const bad of ['k8s-footprint-wave1-r1-std2-20261230', 'k8s-footprint-wave2-r4-std2-20261230',
    'k8s-footprint-wave2-r1-med-20261230', 'k8s-footprint-wave2-r1-std2d-20261230', 'k8s-footprint-wave2-r1-std2-20260230']) {
    assert.equal(parseFootprintWave2TestId(bad), null, bad);
  }
});

test('wave 2 runs every handshake once and collects per-image values', async () => {
  const s = setup({ mock: { driverBoots: 2 } });
  const run = await runAdapter(RUN, s);
  assert.equal(run.code, 0, JSON.stringify(run.payload));
  const subs = s.mock.calls.map((c) => c.sub);
  assert.deepEqual(subs.slice(0, 6), ['node-status', 'driver-status', 'driver-status', 'driver-status', 'driver-info', 'node-start']);
  assert.deepEqual(s.mock.calls.find((c) => c.sub === 'node-start').rest.slice(1), ['10.44.0.3', '300', '600', '60']);
  const loads = s.mock.calls.filter((c) => c.sub === 'driver-load-start');
  assert.deepEqual(loads.map((c) => c.rest[1]), [...IMAGES]);
  assert.equal(loads[0].rest[3], '690');
  assert.deepEqual(s.mock.calls.filter((c) => c.sub === 'node-mark').map((c) => c.rest.slice(1).join(':')),
    IMAGES.flatMap((k) => [`seed-done:${k}`, `load-started:${k}`, `load-done:${k}`]));
  assert.equal((await runAdapter(RUN, s)).payload.error.code, 'FOOTPRINT_ALREADY_RUN');

  const col = await runAdapter(COLLECT, s);
  assert.equal(col.code, 0, JSON.stringify(col.payload));
  const doc = col.payload.run;
  assert.equal(doc.schemaVersion, 'run-k8s-footprint-wave2/1');
  assert.equal(doc.validity.valid, true, JSON.stringify(doc.validity));
  assert.equal(doc.k3sBaseline.memoryMiB, 900);
  assert.equal(doc.images.grafana.idle.memoryRssMiB, 100);
  assert.equal(doc.images.grafana.loaded.cpuMillicores, 200);
  assert.equal(Object.keys(doc.pins.images).length, 6);
  assert.equal(Object.keys(doc.stageCollects).length, 14);
  assert.equal(doc.scoring, null);
  assert.ok(s.mock.calls.filter((c) => c.sub === 'fetch').every((c) => c.rest.length <= 5));
});

test('wave 2 refusals and runner faults', async () => {
  const code = async (opts, argv = RUN, extra = {}) => {
    const s = setup(opts);
    return (await runAdapter(argv, { env: s.env, deps: { ...s.deps, ...extra } })).payload.error.code;
  };
  assert.equal(await code({ outputs: { footprintMode: false } }), 'FOOTPRINT_MODE_REQUIRED');
  assert.equal(await code({ testId: 'k8s-footprint-wave1-r1-std2-20261230' }), 'TEST_ID_MISMATCH');
  assert.equal(await code({ outputs: { machineType: 'e2-medium' } }), 'MACHINE_TYPE_MISMATCH');
  assert.equal(await code({}, COLLECT), 'FOOTPRINT_COLLECT_RUN_MISSING');
  assert.equal(await code({ mock: { seedFails: 'redis' } }), 'FOOTPRINT_SEED_FAILED');
  assert.equal(await code({ mock: { failAt: 'mongo-idle' } }), 'FOOTPRINT_STAGE_FAILED');
  assert.equal(await code({ mock: { skipLoads: true } }), 'FOOTPRINT_LOAD_NOT_STARTED');
  assert.equal(await code({ mock: { loadHangs: true } }, RUN, { footprintLoadStopWaitMs: 0 }), 'FOOTPRINT_LOAD_STOP_TIMEOUT');
});

test('wait-ready takes the wave 2 path and dry-run validate accepts the key', async () => {
  const s = setup();
  const env = { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true', CWM_SCENARIO: KEY };
  const cap = await runAdapter(['wait-ready', '--json'], { env, deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'No state file was found!' }) } });
  assert.ok(cap.payload.supportedScenarios.includes(KEY));
  const ready = await runAdapter(['wait-ready', '--json'], { env, deps: s.deps });
  assert.equal(ready.payload.ok, true, JSON.stringify(ready.payload));
  assert.equal(ready.payload.ready.driverBootstrap, true);
  const unknown = await runAdapter(['run', '--scenario', 'k8s-footprint-wave2-r1', '--json'], s);
  assert.equal(unknown.payload.error.code, 'UNKNOWN_SCENARIO');
});
