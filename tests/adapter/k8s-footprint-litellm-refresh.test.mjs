// Offline tests for the k8s-footprint-litellm-refresh adapter key (adapter 1.19.0).
// gcloud and terraform are mocked; raw files come from the synthetic generator
// in tests/test_k8s_footprint_wave1.py. No number here is a measurement.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { main } from '../../scripts/lib/adapter/main.mjs';
import { ADAPTER_VERSION } from '../../scripts/lib/adapter/version.mjs';
import { getScenario, listScenarioKeys } from '../../scripts/lib/adapter/scenarios.mjs';
import {
  REFRESH_STAGES,
  assertFootprintRefreshTestId,
  parseFootprintRefreshTestId,
  readLitellmInput,
} from '../../scripts/lib/adapter/footprint-refresh.mjs';
import { parseFootprintTestId } from '../../scripts/lib/adapter/footprint.mjs';
import { parseFootprintWave2TestId } from '../../scripts/lib/adapter/footprint-wave2.mjs';
import { MemoryStream } from '../helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHA = '0123456789abcdef0123456789abcdef01234567';
const ID = 'k8s-litellm-refresh-r1-std2-20261230';
const KEY = 'k8s-footprint-litellm-refresh';
const V116 = {
  CWM_LITELLM_VERSION: 'v1.116.0',
  CWM_LITELLM_INDEX_DIGEST: 'sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31',
  CWM_LITELLM_AMD64_DIGEST: 'sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3',
};
const V116_IMAGE = `docker.io/litellm/litellm:${V116.CWM_LITELLM_VERSION}@${V116.CWM_LITELLM_INDEX_DIGEST}`;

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

function syntheticRaw(litellm = V116) {
  const dir = mkdtempSync(path.join(tmpdir(), 'footprint-raw-'));
  execFileSync('python3', ['-c', [
    'import sys, importlib.util',
    'spec = importlib.util.spec_from_file_location("t", sys.argv[1])',
    'm = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)',
    'm.synth_raw(sys.argv[2])',
  ].join('\n'), path.join(ROOT, 'tests/test_k8s_footprint_wave1.py'), dir]);
  // Record what the refresh controller records for the requested LiteLLM image.
  const image = `docker.io/litellm/litellm:${litellm.CWM_LITELLM_VERSION}@${litellm.CWM_LITELLM_INDEX_DIGEST}`;
  const markers = JSON.parse(readFileSync(path.join(dir, 'stages.json'), 'utf8'));
  markers.pins = {
    k3sVersion: 'v1.37.3+k3s1', argocdVersion: 'v3.6.7', litellmVersion: litellm.CWM_LITELLM_VERSION,
    litellmImage: image, litellmIndexDigest: litellm.CWM_LITELLM_INDEX_DIGEST, litellmAmd64Digest: litellm.CWM_LITELLM_AMD64_DIGEST,
  };
  markers.covariates.litellmImageId = `docker.io/litellm/litellm@${litellm.CWM_LITELLM_INDEX_DIGEST}`;
  markers.litellmRefresh = { protocol: 'k8s-footprint-version-refresh', litellmVersion: litellm.CWM_LITELLM_VERSION,
    litellmImage: image, litellmIndexDigest: litellm.CWM_LITELLM_INDEX_DIGEST, litellmAmd64Digest: litellm.CWM_LITELLM_AMD64_DIGEST };
  writeFileSync(path.join(dir, 'stages.json'), JSON.stringify(markers));
  writeFileSync(path.join(dir, 'litellm.rendered.yaml'), `        - name: litellm\n          image: ${image}\n`);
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

function mockGcloud({ bareOs = true, k3sInstalled = false, driverStatuses = null, rawLitellm = V116, startStatus = null } = {}) {
  const calls = [];
  let polls = 0;
  let loadStarted = false;
  const raw = syntheticRaw(rawLitellm);
  const nodeFiles = Object.fromEntries(Object.entries(raw).filter(([n]) => !['driver-cpu.csv', 'k6-summary.json'].includes(n)));
  const driverFiles = Object.fromEntries(Object.entries(raw).filter(([n]) => ['driver-cpu.csv', 'k6-summary.json'].includes(n)));
  driverFiles['k6-exit.code'] = gzipSync(Buffer.from('0\n')).toString('base64');
  async function runGcloud(args) {
    if (args[0] !== 'compute' || args[1] !== 'ssh') throw new Error(`unexpected gcloud ${args.slice(0, 3).join(' ')}`);
    const vm = args[2].includes('-drv-') ? 'driver' : 'node';
    const command = args[args.indexOf('--command') + 1];
    const sub = (command.match(/cwm-footprint-(?:refresh-)?remote\.py '([a-z-]+)'/) || [])[1];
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
        return ok({ ok: true, pid: 1, status: startStatus || { state: 'running', stage: 'bare-os' } });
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
    CWM_SCENARIO: KEY,
    ...V116,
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

test('adapter 1.19.0 registers k8s-footprint-litellm-refresh beside wave 1 and wave 2', () => {
  assert.equal(ADAPTER_VERSION, '1.19.0');
  for (const key of ['k8s-footprint-wave1', 'k8s-footprint-wave2', KEY]) assert.ok(listScenarioKeys().includes(key), key);
  const spec = getScenario(KEY);
  assert.equal(spec.campaign, KEY);
  assert.equal(spec.footprintMode, true);
  assert.deepEqual(spec.stages, ['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded']);
  assert.deepEqual([...REFRESH_STAGES], spec.stages);
  assert.deepEqual([spec.settleSeconds, spec.windowSeconds, spec.warmupSeconds], [300, 600, 60]);
  assert.equal(spec.workload.script, 'footprint-k8s-wave1/driver/litellm-loaded.js');
});

test('refresh apply ids: k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD, at most 44 characters; wave ids refused', () => {
  for (const rep of [1, 2, 3]) {
    for (const letter of ['', 'a', 'b', 'c']) {
      const id = `k8s-litellm-refresh-r${rep}-std2${letter}-20261230`;
      assert.ok(id.length <= 44, id);
      const parsed = parseFootprintRefreshTestId(id);
      assert.ok(parsed, id);
      assert.equal(parsed.rep, rep);
      assert.equal(parsed.replacement, letter || null);
      assert.equal(parseFootprintTestId(id), null);
      assert.equal(parseFootprintWave2TestId(id), null);
    }
  }
  for (const bad of [
    'k8s-footprint-wave1-r1-std2-20261230',
    'k8s-footprint-wave2-r1-std2-20261230',
    'k8s-footprint-litellm-refresh-r1-std2-20261230',
    'k8s-litellm-refresh-r4-std2-20261230',
    'k8s-litellm-refresh-r1-med-20261230',
    'k8s-litellm-refresh-r1-std2d-20261230',
    'k8s-litellm-refresh-r1-std2-20260230',
  ]) {
    assert.equal(parseFootprintRefreshTestId(bad), null, bad);
    assert.throws(() => assertFootprintRefreshTestId(bad), { code: 'TEST_ID_MISMATCH' });
  }
  assert.equal(parseFootprintRefreshTestId('k8s-footprint-wave1-r1-std2-20261230'), null);
  assert.equal(parseFootprintTestId(ID), null);
});

test('LiteLLM input validation accepts stable tags and refuses pre-releases, aliases and bad digests', () => {
  for (const tag of ['v1.116.0', '1.116.0', 'v1.115.1', 'v1.83.14-stable', 'v1.83.10-stable.patch.3', 'v1.81.12-stable.1']) {
    assert.equal(readLitellmInput({ ...V116, CWM_LITELLM_VERSION: tag }).version, tag);
  }
  assert.equal(readLitellmInput(V116).image, V116_IMAGE);
  for (const tag of ['v1.117.0-rc.1', 'v1.116.0-dev.1', 'nightly', 'main-stable', 'latest', 'v1.116', '']) {
    assert.throws(() => readLitellmInput({ ...V116, CWM_LITELLM_VERSION: tag }), { code: 'LITELLM_INPUT_INVALID' }, tag);
  }
  for (const bad of ['3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31', 'sha256:abc', `sha256:${'A'.repeat(64)}`, '']) {
    assert.throws(() => readLitellmInput({ ...V116, CWM_LITELLM_INDEX_DIGEST: bad }), { code: 'LITELLM_INPUT_INVALID' }, bad);
    assert.throws(() => readLitellmInput({ ...V116, CWM_LITELLM_AMD64_DIGEST: bad }), { code: 'LITELLM_INPUT_INVALID' }, bad);
  }
  assert.throws(() => readLitellmInput({ ...V116, CWM_LITELLM_AMD64_DIGEST: V116.CWM_LITELLM_INDEX_DIGEST }), { code: 'LITELLM_INPUT_INVALID' });
  assert.throws(() => readLitellmInput({}), { code: 'LITELLM_INPUT_INVALID' });
});

test('refresh runs and collects end to end offline; node-start carries the LiteLLM input; collect checks it', async () => {
  const s = setup();
  const run = await runAdapter(['run', '--scenario', KEY, '--json'], { env: s.env, deps: { ...s.deps } });
  assert.equal(run.code, 0, JSON.stringify(run.payload));
  assert.equal(run.payload.adapterVersion, '1.19.0');
  assert.equal(run.payload.litellmInput.image, V116_IMAGE);
  const subs = s.mock.calls.map((c) => c.sub);
  assert.deepEqual(subs.slice(0, 5), ['node-status', 'driver-status', 'driver-info', 'driver-stub-start', 'node-start']);
  const start = s.mock.calls.find((c) => c.sub === 'node-start');
  assert.match(start.command, /node-start' '[^']+' '10\.44\.0\.3' '300' '600' '60' 'v1\.116\.0' 'sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31' 'sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3'/);
  assert.ok(subs.indexOf('driver-load-start') < subs.indexOf('node-load-started'));

  const again = await runAdapter(['run', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
  assert.equal(again.payload.error.code, 'FOOTPRINT_ALREADY_RUN');

  const col = await runAdapter(['collect', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
  assert.equal(col.code, 0, JSON.stringify(col.payload));
  const doc = col.payload.run;
  assert.equal(doc.schemaVersion, 'run-k8s-footprint-litellm-refresh/1');
  assert.equal(doc.campaign, KEY);
  assert.equal(doc.measurementSha, SHA);
  assert.deepEqual(Object.keys(doc.stageCollects).sort(), [...REFRESH_STAGES].sort());
  assert.equal(doc.components.k3s.memoryMiB, 900);
  assert.equal(doc.components['argo-cd'].memoryMiB, 800);
  assert.equal(doc.litellm.idle.memoryRssMiB, 400);
  assert.equal(doc.litellm.loaded.memoryRssMiB, 520);
  assert.equal(doc.litellmInput.image, V116_IMAGE);
  assert.ok(Object.values(doc.litellmInputChecks).every(Boolean), JSON.stringify(doc.litellmInputChecks));
  assert.equal(doc.validity.valid, true, JSON.stringify(doc.validity));
  assert.equal(doc.scoring, null);
  assert.ok(doc.rawFiles.sha256['litellm.rendered.yaml']);
});

test('refresh refuses an invalid or missing LiteLLM input before any remote call', async () => {
  for (const env of [{ CWM_LITELLM_VERSION: 'v1.117.0-rc.1' }, { CWM_LITELLM_INDEX_DIGEST: 'sha256:xyz' }, { CWM_LITELLM_AMD64_DIGEST: '' }]) {
    const s = setup({ env });
    const run = await runAdapter(['run', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
    assert.equal(run.payload.ok, false);
    assert.equal(run.payload.error.code, 'LITELLM_INPUT_INVALID', JSON.stringify(run.payload));
    assert.equal(s.mock.calls.length, 0);
  }
  const s = setup();
  const env = { ...s.env };
  delete env.CWM_LITELLM_VERSION;
  const run = await runAdapter(['run', '--scenario', KEY, '--json'], { env, deps: s.deps });
  assert.equal(run.payload.error.code, 'LITELLM_INPUT_INVALID');
});

test('refresh reports LITELLM_INPUT_REFUSED when the node controller refuses the input', async () => {
  const s = setup({ mock: { startStatus: { state: 'failed', error: 'litellm refresh input refused: x' } } });
  const run = await runAdapter(['run', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
  assert.equal(run.payload.ok, false);
  assert.equal(run.payload.error.code, 'LITELLM_INPUT_REFUSED');
});

test('collect is invalid when the node recorded a different LiteLLM image or the input changed after the run', async () => {
  const other = { ...V116, CWM_LITELLM_VERSION: 'v1.115.1',
    CWM_LITELLM_INDEX_DIGEST: 'sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110',
    CWM_LITELLM_AMD64_DIGEST: 'sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9' };
  const s = setup({ mock: { rawLitellm: other } });
  await runAdapter(['run', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
  const col = await runAdapter(['collect', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
  assert.equal(col.payload.run.validity.valid, false);
  assert.ok(col.payload.run.validity.problems.includes('litellmImageMatchesInput'), JSON.stringify(col.payload.run.validity));

  const t = setup();
  await runAdapter(['run', '--scenario', KEY, '--json'], { env: t.env, deps: t.deps });
  const changed = await runAdapter(['collect', '--scenario', KEY, '--json'], { env: { ...t.env, ...other }, deps: t.deps });
  assert.equal(changed.payload.run.validity.valid, false);
  assert.ok(changed.payload.run.validity.problems.includes('litellmInputSameAsRun'));
});

test('refresh refuses wave 1 and wave 2 apply ids, a stack not in footprint mode, and e2-medium', async () => {
  for (const testId of ['k8s-footprint-wave1-r1-std2-20261230', 'k8s-footprint-wave2-r1-std2-20261230']) {
    const s = setup({ testId, outputs: { testId } });
    const run = await runAdapter(['run', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
    assert.equal(run.payload.error.code, 'TEST_ID_MISMATCH', testId);
  }
  const notMode = setup({ outputs: { footprintMode: false } });
  assert.equal((await runAdapter(['run', '--scenario', KEY, '--json'], { env: notMode.env, deps: notMode.deps })).payload.error.code, 'FOOTPRINT_MODE_REQUIRED');
  const med = setup({ outputs: { machineType: 'e2-medium' } });
  assert.equal((await runAdapter(['run', '--scenario', KEY, '--json'], { env: med.env, deps: med.deps })).payload.error.code, 'MACHINE_TYPE_MISMATCH');
});

test('wave 1 key still refuses refresh apply ids', async () => {
  assert.equal(parseFootprintTestId(ID), null);
});

test('wait-ready in footprint mode with the refresh scenario uses the bare-OS and driver bootstrap gate', async () => {
  const s = setup();
  const ready = await runAdapter(['wait-ready', '--json'], { env: { CWM_HARNESS: 'gcp-k3s', CWM_FOOTPRINT_MODE: 'true', CWM_SCENARIO: KEY }, deps: s.deps });
  assert.equal(ready.payload.ok, true, JSON.stringify(ready.payload));
  assert.equal(ready.payload.ready.bareOs, true);
  assert.equal(ready.payload.ready.driverBootstrap, true);
  const cap = await runAdapter(['wait-ready', '--json'], { env: {}, deps: {} });
  assert.ok(cap.payload.supportedScenarios.includes(KEY));
});

test('dry-run validate: the adapter accepts k8s-footprint-litellm-refresh', async () => {
  const s = setup();
  const known = await runAdapter(['collect', '--scenario', KEY, '--json'], { env: s.env, deps: s.deps });
  assert.notEqual(known.payload.error && known.payload.error.code, 'UNKNOWN_SCENARIO');
  assert.equal(known.payload.error.code, 'FOOTPRINT_COLLECT_RUN_MISSING');
});
