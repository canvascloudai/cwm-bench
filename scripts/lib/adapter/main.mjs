import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADAPTER_VERSION } from './version.mjs';
import { parseArgs, usageText } from './cli.mjs';
import { redact, redactError } from './redact.mjs';
import { getScenario } from './scenarios.mjs';
import { capabilityPayload, waitReady } from './ready.mjs';
import { waitReadyK3s } from './k3s-burst.mjs';
import { waitReadyFootprint } from './footprint.mjs';
import { FOOTPRINT_WAVE2_CAMPAIGN, waitReadyFootprintWave2 } from './footprint-wave2.mjs';
import { runScenario, teardownScenario } from './run.mjs';
import { collectScenario } from './collect.mjs';
import { createDefaultDeps } from './exec.mjs';
import { defaultStatePath } from './state.mjs';
import { ociOutputs, waitReadyOci, teardownOciScenario } from './oci.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function writeJson(stream, payload) {
  stream.write(`${JSON.stringify(payload)}\n`);
}

function failPayload(err, extras = {}) {
  const redacted = redactError(err);
  const error = {
    code: err && err.code ? err.code : 'ADAPTER_ERROR',
    message: redacted.message,
  };
  if (err && err.replaceable != null) error.replaceable = Boolean(err.replaceable);
  if (err && err.faultClass) error.faultClass = String(err.faultClass);
  if (err && err.preRung != null) error.preRung = Boolean(err.preRung);
  if (err && err.backendHealth) error.backendHealth = err.backendHealth;
  if (err && err.ociEvidence) error.evidence = JSON.parse(redact(JSON.stringify(err.ociEvidence)));
  if (err && err.detail != null) error.detail = JSON.parse(redact(JSON.stringify(err.detail)));
  return {
    ok: false,
    adapterVersion: ADAPTER_VERSION,
    error,
    ...extras,
  };
}

export function createContext(options = {}) {
  const env = options.env || process.env;
  const repoRoot = options.repoRoot || REPO_ROOT;
  return {
    env,
    repoRoot,
    now: options.now || (() => new Date()),
    statePath: options.statePath || env.CWM_ADAPTER_STATE || defaultStatePath(repoRoot),
    deps: {
      ...createDefaultDeps(repoRoot, env),
      ...(options.deps || {}),
    },
  };
}

export async function dispatch(parsed, ctx) {
  if (parsed.help || parsed.command === 'help') {
    return { ok: true, help: true, text: usageText(), adapterVersion: ADAPTER_VERSION };
  }

  if (!parsed.command) {
    const err = new Error('missing command');
    err.code = 'UNKNOWN_COMMAND';
    throw err;
  }

  if (parsed.command === 'wait-ready') {
    if (ctx.env.CWM_CLOUD === 'oci') return waitReadyOci(ctx, await ociOutputs(ctx));
    if (ctx.env.CWM_HARNESS === 'gcp-k3s' && ctx.env.CWM_FOOTPRINT_MODE === 'true') {
      if (ctx.env.CWM_SCENARIO === FOOTPRINT_WAVE2_CAMPAIGN || String(ctx.env.CWM_CAMPAIGN_ID || '').startsWith(`${FOOTPRINT_WAVE2_CAMPAIGN}-`)) {
        return waitReadyFootprintWave2(ctx, { ok: true, ...capabilityPayload(), provisioned: false, ready: {} });
      }
      return waitReadyFootprint(ctx, { ok: true, ...capabilityPayload(), provisioned: false, ready: {} });
    }
    if (ctx.env.CWM_HARNESS === 'gcp-k3s') {
      return waitReadyK3s(ctx, { ok: true, ...capabilityPayload(), provisioned: false, ready: {} });
    }
    return waitReady(ctx);
  }

  if (parsed.command === 'teardown') {
    if (ctx.env.CWM_CLOUD === 'oci') return teardownOciScenario(ctx);
    return teardownScenario(ctx);
  }

  getScenario(parsed.scenario);

  if (parsed.command === 'run') {
    return runScenario(ctx, parsed.scenario);
  }
  if (parsed.command === 'collect') {
    return collectScenario(ctx, parsed.scenario);
  }

  const err = new Error(`unknown command: ${parsed.command}`);
  err.code = 'UNKNOWN_COMMAND';
  throw err;
}

export async function main(argv, options = {}) {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  const jsonPreferred = argv.includes('--json');

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    if (jsonPreferred || (argv && argv.includes('--json'))) {
      writeJson(stdout, failPayload(err));
    } else {
      stderr.write(`${redact(err.message)}\n`);
    }
    return 1;
  }

  const ctx = createContext(options);
  try {
    const result = await dispatch(parsed, ctx);
    if (result && result.help && !parsed.json) {
      stdout.write(`${result.text}\n`);
      return 0;
    }
    const payload = result.help ? { ok: true, adapterVersion: ADAPTER_VERSION, help: result.text } : result;
    writeJson(stdout, payload);
    if (payload && payload.ok === false) {
      return 1;
    }
    return 0;
  } catch (err) {
    const payload = failPayload(err, parsed.scenario ? { scenario: parsed.scenario } : {});
    if (parsed.json || jsonPreferred) {
      writeJson(stdout, payload);
    } else {
      stderr.write(`${payload.error.code}: ${payload.error.message}\n`);
    }
    return 1;
  }
}

export { REPO_ROOT };
