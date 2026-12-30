import { ADAPTER_VERSION, PRIMARY_REGION } from './version.mjs';
import { runK3sScenario } from './k3s-burst.mjs';
import { isFootprintScenario, runFootprintScenario } from './footprint.mjs';
import { isFootprintWave2Scenario, runFootprintWave2Scenario } from './footprint-wave2.mjs';
import { isFootprintRefreshScenario, runFootprintRefreshScenario } from './footprint-refresh.mjs';
import {
  assertExpectedAppCount,
  assertExpectedPool,
  assertExpectedProfile,
  assertLaterDay,
  assertNotAliased,
  assertSecondRegion,
  assertTypicalRegion,
  getScenario,
  isFitScenario,
  utcDateString,
} from './scenarios.mjs';
import { fitDateFrom, loadState, updateAdapterState } from './state.mjs';
import { readTerraformOutputs } from './terraform.mjs';
import { runRemoteShell } from './aws.mjs';
import {
  assertCampaignIdentity,
  assertLadderPosition,
  ladderHistory,
  resolveLadder,
} from './ladder.mjs';
import { runGcpScenario } from './gcp.mjs';
import { runOciScenario } from './oci.mjs';

const DEFAULT_APP_META_READINESS_TIMEOUT_MS = 20 * 60 * 1000;
const DEFAULT_APP_META_READINESS_POLL_MS = 5 * 1000;
// Status is read through SSM on the same generator running k6. Polling every
// few seconds can overwhelm the SSM agent during long, saturated runs and
// leave later readiness probes unable to execute. The run is detached, so a
// coarser poll is safe and materially reduces command volume.
const DEFAULT_K6_STATUS_POLL_MS = 30 * 1000;
// AWS-RunShellScript can lose a long-running invocation under generator load
// even when the detached k6 process continues. Reattach in bounded slices so
// a transient SSM control loss does not discard an otherwise complete run.
const DEFAULT_K6_STATUS_SLICE_MS = 10 * 60 * 1000;
const MAX_K6_STATUS_ATTEMPTS = 8;
const DEFAULT_K6_STATUS_TIMEOUT_MS = 60 * 60 * 1000;

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function parseMeta(text) {
  const match = String(text || '').match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function buildK6Command(spec, options) {
  const resultsDir = `/opt/cwm-bench/results/raw/${options.campaignId}/${options.runId}`;
  const identity = JSON.stringify({
    campaignId: options.campaignId,
    runId: options.runId,
    scenario: spec.key,
  });
  const runnerScript = [
    'set +e',
    `k6 run --out json="$RESULTS_DIR/k6.json" load/${spec.workload.script}`,
    'K6_EXIT=$?',
    // p95 keys gzip the request-level JSON next to summary.json. No k6 threshold is added.
    ...(spec.requestLevelRaw
      ? ['if [ -f "$RESULTS_DIR/k6.json" ]; then gzip -nf "$RESULTS_DIR/k6.json"; fi']
      : []),
    'printf "%s\\n" "$K6_EXIT" > "$RESULTS_DIR/exit.code"',
    'date -u +%Y-%m-%dT%H:%M:%SZ > "$RESULTS_DIR/completed_at"',
    'exit "$K6_EXIT"',
  ].join('\n');
  const lines = [
    'set -euo pipefail',
    '# cwm-bench adapter remote launch. Do not print secrets.',
    '# ADAPTER_K6_START',
    'if [ -f /opt/cwm-bench/TARGET.env ]; then . /opt/cwm-bench/TARGET.env; fi',
    'cd /opt/cwm-bench',
    `export CAMPAIGN_ID=${shellQuote(options.campaignId)}`,
    `export RUN_ID=${shellQuote(options.runId)}`,
    `export SPLIT=${shellQuote(spec.split)}`,
    `export WARMUP=${shellQuote(options.warmup)}`,
    `export DURATION=${shellQuote(options.duration)}`,
    `export RESULTS_DIR=${shellQuote(resultsDir)}`,
    `export ${spec.workload.envName}=${shellQuote(spec.workload.envValue)}`,
    ...Object.entries(options.extraEnv || {}).map(([name, value]) => `export ${name}=${shellQuote(value)}`),
    'mkdir -p "$RESULTS_DIR"',
    'rm -f "$RESULTS_DIR/exit.code" "$RESULTS_DIR/completed_at" "$RESULTS_DIR/pid" "$RESULTS_DIR/started_at" "$RESULTS_DIR/runner.log" "$RESULTS_DIR/stopped.json"',
    `printf '%s\\n' ${shellQuote(identity)} > "$RESULTS_DIR/identity.json"`,
    'date -u +%Y-%m-%dT%H:%M:%SZ > "$RESULTS_DIR/started_at"',
    `nohup setsid sh -c ${shellQuote(runnerScript)} > "$RESULTS_DIR/runner.log" 2>&1 < /dev/null &`,
    'K6_PID=$!',
    'printf "%s\\n" "$K6_PID" > "$RESULTS_DIR/pid"',
    'printf "ADAPTER_K6_STARTED pid=%s\\n" "$K6_PID"',
    'printf "results_dir=%s\\n" "$RESULTS_DIR"',
  ];
  return lines.join('\n');
}

function buildK6StatusCommand(options) {
  const resultsDir = `/opt/cwm-bench/results/raw/${options.campaignId}/${options.runId}`;
  return [
    'set -u',
    '# ADAPTER_K6_STATUS',
    `DIR=${shellQuote(resultsDir)}`,
    'if [ -f "$DIR/stopped.json" ] && [ -f "$DIR/exit.code" ]; then',
    '  printf "ADAPTER_K6_STOPPED %s\\n" "$(tr -d "\\n" < "$DIR/stopped.json")"',
    'fi',
    'if [ -f "$DIR/exit.code" ]; then',
    '  CODE="$(tr -d "[:space:]" < "$DIR/exit.code")"',
    '  printf "ADAPTER_K6_COMPLETE exit=%s\\n" "$CODE"',
    '  if [ -f "$DIR/completed_at" ]; then printf "completed_at=%s\\n" "$(cat "$DIR/completed_at")"; fi',
    '  tail -n 80 "$DIR/runner.log" 2>/dev/null || true',
    '  exit 0',
    'fi',
    'if [ -f "$DIR/pid" ]; then',
    '  PID="$(tr -d "[:space:]" < "$DIR/pid")"',
    '  if kill -0 "$PID" 2>/dev/null; then',
    '    printf "ADAPTER_K6_RUNNING pid=%s\\n" "$PID"',
    '  else',
    '    printf "ADAPTER_K6_LOST pid=%s (no exit marker)\\n" "$PID"',
    '    tail -n 80 "$DIR/runner.log" 2>/dev/null || true',
    '  fi',
    'else',
    '  printf "%s\\n" "ADAPTER_K6_PENDING"',
    'fi',
  ].join('\n');
}

function buildK6WaitCommand(options, timeoutMs) {
  const resultsDir = `/opt/cwm-bench/results/raw/${options.campaignId}/${options.runId}`;
  const timeoutSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
  return [
    'set -u',
    '# ADAPTER_K6_STATUS_WAIT',
    `DIR=${shellQuote(resultsDir)}`,
    `DEADLINE=$(($(date +%s) + ${timeoutSeconds}))`,
    'while :; do',
    '  if [ -f "$DIR/stopped.json" ] && [ -f "$DIR/exit.code" ]; then',
    '    printf "ADAPTER_K6_STOPPED %s\\n" "$(tr -d "\\n" < "$DIR/stopped.json")"',
    '  fi',
    '  if [ -f "$DIR/exit.code" ]; then',
    '    CODE="$(tr -d "[:space:]" < "$DIR/exit.code")"',
    '    printf "ADAPTER_K6_COMPLETE exit=%s\\n" "$CODE"',
    '    if [ -f "$DIR/completed_at" ]; then printf "completed_at=%s\\n" "$(cat "$DIR/completed_at")"; fi',
    '    tail -n 80 "$DIR/runner.log" 2>/dev/null || true',
    '    exit 0',
    '  fi',
    '  if [ -f "$DIR/pid" ]; then',
    '    PID="$(tr -d "[:space:]" < "$DIR/pid")"',
    '    if ! kill -0 "$PID" 2>/dev/null; then',
    '      printf "ADAPTER_K6_LOST pid=%s (no exit marker)\\n" "$PID"',
    '      tail -n 80 "$DIR/runner.log" 2>/dev/null || true',
    '      exit 0',
    '    fi',
    '  else',
    '    printf "%s\\n" "ADAPTER_K6_PENDING"',
    '  fi',
    '  if [ "$(date +%s)" -ge "$DEADLINE" ]; then',
    '    printf "%s\\n" "ADAPTER_K6_TIMEOUT"',
    '    tail -n 80 "$DIR/runner.log" 2>/dev/null || true',
    '    exit 0',
    '  fi',
    '  sleep 30',
    'done',
  ].join('\n');
}

function teardownCommand(options = {}) {
  if (!options.campaignId || !options.runId) {
    return [
      'set -euo pipefail',
      'printf "%s\\n" "ADAPTER_TEARDOWN_OK (no run directory supplied)"',
    ].join('\n');
  }
  const resultsDir = `/opt/cwm-bench/results/raw/${options.campaignId}/${options.runId}`;
  if (options.stopReason) {
    // typical-dbsat-v1 breach stop: mark the step, SIGINT only the k6 child so
    // k6 writes summary.json and the runner still gzips k6.json and writes
    // exit.code. Falls back to the hard kill below after 120 s.
    const marker = JSON.stringify({ reason: String(options.stopReason), at: options.stoppedAt || null });
    return [
      'set -u',
      `DIR=${shellQuote(resultsDir)}`,
      'if [ -f "$DIR/exit.code" ]; then printf "%s\\n" "ADAPTER_STOP_NOOP (k6 already completed)"; exit 0; fi',
      `printf '%s\\n' ${shellQuote(marker)} > "$DIR/stopped.json"`,
      'if [ -f "$DIR/pid" ]; then',
      '  PID="$(tr -d "[:space:]" < "$DIR/pid")"',
      '  pkill -INT -P "$PID" -x k6 >/dev/null 2>&1 || true',
      '  for _ in $(seq 1 120); do [ -f "$DIR/exit.code" ] && break; sleep 1; done',
      '  if [ ! -f "$DIR/exit.code" ]; then',
      '    kill -KILL -- "-$PID" >/dev/null 2>&1 || true',
      '    printf "ADAPTER_STOP_KILLED pid=%s\\n" "$PID"',
      '  else',
      '    printf "ADAPTER_STOP_GRACEFUL pid=%s\\n" "$PID"',
      '  fi',
      'else',
      '  printf "%s\\n" "ADAPTER_STOP_NOOP (k6 was not started)"',
      'fi',
    ].join('\n');
  }
  return [
    'set -u',
    `DIR=${shellQuote(resultsDir)}`,
    'if [ -f "$DIR/exit.code" ]; then',
    '  printf "%s\\n" "ADAPTER_TEARDOWN_OK (k6 already completed)"',
    '  exit 0',
    'fi',
    'if [ -f "$DIR/pid" ]; then',
    '  PID="$(tr -d "[:space:]" < "$DIR/pid")"',
    '  kill -TERM -- "-$PID" >/dev/null 2>&1 || true',
    '  kill -TERM "$PID" >/dev/null 2>&1 || true',
    '  for _ in 1 2 3 4 5; do',
    '    if ! kill -0 "$PID" >/dev/null 2>&1; then break; fi',
    '    sleep 1',
    '  done',
    '  kill -KILL -- "-$PID" >/dev/null 2>&1 || true',
    '  kill -KILL "$PID" >/dev/null 2>&1 || true',
    '  printf "ADAPTER_TEARDOWN_KILLED pid=%s\\n" "$PID"',
    'else',
    '  printf "%s\\n" "ADAPTER_TEARDOWN_OK (k6 was not started)"',
    'fi',
  ].join('\n');
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function appMetaReadinessConfig(ctx) {
  return {
    timeoutMs: positiveNumber(
      ctx.deps.appMetaReadinessTimeoutMs ?? ctx.env.CWM_READINESS_TIMEOUT_MS,
      DEFAULT_APP_META_READINESS_TIMEOUT_MS,
    ),
    pollMs: positiveNumber(
      ctx.deps.appMetaReadinessPollMs ?? ctx.env.CWM_READINESS_POLL_MS,
      DEFAULT_APP_META_READINESS_POLL_MS,
    ),
  };
}

function isAppMetaRetryable(error) {
  const code = error && error.code;
  const text = String((error && error.message) || '').toLowerCase();
  if (code === 'APP_META_NOT_READY') return true;
  if (code === 'SSM_EXECUTION_FAILED') {
    return /curl|failed to connect|connection refused|connection reset|couldn't connect|empty reply/.test(text);
  }
  if (code === 'AWS_CLI_FAILED' || code === 'SSM_SEND_FAILED') {
    return /invocationdoesnotexist|invalidinstanceid|not yet registered|throttl/.test(text);
  }
  return false;
}

async function readAppMeta(runAws, instanceId, region, ctx) {
  const config = appMetaReadinessConfig(ctx);
  const clock = ctx.deps.nowMs || Date.now;
  const wait = ctx.deps.wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const started = clock();
  const deadline = started + config.timeoutMs;
  let attempts = 0;
  let lastError;

  for (;;) {
    attempts += 1;
    try {
      const invocation = await runRemoteShell(runAws, {
        instanceId,
        region,
        commands: ['curl -fsS --max-time 5 http://127.0.0.1:8080/api/meta'],
        timeoutSeconds: 60,
        waitTimeoutMs: ctx.deps.ssmWaitMs || 60_000,
        pollMs: ctx.deps.ssmPollMs || 1000,
        comment: 'cwm-bench read app meta',
        now: ctx.deps.nowMs,
        wait: ctx.deps.wait,
        throwOnFailure: true,
      });
      const meta = parseMeta(invocation.stdout);
      if (!meta) {
        const error = new Error('app metadata response was not valid JSON');
        error.code = 'APP_META_NOT_READY';
        throw error;
      }
      return meta;
    } catch (error) {
      lastError = error;
      const remainingMs = deadline - clock();
      if (!isAppMetaRetryable(error) || remainingMs <= 0) {
        if (!isAppMetaRetryable(error)) throw error;
        const timeout = new Error(
          `app metadata did not become ready within ${config.timeoutMs}ms after ` +
          `${attempts} attempt(s): ${lastError?.message || String(lastError)}`,
        );
        timeout.code = 'READINESS_TIMEOUT';
        timeout.phase = 'app-meta';
        timeout.attempts = attempts;
        timeout.lastFailure = String(lastError?.message || lastError);
        throw timeout;
      }
      await wait(Math.min(config.pollMs, remainingMs));
    }
  }
}

function parseStopMarker(text) {
  const match = String(text || '').match(/ADAPTER_K6_STOPPED (\{.*\})/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return { reason: 'unparsed' };
  }
}

function parseK6Status(text) {
  const value = String(text || '');
  const stopped = parseStopMarker(value);
  if (stopped) return { state: 'stopped', stop: stopped };
  const complete = value.match(/ADAPTER_K6_COMPLETE exit=(-?\d+)/);
  if (complete) {
    return { state: 'complete', exitCode: Number(complete[1]) };
  }
  if (value.includes('ADAPTER_K6_LOST')) return { state: 'lost' };
  if (value.includes('ADAPTER_K6_TIMEOUT')) return { state: 'timeout' };
  if (value.includes('ADAPTER_K6_RUNNING')) return { state: 'running' };
  if (value.includes('ADAPTER_K6_PENDING')) return { state: 'pending' };
  return { state: 'unknown' };
}

function k6StatusConfig(ctx) {
  return {
    timeoutMs: positiveNumber(
      ctx.deps.k6RunTimeoutMs ?? ctx.env.CWM_K6_RUN_TIMEOUT_MS ?? ctx.env.CWM_SSM_WAIT_MS,
      DEFAULT_K6_STATUS_TIMEOUT_MS,
    ),
    pollMs: positiveNumber(
      ctx.deps.k6StatusPollMs ?? ctx.env.CWM_K6_STATUS_POLL_MS,
      DEFAULT_K6_STATUS_POLL_MS,
    ),
  };
}

async function waitForK6(ctx, runAws, options) {
  const config = k6StatusConfig(ctx);
  const clock = ctx.deps.nowMs || Date.now;
  const wait = ctx.deps.wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = clock() + config.timeoutMs;
  let attempts = 0;
  let lastFailure = null;

  while (clock() < deadline && attempts < MAX_K6_STATUS_ATTEMPTS) {
    attempts += 1;
    const remainingMs = Math.max(1, deadline - clock());
    const sliceMs = Math.min(DEFAULT_K6_STATUS_SLICE_MS, remainingMs);
    let invocation;
    try {
      invocation = await runRemoteShell(runAws, {
        instanceId: options.instanceId,
        region: options.region,
        commands: [buildK6WaitCommand(options, sliceMs)],
        timeoutSeconds: Math.ceil(sliceMs / 1000) + 60,
        waitTimeoutMs: sliceMs + 60_000,
        pollMs: ctx.deps.ssmPollMs || 2000,
        comment: `cwm-bench wait ${options.scenario} attempt=${attempts}`,
        now: ctx.deps.nowMs,
        wait: ctx.deps.wait,
      });
    } catch (error) {
      lastFailure = error;
      invocation = null;
    }

    // A failed/timed-out SSM invocation may still have emitted the terminal
    // marker before control was lost. Trust the run-scoped marker first.
    const status = parseK6Status(invocation?.stdout);
    if (status.state === 'stopped') {
      // Controller-requested stop (breach). A valid overload observation, not
      // a failed run; the step is partial.
      return {
        ...invocation,
        ok: true,
        status: 'Stopped',
        responseCode: null,
        partial: status.stop,
        pollAttempts: attempts,
      };
    }
    if (status.state === 'complete') {
      const ok = status.exitCode === 0;
      return {
        ...invocation,
        ok,
        status: ok ? 'Success' : 'Failed',
        responseCode: status.exitCode,
        pollAttempts: attempts,
      };
    }
    if (status.state === 'lost') {
      return {
        ...invocation,
        ok: false,
        status: 'Failed',
        responseCode: 1,
        stderr: `${invocation?.stderr || ''}\nk6 exited without writing an exit marker`,
        pollAttempts: attempts,
      };
    }

    if (invocation && invocation.status === 'Success' && status.state === 'unknown') {
      const error = new Error('k6 wait command returned no terminal marker');
      error.code = 'K6_STATUS_UNKNOWN';
      throw error;
    }
    if (invocation?.status && invocation.status !== 'Success') {
      lastFailure = new Error(
        `SSM k6 wait command ${invocation.status}: ${invocation.stderr || invocation.status}`,
      );
      lastFailure.code = 'K6_WAIT_SSM_FAILED';
      lastFailure.ssmStatus = invocation.status;
    }

    const remainingAfterAttempt = deadline - clock();
    if (remainingAfterAttempt <= 0) break;
    // Give the SSM agent a short recovery window before reattaching. The
    // supervisor itself will return ADAPTER_K6_TIMEOUT at the slice boundary.
    await wait(Math.min(Math.max(config.pollMs, 30 * 1000), remainingAfterAttempt));
  }

  const error = new Error(
    lastFailure?.message || 'k6 supervisor did not reach a terminal state',
  );
  error.code = 'K6_STATUS_TIMEOUT';
  error.attempts = attempts;
  error.cause = lastFailure;
  throw error;
}

export async function runScenario(ctx, scenarioKey) {
  const spec = getScenario(scenarioKey);
  if (isFootprintScenario(spec)) return runFootprintScenario(ctx, spec);
  if (isFootprintWave2Scenario(spec)) return runFootprintWave2Scenario(ctx, spec);
  if (isFootprintRefreshScenario(spec)) return runFootprintRefreshScenario(ctx, spec);
  if (spec.harness === 'gcp-k3s') return runK3sScenario(ctx, spec);
  if (spec.cloud === 'gcp') return runGcpScenario(ctx, spec);
  if (spec.cloud === 'oci') return runOciScenario(ctx, spec);
  assertNotAliased(spec);

  const now = ctx.now();
  const today = utcDateString(now);
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  const fitDate = fitDateFrom(state, ctx.env);

  assertLaterDay(spec, now, fitDate);

  const outputs = await readTerraformOutputs(ctx.deps);
  const region = outputs.region || ctx.env.AWS_REGION || PRIMARY_REGION;
  assertSecondRegion(spec, region);
  assertTypicalRegion(spec, region);
  assertExpectedAppCount(spec, outputs);
  const campaignId = assertCampaignIdentity(spec, ctx.env, outputs);
  const ladderPlan = resolveLadder(spec, ctx.env);
  const ladderMeta = assertLadderPosition(spec, ladderPlan, ladderHistory(state, campaignId));

  const runAws = ctx.deps.runAws;
  if (typeof runAws !== 'function') {
    const err = new Error('AWS runner is not configured; cannot execute via SSM');
    err.code = 'AWS_UNAVAILABLE';
    throw err;
  }

  if (outputs.appInstanceIds[0]) {
    const meta = await readAppMeta(runAws, outputs.appInstanceIds[0], region, ctx);
    assertExpectedProfile(spec, meta);
    assertExpectedPool(spec, meta && meta.poolSize);
  }

  const runId = ctx.env.CWM_RUN_ID || `${spec.key}-${now.toISOString().replace(/[:.]/g, '')}`;
  const warmup = ctx.env.CWM_WARMUP || '5m';
  const duration = ctx.env.CWM_DURATION || '15m';

  const generators = generatorPlan(spec, outputs);
  const vuEnv = spec.multiGenerator
    ? { VU_PRE_S: ctx.env.CWM_VU_PRE_S || '0.5', VU_MAX_S: ctx.env.CWM_VU_MAX_S || '2.5' }
    : {};

  let execution;
  const executions = [];
  try {
    const starts = [];
    for (const generator of generators) {
      starts.push(await runRemoteShell(runAws, {
        instanceId: generator.instanceId,
        region,
        commands: [buildK6Command(spec, {
          campaignId, runId, warmup, duration, extraEnv: { ...vuEnv, ...generator.env },
        })],
        timeoutSeconds: Number(ctx.env.CWM_SSM_TIMEOUT || 3600),
        waitTimeoutMs: ctx.deps.ssmWaitMs || Number(ctx.env.CWM_SSM_WAIT_MS || 3600_000),
        pollMs: ctx.deps.ssmPollMs || 2000,
        comment: `cwm-bench run ${spec.key}`,
        now: ctx.deps.nowMs,
        wait: ctx.deps.wait,
        throwOnFailure: true,
      }));
    }
    for (let index = 0; index < generators.length; index += 1) {
      const result = await waitForK6(ctx, runAws, {
        campaignId,
        runId,
        instanceId: generators[index].instanceId,
        region,
        scenario: spec.key,
      });
      result.startCommandId = starts[index].commandId;
      executions.push(result);
    }
    execution = executions.find((item) => !item.ok) || executions.find((item) => item.partial) || executions[0];
  } finally {
    for (const generator of generators) {
      try {
        await runRemoteShell(runAws, {
          instanceId: generator.instanceId,
          region,
          commands: [teardownCommand({ campaignId, runId })],
          timeoutSeconds: 60,
          waitTimeoutMs: ctx.deps.ssmWaitMs || 60_000,
          pollMs: ctx.deps.ssmPollMs || 1000,
          comment: `cwm-bench teardown ${spec.key}`,
          now: ctx.deps.nowMs,
          wait: ctx.deps.wait,
        });
      } catch {
        // Teardown is best-effort; the original error (if any) is more important.
      }
    }
  }
  const partial = spec.partialStep ? (executions.find((item) => item.partial) || {}).partial || null : null;

  if (execution.ok) {
    await updateAdapterState(
      ctx.statePath,
      (next) => {
        if (isFitScenario(spec.key) && !next.fitCampaignDateUtc) {
          next.fitCampaignDateUtc = today;
        }
        next.fitScenarios = Array.isArray(next.fitScenarios) ? next.fitScenarios : [];
        const lastRun = {
          scenario: spec.key,
          runId,
          campaignId,
          at: now.toISOString(),
        };
        next.lastRun = lastRun;
        next.lastRuns = next.lastRuns && typeof next.lastRuns === 'object' ? next.lastRuns : {};
        next.lastRuns[spec.key] = lastRun;
        if (ladderPlan.ladder) {
          next.ladderByCampaign = next.ladderByCampaign && typeof next.ladderByCampaign === 'object'
            ? next.ladderByCampaign
            : {};
          const rows = Array.isArray(next.ladderByCampaign[campaignId])
            ? next.ladderByCampaign[campaignId]
            : [];
          rows.push({
            scenario: spec.key,
            rps: spec.rps,
            runId,
            at: now.toISOString(),
            rung_pos: ladderMeta.rung_pos,
            ...(partial ? { partial: true } : {}),
          });
          next.ladderByCampaign[campaignId] = rows;
        }
      },
      ctx.deps.fs || {}
    );
  }

  return {
    ok: execution.ok,
    adapterVersion: ADAPTER_VERSION,
    scenario: spec.key,
    aliasOf: spec.aliasOf,
    kind: spec.kind,
    rps: spec.rps,
    split: spec.split,
    requiresCompleteCollect: Boolean(spec.requiresCompleteCollect),
    completeness: spec.completeness,
    region,
    regionRole: spec.regionRole,
    calendarDateUtc: today,
    fitCampaignDateUtc: spec.key === 'later-day' ? fitDate : isFitScenario(spec.key) ? today : fitDate,
    campaignId,
    runId,
    ...(ladderPlan.ladder
      ? {
          ladder: ladderPlan.ladder,
          rung_pos: ladderMeta.rung_pos,
          ladder_history: ladderMeta.ladder_history,
        }
      : {}),
    ...(spec.partialStep
      ? {
          stepStatus: partial ? 'overload observation' : 'complete',
          partialStep: partial,
          generators: generators.map((item) => item.instanceId),
        }
      : {}),
    commandId: execution.startCommandId || execution.commandId,
    statusCommandId: execution.commandId,
    statusPollAttempts: execution.pollAttempts || null,
    commandStatus: execution.status,
    responseCode: execution.responseCode,
    remoteStdout: execution.stdout,
    remoteStderr: execution.stderr,
    error: execution.ok ? null : {
      code: 'SSM_EXECUTION_FAILED',
      message: `benchmark command ended with ${execution.status}`,
    },
    artifactsHint: `/opt/cwm-bench/results/raw/${campaignId}/${runId}`,
    invented: false,
    teardown: { k6Stopped: true },
  };
}

/**
 * Generators for one run. typical-dbsat keys may use two generators
 * (terraform generator_count=2): each runs half the arrival rate via k6
 * execution segments. Every other key uses the single generator.
 */
export function generatorPlan(spec, outputs) {
  const ids = Array.isArray(outputs.generatorInstanceIds) && outputs.generatorInstanceIds.length > 0
    ? outputs.generatorInstanceIds
    : [outputs.generatorInstanceId];
  if (!spec.multiGenerator || ids.length === 1) {
    return [{ instanceId: ids[0], env: {} }];
  }
  if (ids.length !== 2) {
    const err = new Error(`typical-dbsat supports 1 or 2 generators; terraform reported ${ids.length}`);
    err.code = 'GENERATOR_COUNT_UNSUPPORTED';
    throw err;
  }
  return [
    { instanceId: ids[0], env: { K6_SEGMENT: '0:1/2', K6_SEGMENT_SEQUENCE: '0,1/2,1' } },
    { instanceId: ids[1], env: { K6_SEGMENT: '1/2:1', K6_SEGMENT_SEQUENCE: '0,1/2,1' } },
  ];
}

export async function teardownScenario(ctx) {
  const outputs = await readTerraformOutputs(ctx.deps);
  const region = outputs.region || ctx.env.AWS_REGION || PRIMARY_REGION;
  const runAws = ctx.deps.runAws;
  if (typeof runAws !== 'function') {
    const err = new Error('AWS runner is not configured; cannot tear down via SSM');
    err.code = 'AWS_UNAVAILABLE';
    throw err;
  }

  const campaignId = ctx.env.CWM_CAMPAIGN_ID;
  const runId = ctx.env.CWM_RUN_ID;
  if (!campaignId || !runId) {
    const err = new Error('teardown requires CWM_CAMPAIGN_ID and CWM_RUN_ID');
    err.code = 'INVALID_IDENTITY';
    throw err;
  }

  const stopReason = ctx.env.CWM_STOP_REASON || null;
  const ids = Array.isArray(outputs.generatorInstanceIds) && outputs.generatorInstanceIds.length > 1
    ? outputs.generatorInstanceIds.slice(1)
    : [];
  for (const instanceId of ids) {
    await runRemoteShell(runAws, {
      instanceId,
      region,
      commands: [teardownCommand({ campaignId, runId, stopReason, stoppedAt: ctx.env.CWM_STOPPED_AT })],
      timeoutSeconds: 180,
      waitTimeoutMs: ctx.deps.ssmWaitMs || 180_000,
      pollMs: ctx.deps.ssmPollMs || 1000,
      comment: 'cwm-bench interrupted-run teardown (secondary generator)',
      now: ctx.deps.nowMs,
      wait: ctx.deps.wait,
      throwOnFailure: true,
    });
  }
  const invocation = await runRemoteShell(runAws, {
    instanceId: outputs.generatorInstanceId,
    region,
    commands: [teardownCommand({ campaignId, runId, stopReason, stoppedAt: ctx.env.CWM_STOPPED_AT })],
    timeoutSeconds: 60,
    waitTimeoutMs: ctx.deps.ssmWaitMs || 60_000,
    pollMs: ctx.deps.ssmPollMs || 1000,
    comment: stopReason ? `cwm-bench breach stop (${stopReason})` : 'cwm-bench interrupted-run teardown',
    now: ctx.deps.nowMs,
    wait: ctx.deps.wait,
    throwOnFailure: true,
  });

  return {
    ok: true,
    adapterVersion: ADAPTER_VERSION,
    campaignId,
    runId,
    region,
    commandId: invocation.commandId,
    remoteStdout: invocation.stdout,
    remoteStderr: invocation.stderr,
    teardown: { k6Stopped: true, ...(stopReason ? { stopReason } : {}) },
  };
}

export { buildK6Command, readAppMeta, teardownCommand, parseK6Status };
