// k3s-burst collect transport: base64 file payloads must survive stdout
// handling, and transient IAP tunnel failures are retried a bounded number of
// times. Offline: tests/fixtures/k3s-fake-gcloud.cjs stands in for
// gcloud compute ssh, and the real process runner, GCP CLI transport and
// redaction are used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { main } from '../../scripts/lib/adapter/main.mjs';
import { createProcessRunner } from '../../scripts/lib/adapter/exec.mjs';
import { createGcpCliRunner } from '../../scripts/lib/adapter/gcp-cli.mjs';
import { runRemoteShell } from '../../scripts/lib/adapter/gcp.mjs';
import { redact } from '../../scripts/lib/adapter/redact.mjs';
import { K3S_IAP_RETRIES, K3S_IAP_RETRY_DELAY_MS, isTransientIapFailure } from '../../scripts/lib/adapter/k3s-burst.mjs';
import { MemoryStream } from '../helpers.mjs';
import { SYNTH_SHA, k3sOutputs, makeK3sRaw } from './k3s-synthetic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIT_ID = 'k3s-burst-fit-v1-r1-med-20270104';
const KEY = 'k3s-burst-fit-10';
// AWS documentation example secret key; not a credential.
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const SECRET_RE = new RegExp(SECRET.replace(/[/+=]/g, '\\$&'));
const wrap = (obj) => '---K3S_JSON---\n' + JSON.stringify(obj) + '\n---END_K3S_JSON---\n';

function fakeGcloudDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'k3s-fake-gcloud-'));
  const raw = makeK3sRaw({ burstN: 10, testId: FIT_ID });
  writeFileSync(path.join(dir, 'raw.json'), JSON.stringify(raw));
  writeFileSync(path.join(dir, 'sha'), SYNTH_SHA);
  writeFileSync(path.join(dir, 'workload.sha'), createHash('sha256').update(readFileSync(path.join(ROOT, 'app-k3s-burst/workload.json'), 'utf8')).digest('hex'));
  const file = path.join(dir, 'gcloud');
  copyFileSync(path.join(ROOT, 'tests/fixtures/k3s-fake-gcloud.cjs'), file);
  chmodSync(file, 0o755);
  return { dir, file, raw };
}

function realGcloud(fake) {
  process.env.FAKE_GCLOUD_DIR = fake.dir;
  return createGcpCliRunner({ runGcloud: createProcessRunner(fake.file), runBq: createProcessRunner(fake.file) });
}

function context() {
  return {
    statePath: path.join(mkdtempSync(path.join(tmpdir(), 'k3s-state-')), 'state.json'),
    rawDir: mkdtempSync(path.join(tmpdir(), 'k3s-raw-')),
  };
}

async function adapter(command, h, runGcloud, { waits } = {}) {
  const stdout = new MemoryStream();
  const args = command === 'wait-ready' ? [command, '--json'] : [command, '--scenario', KEY, '--json'];
  const code = await main(args, {
    stdout, stderr: new MemoryStream(), statePath: h.statePath, repoRoot: ROOT,
    env: {
      CWM_CAMPAIGN_ID: FIT_ID, CWM_RUN_ID: FIT_ID + '-' + KEY, CWM_SCENARIO: KEY,
      CWM_MEASUREMENT_SHA: SYNTH_SHA, CWM_K3S_RAW_DIR: h.rawDir, CWM_HARNESS: 'gcp-k3s',
    },
    deps: {
      runAws: () => { throw new Error('no AWS call expected'); },
      runGcloud,
      runTerraform: async () => ({ code: 0, stdout: k3sOutputs({ testId: FIT_ID }), stderr: '' }),
      wait: async (ms) => { if (waits) waits.push(ms); },
      k6PollMs: 1, k3sReadyPollMs: 1,
    },
  });
  return { code, payload: JSON.parse(stdout.toString()) };
}

const calls = (dir) => (existsSync(path.join(dir, 'calls.log'))
  ? readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const count = (dir, kind) => calls(dir).filter((c) => c.kind === kind).length;
const plan = (fake, p) => writeFileSync(path.join(fake.dir, 'iap-plan.json'), JSON.stringify(p));

test('the synthetic fetch payloads are ones that stdout redaction would corrupt', () => {
  const raw = makeK3sRaw({ burstN: 10, testId: FIT_ID });
  assert.notEqual(redact(wrap({ files: raw.driverFiles })), wrap({ files: raw.driverFiles }), 'fixture must exercise the redaction bug');
  assert.notEqual(redact(wrap({ files: raw.nodeFiles })), wrap({ files: raw.nodeFiles }), 'fixture must exercise the redaction bug');
});

test('the process runner and GCP CLI transport return raw stdout only when asked, and always redact stderr', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'k3s-rawout-'));
  const payload = wrap({ files: { 'x.gz': gzipSync(Buffer.concat([Buffer.from(SECRET + '\n'), randomBytes(20000)])).toString('base64') } });
  assert.notEqual(redact(payload), payload);
  const file = path.join(dir, 'printer');
  writeFileSync(file, '#!/usr/bin/env node\nprocess.stdout.write(' + JSON.stringify(payload) + '); process.stderr.write(' + JSON.stringify('AWS_SECRET_ACCESS_KEY=' + SECRET) + ');\n');
  chmodSync(file, 0o755);
  const run = createProcessRunner(file);
  assert.notEqual((await run([])).stdout, payload, 'default: stdout is redacted');
  const rawResult = await run([], { rawStdout: true });
  assert.equal(rawResult.stdout, payload);
  assert.doesNotMatch(rawResult.stderr, SECRET_RE, 'stderr stays redacted');

  const viaCli = createGcpCliRunner({ runGcloud: run, runBq: run });
  const ssh = ['compute', 'ssh', 'vm', '--command', 'x'];
  assert.notEqual((await viaCli(ssh)).stdout, payload, 'transport forwards the default');
  assert.equal((await viaCli(ssh, { rawStdout: true })).stdout, payload, 'transport forwards rawStdout');
});

test('a failed raw-stdout ssh reports a redacted error', async () => {
  const fake = fakeGcloudDir();
  writeFileSync(path.join(fake.dir, 'fetch-fails'), '');
  await assert.rejects(
    runRemoteShell(realGcloud(fake), {
      name: 'cwm-k3s-driver-x', zone: 'us-central1-c', project: 'cwm-example-proj',
      command: "python3 /tmp/cwm-k3s-remote.py 'driver-fetch' 'd'", rawStdout: true,
    }),
    (err) => err.code === 'GCP_SSH_FAILED' && !err.message.includes(fake.raw.driverFiles['driver-cpu.csv'].slice(0, 40)),
  );
});

test('k3s-burst run and collect through the real process runner: gzip files round-trip byte for byte', async () => {
  const fake = fakeGcloudDir();
  const h = context();
  const gcloud = realGcloud(fake);
  const run = await adapter('run', h, gcloud);
  assert.equal(run.code, 0, JSON.stringify(run.payload.error));
  const collected = await adapter('collect', h, gcloud);
  assert.equal(collected.code, 0, JSON.stringify(collected.payload.error));
  const dir = path.join(h.rawDir, FIT_ID, FIT_ID + '-' + KEY);
  const { driverFiles, nodeFiles } = fake.raw;
  for (const [name, b64] of Object.entries({ ...driverFiles, ...nodeFiles })) {
    const bytes = Buffer.from(b64, 'base64');
    const expected = name.endsWith('.gz') ? bytes : gunzipSync(bytes);
    assert.deepEqual(readFileSync(path.join(dir, name)), expected, name + ' collected byte for byte');
    assert.equal(collected.payload.run.rawFiles.sha256[name], createHash('sha256').update(expected).digest('hex'), name + ' hash');
  }
  assert.equal(count(fake.dir, 'driver-fetch'), 1);
  assert.equal(count(fake.dir, 'node-fetch'), 1);
});

test('redaction still removes real secrets, including a 40-character AWS secret alone on a line', () => {
  assert.equal(redact('before\n' + SECRET + '\nafter'), 'before\n[REDACTED_SECRET]\nafter');
  assert.equal(redact(SECRET), '[REDACTED_SECRET]');
  assert.doesNotMatch(redact('AWS_SECRET_ACCESS_KEY=' + SECRET), SECRET_RE);
  assert.doesNotMatch(redact('aws_secret_access_key = ' + SECRET), SECRET_RE);
});

test('isTransientIapFailure matches only GCP_SSH_FAILED with IAP 4003 or 4047', () => {
  const e = (code, message) => Object.assign(new Error(message), { code });
  assert.equal(isTransientIapFailure(e('GCP_SSH_FAILED', "Error while connecting [4003: 'failed to connect to backend'].")), true);
  assert.equal(isTransientIapFailure(e('GCP_SSH_FAILED', "Error while connecting [4047: 'Failed to lookup instance'].")), true);
  assert.equal(isTransientIapFailure(e('GCP_SSH_FAILED', 'Permission denied (publickey).')), false);
  assert.equal(isTransientIapFailure(e('GCP_SSH_FAILED', 'Error while connecting [4033: other].')), false);
  assert.equal(isTransientIapFailure(e('OTHER', '[4003: x]')), false);
  assert.equal(K3S_IAP_RETRIES, 5);
  assert.equal(K3S_IAP_RETRY_DELAY_MS, 60000);
});

test('wait-ready retries transient IAP 4047 and 4003 failures, 60 s apart, without real sleeping', async () => {
  const fake = fakeGcloudDir();
  plan(fake, { 'node-ready:node': [4047, 4003] });
  const waits = [];
  const ready = await adapter('wait-ready', context(), realGcloud(fake), { waits });
  assert.equal(ready.code, 0, JSON.stringify(ready.payload.error));
  assert.equal(ready.payload.ready.k3sReady, true);
  assert.equal(count(fake.dir, 'node-ready'), 3);
  assert.deepEqual(waits.filter((ms) => ms === 60000), [60000, 60000]);
});

test('collect retries a transient IAP failure on the fetch path', async () => {
  const fake = fakeGcloudDir();
  const h = context();
  const gcloud = realGcloud(fake);
  assert.equal((await adapter('run', h, gcloud)).code, 0);
  plan(fake, { 'driver-fetch:driver': [4003], 'node-fetch:node': [4047] });
  const waits = [];
  const collected = await adapter('collect', h, gcloud, { waits });
  assert.equal(collected.code, 0, JSON.stringify(collected.payload.error));
  assert.deepEqual(waits.filter((ms) => ms === 60000), [60000, 60000]);
});

test('transient IAP failures stop after 5 retries and surface GCP_SSH_FAILED', async () => {
  const fake = fakeGcloudDir();
  plan(fake, { 'node-ready:node': [4047, 4047, 4047, 4047, 4047, 4047, 4047] });
  const waits = [];
  const ready = await adapter('wait-ready', context(), realGcloud(fake), { waits });
  assert.equal(ready.code, 1);
  assert.equal(ready.payload.error.code, 'GCP_SSH_FAILED');
  assert.equal(count(fake.dir, 'node-ready'), 6, '1 attempt + 5 retries');
  assert.equal(waits.filter((ms) => ms === 60000).length, 5);
});

test('non-transient SSH failures are not retried', async () => {
  const fake = fakeGcloudDir();
  plan(fake, { 'node-ready:node': ['Permission denied (publickey).'] });
  const waits = [];
  const ready = await adapter('wait-ready', context(), realGcloud(fake), { waits });
  assert.equal(ready.code, 1);
  assert.equal(ready.payload.error.code, 'GCP_SSH_FAILED');
  assert.equal(count(fake.dir, 'node-ready'), 1);
  assert.equal(waits.filter((ms) => ms === 60000).length, 0);
});
