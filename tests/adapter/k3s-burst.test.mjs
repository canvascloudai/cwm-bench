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
  K3S_BURST_RECOVERY_S,
  K3S_BURST_REGION,
  K3S_BURST_SCORED_S,
  K3S_BURST_SPEND_CAP_USD,
  K3S_BURST_ZONE_ORDER,
  assertK3sBurstTestId,
  parseK3sBurstTestId,
} from '../../scripts/lib/adapter/k3s-catalog.mjs';
import { MemoryStream } from '../helpers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIT = ['k3s-burst-fit-10', 'k3s-burst-fit-20', 'k3s-burst-fit-40'];
const HOLDOUT = ['k3s-burst-holdout-30', 'k3s-burst-holdout-50'];
const KEYS = [...FIT, ...HOLDOUT];
const readRepo = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('adapter is 1.10.0 and registers the five k3s-burst keys', () => {
  assert.equal(ADAPTER_VERSION, '1.10.0');
  const listed = listScenarioKeys();
  for (const key of KEYS) assert.ok(listed.includes(key), `${key} listed`);
  assert.equal(listed.filter((key) => key.startsWith('k3s-burst-')).length, 5);
});

test('k3s-burst keys carry the preregistered ladder, region, arms and timings', () => {
  for (const key of KEYS) {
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

for (const command of ['run', 'collect']) {
  test(`${command} refuses every k3s-burst key with K3S_HARNESS_NOT_PINNED before any cloud call`, async () => {
    for (const key of KEYS) {
      const stdout = new MemoryStream();
      const calls = [];
      const forbidden = () => {
        calls.push('cloud');
        throw new Error('no cloud call expected');
      };
      const code = await main([command, '--scenario', key, '--json'], {
        stdout,
        stderr: new MemoryStream(),
        env: { CWM_TEST_ID: 'k3s-burst-fit-v1-r1-med-20261220' },
        statePath: '/nonexistent/k3s-burst-state.json',
        deps: { runAws: forbidden, runGcloud: forbidden, runTerraform: forbidden, fs: {} },
      });
      assert.equal(code, 1);
      const payload = JSON.parse(stdout.toString());
      assert.equal(payload.ok, false);
      assert.equal(payload.error.code, 'K3S_HARNESS_NOT_PINNED');
      assert.deepEqual(calls, []);
    }
  });
}

test('wait-ready capability check lists the k3s-burst keys at 1.10.0 before provisioning', async () => {
  const stdout = new MemoryStream();
  const code = await main(['wait-ready', '--json'], {
    stdout,
    stderr: new MemoryStream(),
    env: {},
    deps: { runTerraform: async () => ({ code: 1, stdout: '', stderr: 'No outputs found' }) },
  });
  const payload = JSON.parse(stdout.toString());
  assert.equal(code, 0);
  assert.equal(payload.adapterVersion, '1.10.0');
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
  const frozen = { ...workload, status: 'frozen', job: fill(workload.job), pod: { ...fill(workload.pod), cpuLimitMilli: 0 }, probe: { intervalS: 15, timeoutS: 5 } };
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
