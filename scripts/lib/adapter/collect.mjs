import { ADAPTER_VERSION, PRIMARY_REGION } from './version.mjs';
import { collectK3sScenario } from './k3s-burst.mjs';
import { collectFootprintScenario, isFootprintScenario } from './footprint.mjs';
import { collectFootprintWave2Scenario, isFootprintWave2Scenario } from './footprint-wave2.mjs';
import { collectFootprintRefreshScenario, isFootprintRefreshScenario } from './footprint-refresh.mjs';
import {
  assertExpectedAppCount,
  assertExpectedPool,
  assertLaterDay,
  assertNotAliased,
  assertSecondRegion,
  assertTypicalRegion,
  getScenario,
} from './scenarios.mjs';
import { fitDateFrom, loadState } from './state.mjs';
import { readTerraformOutputs } from './terraform.mjs';
import {
  cloudWatchAlbDimension,
  cloudWatchTargetGroupDimension,
  getMetricStatistics,
  runRemoteShell,
  summarizeDatapoints,
} from './aws.mjs';
import {
  assembleRunFields,
  attachAlbPercentiles,
  evaluateCompleteness,
  parseK6Summary,
} from './assemble.mjs';
import { requireRunIdentity } from './identity.mjs';
import { assertCampaignIdentity, ladderHistory, resolveLadder } from './ladder.mjs';
import { metaFromStdout } from './ready.mjs';
import { collectDbsatExtras } from './dbsat-collect.mjs';
import { collectGcpScenario } from './gcp.mjs';
import { collectOciScenario } from './oci.mjs';

const APP_META_COMMAND = [
  'set -euo pipefail',
  'curl -fsS --max-time 5 http://127.0.0.1:8080/health',
  'curl -fsS --max-time 5 http://127.0.0.1:8080/api/meta',
].join('\n');

function normalizeSha(value) {
  const text = String(value ?? '').trim();
  if (!/^[0-9a-fA-F]{7,40}$/.test(text)) return null;
  return text.toLowerCase();
}

async function measurementShaForCollect(ctx, spec, outputs, region) {
  if (!spec.recordMeasurementSha) return undefined;
  const runAws = ctx.deps.runAws;
  if (typeof runAws !== 'function') {
    const err = new Error('AWS runner is not configured; cannot attest the measurement SHA');
    err.code = 'AWS_UNAVAILABLE';
    throw err;
  }
  const nodes = [];
  for (const instanceId of outputs.appInstanceIds) {
    const invocation = await runRemoteShell(runAws, {
      instanceId,
      region,
      commands: [APP_META_COMMAND],
      timeoutSeconds: 60,
      waitTimeoutMs: ctx.deps.ssmWaitMs || 60_000,
      pollMs: ctx.deps.ssmPollMs || 1000,
      comment: 'cwm-bench collect app gitSha',
      now: ctx.deps.nowMs,
      wait: ctx.deps.wait,
      throwOnFailure: true,
    });
    const meta = metaFromStdout(invocation.stdout);
    nodes.push({
      instanceId,
      gitSha: meta && Object.prototype.hasOwnProperty.call(meta, 'gitSha') ? meta.gitSha : null,
    });
  }
  const attested = nodes.map((node) => normalizeSha(node.gitSha));
  const unique = [...new Set(attested.filter(Boolean))];
  const described = nodes.map((node) => `${node.instanceId}=${node.gitSha || 'missing'}`).join(', ');
  if (unique.length > 1 || (unique.length === 1 && attested.some((sha) => !sha))) {
    const err = new Error(`app nodes do not attest one gitSha (${described})`);
    err.code = 'MEASUREMENT_SHA_MISMATCH';
    throw err;
  }
  const attestedSha = unique[0] || null;
  const envSha = normalizeSha(ctx.env.CWM_MEASUREMENT_SHA);
  if (envSha && attestedSha && envSha !== attestedSha) {
    const err = new Error(
      `CWM_MEASUREMENT_SHA ${envSha} disagrees with the app /api/meta gitSha ${attestedSha}`,
    );
    err.code = 'MEASUREMENT_SHA_MISMATCH';
    throw err;
  }
  const sha = attestedSha || envSha;
  if (!sha) {
    const err = new Error(
      'typical-p95 collect has no measurement SHA: app /api/meta did not attest gitSha and CWM_MEASUREMENT_SHA is unset',
    );
    err.code = 'MEASUREMENT_SHA_MISSING';
    throw err;
  }
  return sha;
}

function parseBoundary(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function ceilMinute(value) {
  return new Date(Math.ceil(value.getTime() / 60_000) * 60_000);
}

function floorMinute(value) {
  return new Date(Math.floor(value.getTime() / 60_000) * 60_000);
}

function collectionWindow(now, env, persisted) {
  const persistedStart = persisted && persisted.startedAt;
  const persistedEnd = persisted && persisted.endedAt;
  const actualStart = parseBoundary(env.CWM_RUN_STARTED_AT || persistedStart);
  const actualEnd = parseBoundary(env.CWM_RUN_ENDED_AT || persistedEnd);
  if (actualStart && actualEnd) {
    const start = ceilMinute(actualStart);
    // CloudWatch publishes the final minute's metric streams independently.
    // Leave that terminal bucket out so RequestCount and target-2xx cannot be
    // compared while one series is still catching up.
    const end = new Date(floorMinute(actualEnd).getTime() - 60_000);
    if (start >= end) {
      const err = new Error('benchmark run has no complete CloudWatch minute within its persisted boundaries');
      err.code = 'RUN_WINDOW_TOO_SHORT';
      throw err;
    }
    return {
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      actualStartTime: actualStart.toISOString(),
      actualEndTime: actualEnd.toISOString(),
      source: 'persisted-run',
    };
  }
  const end = now;
  const minutes = Number(env.CWM_COLLECT_WINDOW_MINUTES || 40);
  const start = new Date(end.getTime() - minutes * 60 * 1000);
  return {
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    actualStartTime: null,
    actualEndTime: null,
    source: 'trailing-fallback',
  };
}

function timestampMs(value) {
  if (typeof value !== 'string') return null;
  const normalized = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

function constrainMetricToWindow(metric, window) {
  if (window.source !== 'persisted-run') return metric;
  const start = Date.parse(window.startTime);
  const end = Date.parse(window.endTime);
  return {
    ...metric,
    datapoints: (metric.datapoints || []).filter((point) => {
      const timestamp = timestampMs(point.timestamp);
      return timestamp != null && timestamp >= start && timestamp < end;
    }),
  };
}

function artifactCommand(campaignId, runId) {
  const dir = `/opt/cwm-bench/results/raw/${campaignId}/${runId}`;
  return [
    'set -euo pipefail',
    `DIR=${JSON.stringify(dir)}`,
    'if [ ! -d "$DIR" ]; then printf "%s\\n" "ARTIFACT_DIR_MISSING"; exit 0; fi',
    'printf "ARTIFACT_DIR=%s\\n" "$DIR"',
    'ls -1 "$DIR" || true',
    'if [ -f "$DIR/summary.json" ]; then',
    '  printf "%s\\n" "---SUMMARY_JSON---"',
    '  cat "$DIR/summary.json"',
    '  printf "\\n%s\\n" "---END_SUMMARY_JSON---"',
    'fi',
    'if [ -f "$DIR/identity.json" ]; then',
    '  printf "%s\\n" "---IDENTITY_JSON---"',
    '  cat "$DIR/identity.json"',
    '  printf "\\n%s\\n" "---END_IDENTITY_JSON---"',
    'fi',
  ].join('\n');
}

function parseArtifactListing(stdout) {
  const text = String(stdout || '');
  const files = [];
  const dirMatch = text.match(/^ARTIFACT_DIR=(.+)$/m);
  const dir = dirMatch ? dirMatch[1] : null;
  if (text.includes('ARTIFACT_DIR_MISSING')) {
    return { dir: null, files: [], summary: null, present: false };
  }
  const summaryMatch = text.match(/---SUMMARY_JSON---\n([\s\S]*?)\n---END_SUMMARY_JSON---/);
  let summary = null;
  if (summaryMatch) {
    try {
      summary = JSON.parse(summaryMatch[1]);
    } catch {
      summary = null;
    }
  }
  const identityMatch = text.match(/---IDENTITY_JSON---\n([\s\S]*?)\n---END_IDENTITY_JSON---/);
  let identity = null;
  if (identityMatch) {
    try {
      identity = JSON.parse(identityMatch[1]);
    } catch {
      identity = null;
    }
  }
  if (dir) {
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (
        !trimmed ||
        trimmed.startsWith('ARTIFACT_DIR=') ||
        trimmed.startsWith('---') ||
        trimmed === 'ARTIFACT_DIR_MISSING'
      ) {
        continue;
      }
      if (trimmed.includes('{') || trimmed.startsWith('"')) continue;
      files.push(trimmed);
    }
  }
  return {
    dir,
    files,
    summary,
    identity,
    present: Boolean(dir),
    rawListing: text.split('\n').slice(0, 40),
  };
}

function albQueries(outputs) {
  const albDim = cloudWatchAlbDimension(outputs.albArn);
  const tgDim = cloudWatchTargetGroupDimension(outputs.targetGroupArn);
  if (!albDim) return [];

  const loadBalancer = [`Name=LoadBalancer,Value=${albDim}`];
  const loadBalancerAndTarget = tgDim
    ? [`Name=LoadBalancer,Value=${albDim}`, `Name=TargetGroup,Value=${tgDim}`]
    : loadBalancer;

  return [
    {
      label: 'alb_request_count',
      namespace: 'AWS/ApplicationELB',
      metricName: 'RequestCount',
      dimensions: loadBalancer,
      statistics: ['Sum'],
      summarize: 'sum',
    },
    {
      label: 'alb_http_target_2xx',
      namespace: 'AWS/ApplicationELB',
      metricName: 'HTTPCode_Target_2XX_Count',
      dimensions: loadBalancerAndTarget,
      statistics: ['Sum'],
      summarize: 'sum',
    },
    {
      label: 'alb_http_target_5xx',
      namespace: 'AWS/ApplicationELB',
      metricName: 'HTTPCode_Target_5XX_Count',
      dimensions: loadBalancerAndTarget,
      statistics: ['Sum'],
      summarize: 'sum',
    },
    {
      label: 'alb_http_elb_5xx',
      namespace: 'AWS/ApplicationELB',
      metricName: 'HTTPCode_ELB_5XX_Count',
      dimensions: loadBalancer,
      statistics: ['Sum'],
      summarize: 'sum',
    },
    {
      label: 'alb_target_response_time',
      namespace: 'AWS/ApplicationELB',
      metricName: 'TargetResponseTime',
      dimensions: loadBalancerAndTarget,
      extendedStatistics: ['p50', 'p95', 'p99'],
    },
  ];
}

export async function collectCloudWatch(runAws, outputs, region, window, options = {}) {
  const queries = [];
  for (const instanceId of outputs.appInstanceIds) {
    queries.push({
      label: `app_cpu_${instanceId}`,
      namespace: 'AWS/EC2',
      metricName: 'CPUUtilization',
      dimensions: [`Name=InstanceId,Value=${instanceId}`],
      statistics: ['Average'],
      summarize: 'average',
    });
  }
  queries.push({
    label: 'generator_cpu',
    namespace: 'AWS/EC2',
    metricName: 'CPUUtilization',
    dimensions: [`Name=InstanceId,Value=${outputs.generatorInstanceId}`],
    statistics: ['Average', 'Maximum'],
    summarize: 'average',
  });
  queries.push({
    label: 'rds_cpu',
    namespace: 'AWS/RDS',
    metricName: 'CPUUtilization',
    dimensions: [`Name=DBInstanceIdentifier,Value=${outputs.rdsIdentifier}`],
    statistics: ['Average'],
    summarize: 'average',
  });
  queries.push({
    label: 'rds_connections',
    namespace: 'AWS/RDS',
    metricName: 'DatabaseConnections',
    dimensions: [`Name=DBInstanceIdentifier,Value=${outputs.rdsIdentifier}`],
    statistics: ['Average', 'Maximum'],
    summarize: 'maximum',
  });
  queries.push({
    label: 'rds_burst_balance',
    namespace: 'AWS/RDS',
    metricName: 'BurstBalance',
    dimensions: [`Name=DBInstanceIdentifier,Value=${outputs.rdsIdentifier}`],
    statistics: ['Minimum'],
    summarize: 'minimum',
  });
  for (const volumeId of outputs.appRootVolumeIds || []) {
    queries.push({
      label: `app_ebs_burst_${volumeId}`,
      namespace: 'AWS/EBS',
      metricName: 'BurstBalance',
      dimensions: [`Name=VolumeId,Value=${volumeId}`],
      statistics: ['Minimum'],
      summarize: 'minimum',
    });
  }
  queries.push(...albQueries(outputs));

  const metrics = {};
  const failures = [];
  const retryCounts = {};
  for (const query of queries) {
    try {
      const raw = constrainMetricToWindow(await getMetricStatistics(runAws, {
        ...query,
        startTime: window.startTime,
        endTime: window.endTime,
        period: 60,
        region,
      }, {
        maxAttempts: options.maxAttempts,
        retryDelays: options.retryDelays,
        wait: options.wait,
      }), window);
      if (query.extendedStatistics) {
        metrics[query.label] = attachAlbPercentiles(raw);
      } else {
        metrics[query.label] = {
          ...raw,
          summary: summarizeDatapoints(raw.datapoints, query.summarize),
        };
      }
    } catch (error) {
      const retryCount = Number(error?.retryCount || 0);
      retryCounts[query.label] = retryCount;
      const failure = {
        label: query.label,
        code: error?.code || 'CLOUDWATCH_QUERY_FAILED',
        message: String(error?.message || error),
        attempts: Number(error?.attempts || retryCount + 1),
        retryCount,
      };
      failures.push(failure);
      metrics[query.label] = {
        label: query.label,
        namespace: query.namespace,
        metricName: query.metricName,
        dimensions: query.dimensions || [],
        datapoints: [],
        summary: { available: false, value: null, count: 0 },
        queryFailure: failure,
      };
    }
  }
  return { metrics, failures, retryCounts };
}

export async function collectScenario(ctx, scenarioKey) {
  const spec = getScenario(scenarioKey);
  if (isFootprintScenario(spec)) return collectFootprintScenario(ctx, spec);
  if (isFootprintWave2Scenario(spec)) return collectFootprintWave2Scenario(ctx, spec);
  if (isFootprintRefreshScenario(spec)) return collectFootprintRefreshScenario(ctx, spec);
  if (spec.harness === 'gcp-k3s') return collectK3sScenario(ctx, spec);
  if (spec.cloud === 'gcp') return collectGcpScenario(ctx, spec);
  if (spec.cloud === 'oci') return collectOciScenario(ctx, spec);
  assertNotAliased(spec);
  const identity = requireRunIdentity(ctx.env, spec.key);
  const outputs = await readTerraformOutputs(ctx.deps);
  const region = outputs.region || ctx.env.AWS_REGION || PRIMARY_REGION;
  const state = await loadState(ctx.statePath, ctx.deps.fs || {});
  assertLaterDay(spec, ctx.now(), fitDateFrom(state, ctx.env));
  assertSecondRegion(spec, region);
  assertTypicalRegion(spec, region);
  assertExpectedAppCount(spec, outputs);
  assertCampaignIdentity(spec, ctx.env, outputs);
  if (spec.expectedPoolSize != null) {
    assertExpectedPool(spec, Number(outputs.topology && outputs.topology.app_pool_size));
  }
  const runAws = ctx.deps.runAws;
  if (typeof runAws !== 'function') {
    const err = new Error('AWS runner is not configured; cannot collect CloudWatch or artifacts');
    err.code = 'AWS_UNAVAILABLE';
    throw err;
  }

  const measurementSha = await measurementShaForCollect(ctx, spec, outputs, region);
  const { campaignId, runId } = identity;
  const window = collectionWindow(ctx.now(), ctx.env, null);

  let cloudwatch;
  try {
    cloudwatch = await collectCloudWatch(runAws, outputs, region, window, { wait: ctx.deps.wait });
  } catch (err) {
    const wrapped = new Error(err.message || 'CloudWatch collection failed');
    wrapped.code = err.code || 'CLOUDWATCH_COLLECT_FAILED';
    wrapped.cause = err;
    throw wrapped;
  }

  const invocation = await runRemoteShell(runAws, {
    instanceId: outputs.generatorInstanceId,
    region,
    commands: [artifactCommand(campaignId, runId)],
    timeoutSeconds: 120,
    waitTimeoutMs: ctx.deps.ssmWaitMs || 120_000,
    pollMs: ctx.deps.ssmPollMs || 1000,
    comment: `cwm-bench collect artifacts ${spec.key}`,
    now: ctx.deps.nowMs,
    wait: ctx.deps.wait,
  });
  const artifacts = {
    ...parseArtifactListing(invocation.stdout),
    command: {
      commandId: invocation.commandId,
      status: invocation.status,
      responseCode: invocation.responseCode,
      stderr: invocation.stderr,
    },
  };
  const artifactIdentityMatches =
    artifacts.identity &&
    artifacts.identity.campaignId === campaignId &&
    artifacts.identity.runId === runId &&
    artifacts.identity.scenario === spec.key;

  const k6 = parseK6Summary(artifacts.summary, {
    durationMode: spec.scoreUntaggedDuration ? 'untagged' : 'pick',
  });
  const rawFiles = (artifacts.files || []).filter((name) =>
    name === 'k6.json.gz' || name === 'k6.csv.gz' || name === 'k6.json' || name === 'k6.csv');
  const ladderPlan = resolveLadder(spec, ctx.env);
  const history = ladderHistory(state, campaignId);
  const recorded = history.find((row) => row.runId === runId);
  const ladderFields = ladderPlan.ladder
    ? {
        ladder: ladderPlan.ladder,
        rung_pos: recorded
          ? recorded.rung_pos
          : (ladderPlan.ladder.indexOf(spec.rps) >= 0 ? ladderPlan.ladder.indexOf(spec.rps) + 1 : null),
        ladder_history: history.map((row) => row.rps),
      }
    : {};
  const runFields = assembleRunFields({ spec, outputs, cloudwatch: cloudwatch.metrics, k6 });
  const completeness = evaluateCompleteness({ outputs, cloudwatch: cloudwatch.metrics, k6 });
  if (!artifactIdentityMatches) {
    completeness.complete = false;
    completeness.missing.unshift('artifacts:identity.json');
  }
  let dbsat = null;
  if (spec.steadyP95AtCollect) {
    dbsat = await collectDbsatExtras(ctx, spec, outputs, region, window, identity, recorded);
    if (dbsat.missing.length > 0) {
      completeness.complete = false;
      completeness.missing.push(...dbsat.missing);
    }
  }
  const knownGap = spec.requiresCompleteCollect ? !completeness.complete : false;

  const payload = {
    ok: true,
    adapterVersion: ADAPTER_VERSION,
    scenario: spec.key,
    aliasOf: spec.aliasOf,
    completeness: spec.completeness,
    requiresCompleteCollect: Boolean(spec.requiresCompleteCollect),
    complete: completeness.complete,
    knownGap,
    invented: false,
    campaignId,
    runId,
    ...(measurementSha ? { measurementSha } : {}),
    ...ladderFields,
    runIdSource: 'env',
    region,
    missing: completeness.missing,
    terraformOutputs: {
      alb_dns: outputs.albDns,
      alb_arn: outputs.albArn,
      target_group_arn: outputs.targetGroupArn,
      generator_instance_id: outputs.generatorInstanceId,
      app_instance_ids: outputs.appInstanceIds,
      rds_identifier: outputs.rdsIdentifier,
      rds_endpoint: outputs.rdsEndpoint,
      generator_ip: outputs.generatorIp,
      dashboard_url: outputs.dashboardUrl,
      topology_declaration: outputs.topology,
    },
    resolvedAmis: {
      amiId: outputs.resolvedAmiId,
      source: outputs.amiSource,
      roles: {
        app: outputs.resolvedAmiId,
        generator: outputs.resolvedAmiId,
      },
    },
    cloudwatch: {
      status: cloudwatch.failures.length > 0 ? 'partial' : 'collected',
      note: 'Values are CloudWatch GetMetricStatistics datapoints. Null/empty means the API returned no datapoints. Nothing here is invented or copied from the public CWM score.',
      window,
      metrics: cloudwatch.metrics,
      queryFailures: cloudwatch.failures,
      retryCounts: cloudwatch.retryCounts,
    },
    artifacts: {
      present: artifacts.present,
      dir: artifacts.dir,
      files: artifacts.files,
      summaryPresent: Boolean(artifacts.summary),
      identityPresent: Boolean(artifacts.identity),
      identityMatches: Boolean(artifactIdentityMatches),
      requestLevelRaw: {
        present: rawFiles.some((name) => name.endsWith('.gz')),
        files: rawFiles,
      },
      k6,
      command: artifacts.command,
    },
    latency: runFields.latency,
    albLatency: runFields.albLatency,
    goodputRps: runFields.goodputRps,
    errorCategories: runFields.errorCategories,
    perNode: runFields.perNode,
    databaseConnections: runFields.databaseConnections,
    burstBalanceMin: runFields.burstBalanceMin,
    concurrency: runFields.concurrency,
    iopsThrottle: runFields.iopsThrottle,
    ...(dbsat ? { dbsat: dbsat.fields } : {}),
  };

  if (spec.requiresCompleteCollect && !completeness.complete) {
    payload.ok = false;
    payload.error = {
      code: 'COLLECT_INCOMPLETE',
      message: `collect for ${spec.key} is incomplete: ${completeness.missing.join(', ') || 'required evidence missing'}. Refusing to treat this as a measured run.`,
    };
  }
  if (cloudwatch.failures.length > 0) {
    payload.ok = false;
    payload.error = {
      code: 'CLOUDWATCH_PARTIAL',
      message: `CloudWatch collection had ${cloudwatch.failures.length} failed metric quer${cloudwatch.failures.length === 1 ? 'y' : 'ies'}`,
      failures: cloudwatch.failures,
    };
  }
  if (artifacts.command && artifacts.command.status !== 'Success') {
    payload.ok = false;
    payload.error = {
      code: 'SSM_COLLECTION_FAILED',
      message: `artifact collection command ended with ${artifacts.command.status}`,
    };
  }

  return payload;
}

export { collectionWindow };
