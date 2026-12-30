import { PRIMARY_REGION, SECOND_REGION, TYPICAL_REGION } from './version.mjs';
import { DBSAT_LADDER } from './ladder.mjs';
import {
  OCI_HOLDOUT_DURATION,
  OCI_HOLDOUT_LADDER,
  OCI_HOLDOUT_LEAN_RUNG,
  OCI_HOLDOUT_REGION,
  OCI_HOLDOUT_WARMUP,
} from './oci-catalog.mjs';
import {
  K3S_BURST_ARMS,
  K3S_BURST_BASELINE_S,
  K3S_BURST_FIT_LADDER,
  K3S_BURST_HOLDOUT_LADDER,
  K3S_BURST_HOLDOUT_V2_LADDER,
  K3S_BURST_HOLDOUT_V3_LADDER,
  K3S_MEM_BURST_FIT_LADDER,
  K3S_MEM_BURST_HOLDOUT_LADDER,
  K3S_MEM_BURST_HOLDOUT_V2_LADDER,
  K3S_BURST_RECOVERY_S,
  K3S_BURST_REGION,
  K3S_BURST_SCORED_S,
} from './k3s-catalog.mjs';

/**
 * Campaign matrix implemented by this adapter.
 *
 * Public CWM accuracy-benchmark (GET /api/accuracy-benchmark) lists
 * idle / normal / peak / burst only. This repo's campaign schema and
 * honesty rules additionally require later-day and second-region holdouts
 * plus the three 1000 RPS diagnostics. No other CWM-internal keys were
 * found in-repo or in public CWM docs; those were not guessed.
 *
 * later-day and second-region are first-class scenarios with their own
 * keys, constraints, k6 SCENARIO tags, and run ids. They are not aliases
 * of `normal` or of the primary-region apply.
 *
 * typical-later-day and typical-later-day-300 mirror the later-day
 * constraint on the typical profile (load/typical.js, 100 and 300 RPS,
 * us-east-2). typical-second-region and typical-second-region-300 mirror
 * the second-region constraint at those same rates in us-west-2 only.
 * Other typical keys stay on us-east-2.
 *
 * typical-scale-{1x,2x,3x}-{100,200,300} are the typical-scale-v1
 * validation keys: the same mix in us-east-2, split holdout, with
 * expectedAppCount 1, 2, or 3. Every other typical key expects 2 app
 * servers, except typical-p95-{1x,2x,3x}-{300,200,100}, which expect
 * 1, 2, or 3. A live count that differs fails with APP_COUNT_MISMATCH.
 *
 * typical-p95 keys are not aliases of typical-fit, typical-holdout, or
 * typical-scale. Their ladder is 300 → 200 → 100.
 *
 * typical-dbsat-{2x,3x,4x}-{300,500,700,900,1100,1300,1500} are the
 * typical-dbsat-v1 DB-breakpoint discovery keys (us-east-2, app_count 2/3/4,
 * ascending prefix-enforced ladder). Primary latency is steady-window P95
 * computed at collect; the whole-step untagged aggregate is kept alongside.
 *
 * oci-holdout-{10,100,500,1000} are the oci-holdout-v1 keys (adapter 1.9.0):
 * 2 x VM.Standard.E4.Flex app servers behind an OCI Flexible LB with a
 * MySQL HeatWave MySQL.2 DB system in us-ashburn-1, lean app, ladder
 * 10 -> 100 -> 500 -> 1000 enforced, 300s warmup + 900s steady. Each key runs
 * load/oci-holdout.js with SCENARIO=<its own key>: the lean request function
 * byte-for-byte, at the idle/normal/peak/burst rate (not an alias). Adapter
 * 1.9.0 pins the OCI harness: run and collect are supported.
 *
 * k3s-burst-fit-{10,20,40} and k3s-burst-holdout-{30,50} are the
 * k3s-burst-fit-v1 / k3s-burst-holdout-v1 keys (adapter 1.10.0+): a
 * single-node K3s control plane (terraform/gcp-k3s) on e2-medium or
 * e2-standard-2 in us-central1, N jobs queued at once (N = the number in the
 * key), status probe through Traefik. Ladders 10 -> 20 -> 40 (fit) and
 * 30 -> 50 (holdout) are enforced. The rps field carries N for ladder order
 * only; it is not a request rate. Adapter 1.10.0 was catalog-only for these
 * keys; adapter 1.11.0 runs and collects them (k3s-burst.mjs).
 *
 * k3s-burst-holdout-{25,45,60} are the k3s-burst-holdout-v2 keys (adapter
 * 1.12.0): the same harness, ladder 25 -> 45 -> 60 enforced, apply id
 * k3s-burst-holdout-v2-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD. The key keeps the
 * k3s-burst-holdout-<N> form because load/k3s-burst.js checks SCENARIO
 * against ^k3s-burst-(fit|holdout)-<N>$ and stays byte-identical.
 *
 * k3s-burst-holdout-{15,35,55} are the k3s-burst-holdout-v3 keys (adapter
 * 1.13.0): the same harness, ladder 15 -> 35 -> 55 enforced, apply id
 * k3s-burst-holdout-v3-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD. The key keeps the
 * k3s-burst-holdout-<N> form for the same reason.
 */

export const SCENARIO_KEYS = Object.freeze([
  'idle',
  'normal',
  'peak',
  'burst',
  'pool-bound',
  'app-bound',
  'cpu-only',
  'later-day',
  'second-region',
  'typical-fit-20',
  'typical-fit-100',
  'typical-fit-200',
  'typical-holdout-300',
  'typical-saturation-500',
  'typical-later-day',
  'typical-later-day-300',
  'typical-second-region',
  'typical-second-region-300',
  'typical-scale-1x-100',
  'typical-scale-1x-200',
  'typical-scale-1x-300',
  'typical-scale-2x-100',
  'typical-scale-2x-200',
  'typical-scale-2x-300',
  'typical-scale-3x-100',
  'typical-scale-3x-200',
  'typical-scale-3x-300',
  'typical-p95-1x-300',
  'typical-p95-1x-200',
  'typical-p95-1x-100',
  'typical-p95-2x-300',
  'typical-p95-2x-200',
  'typical-p95-2x-100',
  'typical-p95-3x-300',
  'typical-p95-3x-200',
  'typical-p95-3x-100',
  'typical-dbsat-2x-300',
  'typical-dbsat-2x-500',
  'typical-dbsat-2x-700',
  'typical-dbsat-2x-900',
  'typical-dbsat-2x-1100',
  'typical-dbsat-2x-1300',
  'typical-dbsat-2x-1500',
  'typical-dbsat-3x-300',
  'typical-dbsat-3x-500',
  'typical-dbsat-3x-700',
  'typical-dbsat-3x-900',
  'typical-dbsat-3x-1100',
  'typical-dbsat-3x-1300',
  'typical-dbsat-3x-1500',
  'typical-dbsat-4x-300',
  'typical-dbsat-4x-500',
  'typical-dbsat-4x-700',
  'typical-dbsat-4x-900',
  'typical-dbsat-4x-1100',
  'typical-dbsat-4x-1300',
  'typical-dbsat-4x-1500',
  'gcp-fit-200',
  'gcp-fit-400',
  'gcp-fit-600',
  'gcp-holdout-300',
  'gcp-holdout-400',
  'gcp-holdout-500',
  'oci-holdout-10',
  'oci-holdout-100',
  'oci-holdout-500',
  'oci-holdout-1000',
  'k3s-burst-fit-10',
  'k3s-burst-fit-20',
  'k3s-burst-fit-40',
  'k3s-burst-holdout-30',
  'k3s-burst-holdout-50',
  'k3s-burst-holdout-25',
  'k3s-burst-holdout-45',
  'k3s-burst-holdout-60',
  'k3s-burst-holdout-15',
  'k3s-burst-holdout-35',
  'k3s-burst-holdout-55',
  'k3s-mem-burst-fit-10',
  'k3s-mem-burst-fit-25',
  'k3s-mem-burst-fit-45',
  'k3s-mem-burst-holdout-20',
  'k3s-mem-burst-holdout-35',
  'k3s-mem-burst-holdout-55',
  'k3s-mem-burst-holdout-v2-15',
  'k3s-mem-burst-holdout-v2-30',
  'k3s-mem-burst-holdout-v2-55',
  'k8s-footprint-wave1',
  'k8s-footprint-wave2',
  'k8s-footprint-litellm-refresh',
]);

function typicalScenario(key, rps, split, kind, optionalRung) {
  const required = optionalRung ? 'optional' : 'required';
  return {
    key,
    kind,
    rps,
    split,
    regionRole: 'primary',
    requiredRegion: TYPICAL_REGION,
    workload: { script: 'typical.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'typical',
    expectedWorkers: 2,
    expectedAppCount: 2,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description: optionalRung
      ? `Typical profile saturation rung at ${rps} total RPS (holdout, diagnostic, ${required}). Requires app_profile=typical, app_workers=2, and Terraform region ${TYPICAL_REGION}.`
      : `Typical profile ${split} rung at ${rps} total RPS (${required}). Requires app_profile=typical, app_workers=2, and Terraform region ${TYPICAL_REGION}.`,
  };
}

function typicalScaleScenario(key, appCount, rps) {
  return {
    key,
    kind: 'holdout',
    rps,
    split: 'holdout',
    regionRole: 'primary',
    requiredRegion: TYPICAL_REGION,
    workload: { script: 'typical.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'typical',
    expectedWorkers: 2,
    expectedAppCount: appCount,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: [100, 200, 300],
    enforceLadder: false,
    description:
      `Typical-profile app-count validation at ${rps} total RPS on ${appCount} × m5.large. ` +
      `Same load/typical.js mix as the typical-v1 rungs. Requires app_profile=typical, app_workers=2, pool 250, ` +
      `Terraform region ${TYPICAL_REGION}, and topology app_count=${appCount}. ` +
      'Split is holdout (validation, not fit). Not a rename of a typical-fit or typical-holdout key. ' +
      'Ladder metadata is 100 → 200 → 300 and is not enforced.',
  };
}

function typicalP95Scenario(key, appCount, rps) {
  return {
    key,
    kind: 'holdout',
    rps,
    split: 'holdout',
    regionRole: 'primary',
    requiredRegion: TYPICAL_REGION,
    workload: { script: 'typical.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'typical',
    expectedWorkers: 2,
    expectedAppCount: appCount,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: [300, 200, 100],
    enforceLadder: true,
    scoreUntaggedDuration: true,
    requestLevelRaw: true,
    recordMeasurementSha: true,
    description:
      `Typical-p95-v1 validation at ${rps} total RPS on ${appCount} × m5.large. ` +
      `Reverse ladder 300 → 200 → 100 on a fresh seed. Requires app_profile=typical, app_workers=2, pool 250, ` +
      `Terraform region ${TYPICAL_REGION}, topology app_count=${appCount}, and test id ` +
      `typical-p95-${appCount}x-r{1..3}-YYYYMMDD. Not a typical-fit, typical-holdout, or typical-scale key. ` +
      'Scored latency is the untagged whole-run http_req_duration aggregate.',
  };
}

function gcpFitScenario(key, rps) {
  return {
    key,
    kind: 'fit',
    rps,
    split: 'fit',
    cloud: 'gcp',
    regionRole: 'primary',
    requiredRegion: 'us-central1',
    workload: { script: 'typical.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'typical',
    expectedWorkers: 2,
    expectedAppCount: 2,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: [200, 400, 600],
    enforceLadder: true,
    requestLevelRaw: true,
    recordMeasurementSha: true,
    warmup: '300s',
    duration: '900s',
    description:
      `gcp-fit-v1 calibration at ${rps} total RPS on 2 × n2-standard-2 in us-central1. ` +
      'Fit data, not a holdout. Ladder 200 → 400 → 600, 300s warmup and 900s steady. ' +
      'Not an AWS typical-fit key.',
  };
}

function gcpHoldoutScenario(key, rps) {
  return {
    ...gcpFitScenario(key, rps),
    kind: 'holdout',
    split: 'holdout',
    ladder: [300, 400, 500],
    description:
      `GCP holdout at ${rps} total RPS on the unchanged gcp-fit-v1 topology. ` +
      'Holdout data, not fit data. Ladder 300 → 400 → 500, 300s warmup and 900s steady. ' +
      'Never pool with gcp-fit-v1.',
  };
}

function ociHoldoutScenario(key, rps) {
  const leanRung = OCI_HOLDOUT_LEAN_RUNG[rps];
  return {
    key,
    kind: 'holdout',
    rps,
    split: 'holdout',
    cloud: 'oci',
    regionRole: 'primary',
    requiredRegion: OCI_HOLDOUT_REGION,
    workload: { script: 'oci-holdout.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'lean',
    expectedWorkers: 1,
    expectedAppCount: 2,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: OCI_HOLDOUT_LADDER.slice(),
    enforceLadder: true,
    requestLevelRaw: true,
    recordMeasurementSha: true,
    warmup: OCI_HOLDOUT_WARMUP,
    duration: OCI_HOLDOUT_DURATION,
    harnessRequired: 'oci',
    description:
      `oci-holdout-v1 at ${rps} total RPS on 2 x VM.Standard.E4.Flex (2 OCPU/16 GB) behind an OCI Flexible LB, ` +
      `MySQL HeatWave MySQL.2 (HeatWave cluster disabled) in ${OCI_HOLDOUT_REGION}. Lean app, pool 250. ` +
      `k6 runs load/oci-holdout.js SCENARIO=${key} (same request function and rate as the lean ${leanRung} rung, own identity). ` +
      'Holdout data, not fit data. Ladder 10 → 100 → 500 → 1000, 300s warmup and 900s steady. ' +
      'Never pool with AWS or GCP campaigns. Adapter 1.9.0 pins the OCI harness: run and collect are supported.',
  };
}

function k3sBurstScenario(key, burstJobs, split, campaign = split === 'fit' ? 'k3s-burst-fit-v1' : 'k3s-burst-holdout-v1') {
  const fit = split === 'fit';
  const isMemBurst = campaign.startsWith('k3s-mem-burst-');
  const ladder = isMemBurst
    ? (fit
      ? K3S_MEM_BURST_FIT_LADDER
      : campaign === 'k3s-mem-burst-holdout-v2'
        ? K3S_MEM_BURST_HOLDOUT_V2_LADDER
        : K3S_MEM_BURST_HOLDOUT_LADDER)
    : fit
      ? K3S_BURST_FIT_LADDER
      : campaign === 'k3s-burst-holdout-v2'
        ? K3S_BURST_HOLDOUT_V2_LADDER
        : campaign === 'k3s-burst-holdout-v3' ? K3S_BURST_HOLDOUT_V3_LADDER : K3S_BURST_HOLDOUT_LADDER;
  const harnessNote = isMemBurst
    ? (fit
      ? 'Run and collect use the gcp-k3s harness with app-k3s-mem-burst/ and load/k3s-mem-burst.js (adapter 1.14.0); collect returns measurements only, never scores.'
      : campaign === 'k3s-mem-burst-holdout-v2'
        ? 'Run and collect use the gcp-k3s harness with unchanged app-k3s-mem-burst/ and load/k3s-mem-burst.js, one-sided baseline gate and holdout-v2 keys (adapter 1.16.0); collect returns measurements only, never scores.'
        : 'Run and collect use the gcp-k3s harness with app-k3s-mem-burst/ and load/k3s-mem-burst.js (unchanged since adapter 1.14.0; holdout keys registered in adapter 1.15.0); collect returns measurements only, never scores.')
    : campaign === 'k3s-burst-holdout-v2' || campaign === 'k3s-burst-holdout-v3'
      ? 'Run and collect use the gcp-k3s harness (unchanged since adapter 1.12.0); collect returns measurements only, never scores.'
      : 'Run and collect use the gcp-k3s harness (adapter 1.11.0); collect returns measurements only, never scores.';
  return {
    key,
    kind: split,
    rps: burstJobs,
    burstJobs,
    ladderUnit: 'burst_jobs',
    split,
    cloud: 'gcp',
    harness: 'gcp-k3s',
    harnessRequired: 'gcp-k3s',
    campaign,
    regionRole: 'primary',
    requiredRegion: K3S_BURST_REGION,
    machineTypes: Object.values(K3S_BURST_ARMS),
    workload: {
      script: isMemBurst ? 'k3s-mem-burst.js' : 'k3s-burst.js',
      envName: 'BURST_N',
      envValue: String(burstJobs),
      ...(isMemBurst && campaign === 'k3s-mem-burst-holdout-v2' ? { k6Scenario: `k3s-mem-burst-holdout-${burstJobs}` } : {}),
    },
    expectedPoolSize: null,
    expectedProfile: isMemBurst ? 'k3s-mem-burst' : 'k3s-burst',
    expectedWorkers: 1,
    expectedAppCount: 1,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: ladder.slice(),
    enforceLadder: true,
    requestLevelRaw: true,
    recordMeasurementSha: true,
    baselineSeconds: K3S_BURST_BASELINE_S,
    scoredSeconds: K3S_BURST_SCORED_S,
    recoverySeconds: K3S_BURST_RECOVERY_S,
    description:
      `${campaign} rung: ${burstJobs} jobs queued at once against a single-node K3s control plane ` +
      `(1 pod behind Traefik) on e2-medium or e2-standard-2 in ${K3S_BURST_REGION}. ` +
      `${fit ? 'Fit data, not a holdout' : 'Holdout data, never fit data'}. Ladder ${ladder.join(' → ')} (burst size N, not RPS), ` +
      `${K3S_BURST_BASELINE_S}s probe-only baseline, burst at t0, ${K3S_BURST_SCORED_S}s scored window, ${K3S_BURST_RECOVERY_S}s recovery window. ` +
      `Never pool with any other campaign or machine family. ${harnessNote}`,
  };
}

function typicalDbsatScenario(key, appCount, rps) {
  return {
    key,
    kind: 'discovery',
    rps,
    split: 'discovery',
    regionRole: 'primary',
    requiredRegion: TYPICAL_REGION,
    workload: { script: 'typical.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'typical',
    expectedWorkers: 2,
    expectedAppCount: appCount,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: DBSAT_LADDER.slice(),
    enforceLadder: true,
    scoreUntaggedDuration: true,
    requestLevelRaw: true,
    recordMeasurementSha: true,
    steadyP95AtCollect: true,
    performanceInsights: true,
    poolMetrics: true,
    partialStep: true,
    multiGenerator: true,
    description:
      `Typical-dbsat-v1 discovery at ${rps} total RPS on ${appCount} × m5.large. ` +
      `Ascending ladder ${DBSAT_LADDER.join(' → ')} (prefix-enforced; may stop early on breach). ` +
      `Requires app_profile=typical, app_workers=2, pool 250, Terraform region ${TYPICAL_REGION}, ` +
      `topology app_count=${appCount}, and test id typical-dbsat-${appCount}x-{r1|r2|c1|d1}[letter]-YYYYMMDD. ` +
      'Primary latency is steady-window P95 from request samples; the untagged whole-step aggregate is reported too.',
  };
}

function typicalStabilityHoldout(key, rps, fields) {
  return {
    key,
    kind: 'holdout',
    split: 'holdout',
    workload: { script: 'typical.js', envName: 'SCENARIO', envValue: key },
    expectedPoolSize: 250,
    expectedProfile: 'typical',
    expectedWorkers: 2,
    expectedAppCount: 2,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ...fields,
    rps,
  };
}

const DEFINITIONS = {
  idle: {
    key: 'idle',
    kind: 'rung',
    rps: 10,
    split: 'fit',
    regionRole: 'primary',
    workload: { script: 'scenarios.js', envName: 'SCENARIO', envValue: 'idle' },
    expectedPoolSize: 250,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description: 'Canonical idle rung at 10 RPS (fit split, primary region).',
  },
  normal: {
    key: 'normal',
    kind: 'rung',
    rps: 100,
    split: 'fit',
    regionRole: 'primary',
    workload: { script: 'scenarios.js', envName: 'SCENARIO', envValue: 'normal' },
    expectedPoolSize: 250,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description: 'Canonical normal rung at 100 RPS (fit split, primary region).',
  },
  peak: {
    key: 'peak',
    kind: 'rung',
    rps: 500,
    split: 'fit',
    regionRole: 'primary',
    workload: { script: 'scenarios.js', envName: 'SCENARIO', envValue: 'peak' },
    expectedPoolSize: 250,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description: 'Canonical peak rung at 500 RPS (fit split, primary region).',
  },
  burst: {
    key: 'burst',
    kind: 'rung',
    rps: 1000,
    split: 'holdout',
    regionRole: 'primary',
    workload: { script: 'scenarios.js', envName: 'SCENARIO', envValue: 'burst' },
    expectedPoolSize: 250,
    completeness: 'collected',
    requiresCompleteCollect: true,
    aliasOf: null,
    description:
      'Canonical burst rung at 1000 RPS (holdout). Completeness is derived from a full CloudWatch + k6 collect. The catalog does not badge burst as measured.',
  },
  'pool-bound': {
    key: 'pool-bound',
    kind: 'diagnostic',
    rps: 1000,
    split: 'holdout',
    regionRole: 'primary',
    workload: { script: 'diagnostics.js', envName: 'DIAGNOSTIC', envValue: 'pool-bound' },
    expectedPoolSize: 250,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description: '1000 RPS diagnostic expecting APP_POOL_SIZE=250.',
  },
  'app-bound': {
    key: 'app-bound',
    kind: 'diagnostic',
    rps: 1000,
    split: 'holdout',
    regionRole: 'primary',
    workload: { script: 'diagnostics.js', envName: 'DIAGNOSTIC', envValue: 'app-bound' },
    expectedPoolSize: 40,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description:
      '1000 RPS diagnostic expecting APP_POOL_SIZE=40. Re-apply terraform with app_pool_size=40 first. Will not run against the default 250-pool topology.',
  },
  'cpu-only': {
    key: 'cpu-only',
    kind: 'diagnostic',
    rps: 1000,
    split: 'holdout',
    regionRole: 'primary',
    workload: { script: 'diagnostics.js', envName: 'DIAGNOSTIC', envValue: 'cpu-only' },
    expectedPoolSize: null,
    completeness: 'collected',
    requiresCompleteCollect: true,
    aliasOf: null,
    description:
      '1000 RPS diagnostic hitting GET /api/cpu-spin only. Requires complete per-node, CloudWatch, and k6 evidence.',
  },
  'later-day': {
    key: 'later-day',
    kind: 'holdout',
    rps: 100,
    split: 'holdout',
    regionRole: 'primary',
    workload: { script: 'scenarios.js', envName: 'SCENARIO', envValue: 'later-day' },
    expectedPoolSize: 250,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    calendarConstraint: 'later-utc-day-than-fit',
    description:
      'Later-day holdout. Distinct scenario key and k6 SCENARIO=later-day. Setup fails unless the current UTC calendar day is strictly after the fit campaign date. Not a rename of normal.',
  },
  'second-region': {
    key: 'second-region',
    kind: 'holdout',
    rps: 100,
    split: 'holdout',
    regionRole: 'second',
    requiredRegion: SECOND_REGION,
    forbiddenRegion: PRIMARY_REGION,
    workload: { script: 'scenarios.js', envName: 'SCENARIO', envValue: 'second-region' },
    expectedPoolSize: 250,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    description:
      'Second-region holdout in us-west-2. Distinct scenario key and k6 SCENARIO=second-region. Setup fails if Terraform region is us-east-1. Not a rename of the primary-region run.',
  },
  'typical-fit-20': typicalScenario('typical-fit-20', 20, 'fit', 'rung', false),
  'typical-fit-100': typicalScenario('typical-fit-100', 100, 'fit', 'rung', false),
  'typical-fit-200': typicalScenario('typical-fit-200', 200, 'fit', 'rung', false),
  'typical-holdout-300': typicalScenario('typical-holdout-300', 300, 'holdout', 'holdout', false),
  'typical-saturation-500': typicalScenario('typical-saturation-500', 500, 'holdout', 'diagnostic', true),
  'typical-later-day': typicalStabilityHoldout('typical-later-day', 100, {
    regionRole: 'primary',
    requiredRegion: TYPICAL_REGION,
    calendarConstraint: 'later-utc-day-than-fit',
    description:
      `Typical-profile later-day holdout at 100 total RPS. Same load/typical.js mix as typical-fit-100. Requires app_profile=typical, app_workers=2, pool 250, and Terraform region ${TYPICAL_REGION}. Setup fails unless the current UTC calendar day is strictly after the fit campaign date (CWM_FIT_CAMPAIGN_DATE or adapter state). Not a rename of typical-fit-100 and not the lean later-day key.`,
  }),
  'typical-later-day-300': typicalStabilityHoldout('typical-later-day-300', 300, {
    regionRole: 'primary',
    requiredRegion: TYPICAL_REGION,
    calendarConstraint: 'later-utc-day-than-fit',
    description:
      `Typical-profile later-day holdout at 300 total RPS. Same load/typical.js mix as typical-holdout-300. Requires app_profile=typical, app_workers=2, pool 250, and Terraform region ${TYPICAL_REGION}. Setup fails unless the current UTC calendar day is strictly after the fit campaign date (CWM_FIT_CAMPAIGN_DATE or adapter state). Not a rename of typical-holdout-300 and not the lean later-day key.`,
  }),
  'typical-second-region': typicalStabilityHoldout('typical-second-region', 100, {
    regionRole: 'second',
    requiredRegion: SECOND_REGION,
    forbiddenRegion: TYPICAL_REGION,
    description:
      `Typical-profile second-region holdout at 100 total RPS in ${SECOND_REGION}. Same load/typical.js mix as typical-fit-100. Requires app_profile=typical, app_workers=2, and pool 250. Setup fails unless Terraform region is ${SECOND_REGION}. Other typical keys stay locked to ${TYPICAL_REGION}. Not a rename of the ${TYPICAL_REGION} typical apply and not the lean second-region key.`,
  }),
  'typical-second-region-300': typicalStabilityHoldout('typical-second-region-300', 300, {
    regionRole: 'second',
    requiredRegion: SECOND_REGION,
    forbiddenRegion: TYPICAL_REGION,
    description:
      `Typical-profile second-region holdout at 300 total RPS in ${SECOND_REGION}. Same load/typical.js mix as typical-holdout-300. Requires app_profile=typical, app_workers=2, and pool 250. Setup fails unless Terraform region is ${SECOND_REGION}. Other typical keys, including typical-holdout-300, stay locked to ${TYPICAL_REGION}. Not a rename of the ${TYPICAL_REGION} typical apply and not the lean second-region key.`,
  }),
  'typical-scale-1x-100': typicalScaleScenario('typical-scale-1x-100', 1, 100),
  'typical-scale-1x-200': typicalScaleScenario('typical-scale-1x-200', 1, 200),
  'typical-scale-1x-300': typicalScaleScenario('typical-scale-1x-300', 1, 300),
  'typical-scale-2x-100': typicalScaleScenario('typical-scale-2x-100', 2, 100),
  'typical-scale-2x-200': typicalScaleScenario('typical-scale-2x-200', 2, 200),
  'typical-scale-2x-300': typicalScaleScenario('typical-scale-2x-300', 2, 300),
  'typical-scale-3x-100': typicalScaleScenario('typical-scale-3x-100', 3, 100),
  'typical-scale-3x-200': typicalScaleScenario('typical-scale-3x-200', 3, 200),
  'typical-scale-3x-300': typicalScaleScenario('typical-scale-3x-300', 3, 300),
  'typical-p95-1x-300': typicalP95Scenario('typical-p95-1x-300', 1, 300),
  'typical-p95-1x-200': typicalP95Scenario('typical-p95-1x-200', 1, 200),
  'typical-p95-1x-100': typicalP95Scenario('typical-p95-1x-100', 1, 100),
  'typical-p95-2x-300': typicalP95Scenario('typical-p95-2x-300', 2, 300),
  'typical-p95-2x-200': typicalP95Scenario('typical-p95-2x-200', 2, 200),
  'typical-p95-2x-100': typicalP95Scenario('typical-p95-2x-100', 2, 100),
  'typical-p95-3x-300': typicalP95Scenario('typical-p95-3x-300', 3, 300),
  'typical-p95-3x-200': typicalP95Scenario('typical-p95-3x-200', 3, 200),
  'typical-p95-3x-100': typicalP95Scenario('typical-p95-3x-100', 3, 100),
  'typical-dbsat-2x-300': typicalDbsatScenario('typical-dbsat-2x-300', 2, 300),
  'typical-dbsat-2x-500': typicalDbsatScenario('typical-dbsat-2x-500', 2, 500),
  'typical-dbsat-2x-700': typicalDbsatScenario('typical-dbsat-2x-700', 2, 700),
  'typical-dbsat-2x-900': typicalDbsatScenario('typical-dbsat-2x-900', 2, 900),
  'typical-dbsat-2x-1100': typicalDbsatScenario('typical-dbsat-2x-1100', 2, 1100),
  'typical-dbsat-2x-1300': typicalDbsatScenario('typical-dbsat-2x-1300', 2, 1300),
  'typical-dbsat-2x-1500': typicalDbsatScenario('typical-dbsat-2x-1500', 2, 1500),
  'typical-dbsat-3x-300': typicalDbsatScenario('typical-dbsat-3x-300', 3, 300),
  'typical-dbsat-3x-500': typicalDbsatScenario('typical-dbsat-3x-500', 3, 500),
  'typical-dbsat-3x-700': typicalDbsatScenario('typical-dbsat-3x-700', 3, 700),
  'typical-dbsat-3x-900': typicalDbsatScenario('typical-dbsat-3x-900', 3, 900),
  'typical-dbsat-3x-1100': typicalDbsatScenario('typical-dbsat-3x-1100', 3, 1100),
  'typical-dbsat-3x-1300': typicalDbsatScenario('typical-dbsat-3x-1300', 3, 1300),
  'typical-dbsat-3x-1500': typicalDbsatScenario('typical-dbsat-3x-1500', 3, 1500),
  'typical-dbsat-4x-300': typicalDbsatScenario('typical-dbsat-4x-300', 4, 300),
  'typical-dbsat-4x-500': typicalDbsatScenario('typical-dbsat-4x-500', 4, 500),
  'typical-dbsat-4x-700': typicalDbsatScenario('typical-dbsat-4x-700', 4, 700),
  'typical-dbsat-4x-900': typicalDbsatScenario('typical-dbsat-4x-900', 4, 900),
  'typical-dbsat-4x-1100': typicalDbsatScenario('typical-dbsat-4x-1100', 4, 1100),
  'typical-dbsat-4x-1300': typicalDbsatScenario('typical-dbsat-4x-1300', 4, 1300),
  'typical-dbsat-4x-1500': typicalDbsatScenario('typical-dbsat-4x-1500', 4, 1500),
  'gcp-fit-200': gcpFitScenario('gcp-fit-200', 200),
  'gcp-fit-400': gcpFitScenario('gcp-fit-400', 400),
  'gcp-fit-600': gcpFitScenario('gcp-fit-600', 600),
  'gcp-holdout-300': gcpHoldoutScenario('gcp-holdout-300', 300),
  'gcp-holdout-400': gcpHoldoutScenario('gcp-holdout-400', 400),
  'gcp-holdout-500': gcpHoldoutScenario('gcp-holdout-500', 500),
  'oci-holdout-10': ociHoldoutScenario('oci-holdout-10', 10),
  'oci-holdout-100': ociHoldoutScenario('oci-holdout-100', 100),
  'oci-holdout-500': ociHoldoutScenario('oci-holdout-500', 500),
  'oci-holdout-1000': ociHoldoutScenario('oci-holdout-1000', 1000),
  'k3s-burst-fit-10': k3sBurstScenario('k3s-burst-fit-10', 10, 'fit'),
  'k3s-burst-fit-20': k3sBurstScenario('k3s-burst-fit-20', 20, 'fit'),
  'k3s-burst-fit-40': k3sBurstScenario('k3s-burst-fit-40', 40, 'fit'),
  'k3s-burst-holdout-30': k3sBurstScenario('k3s-burst-holdout-30', 30, 'holdout'),
  'k3s-burst-holdout-50': k3sBurstScenario('k3s-burst-holdout-50', 50, 'holdout'),
  'k3s-burst-holdout-25': k3sBurstScenario('k3s-burst-holdout-25', 25, 'holdout', 'k3s-burst-holdout-v2'),
  'k3s-burst-holdout-45': k3sBurstScenario('k3s-burst-holdout-45', 45, 'holdout', 'k3s-burst-holdout-v2'),
  'k3s-burst-holdout-60': k3sBurstScenario('k3s-burst-holdout-60', 60, 'holdout', 'k3s-burst-holdout-v2'),
  'k3s-burst-holdout-15': k3sBurstScenario('k3s-burst-holdout-15', 15, 'holdout', 'k3s-burst-holdout-v3'),
  'k3s-burst-holdout-35': k3sBurstScenario('k3s-burst-holdout-35', 35, 'holdout', 'k3s-burst-holdout-v3'),
  'k3s-burst-holdout-55': k3sBurstScenario('k3s-burst-holdout-55', 55, 'holdout', 'k3s-burst-holdout-v3'),
  'k3s-mem-burst-fit-10': k3sBurstScenario('k3s-mem-burst-fit-10', 10, 'fit', 'k3s-mem-burst-fit-v1'),
  'k3s-mem-burst-fit-25': k3sBurstScenario('k3s-mem-burst-fit-25', 25, 'fit', 'k3s-mem-burst-fit-v1'),
  'k3s-mem-burst-fit-45': k3sBurstScenario('k3s-mem-burst-fit-45', 45, 'fit', 'k3s-mem-burst-fit-v1'),
  'k3s-mem-burst-holdout-20': k3sBurstScenario('k3s-mem-burst-holdout-20', 20, 'holdout', 'k3s-mem-burst-holdout-v1'),
  'k3s-mem-burst-holdout-35': k3sBurstScenario('k3s-mem-burst-holdout-35', 35, 'holdout', 'k3s-mem-burst-holdout-v1'),
  'k3s-mem-burst-holdout-55': k3sBurstScenario('k3s-mem-burst-holdout-55', 55, 'holdout', 'k3s-mem-burst-holdout-v1'),
  'k3s-mem-burst-holdout-v2-15': k3sBurstScenario('k3s-mem-burst-holdout-v2-15', 15, 'holdout', 'k3s-mem-burst-holdout-v2'),
  'k3s-mem-burst-holdout-v2-30': k3sBurstScenario('k3s-mem-burst-holdout-v2-30', 30, 'holdout', 'k3s-mem-burst-holdout-v2'),
  'k3s-mem-burst-holdout-v2-55': k3sBurstScenario('k3s-mem-burst-holdout-v2-55', 55, 'holdout', 'k3s-mem-burst-holdout-v2'),
  'k8s-footprint-wave1': {
    key: 'k8s-footprint-wave1',
    kind: 'measurement',
    rps: null,
    split: 'measurement',
    cloud: 'gcp',
    harness: 'gcp-k3s',
    harnessRequired: 'gcp-k3s',
    footprintMode: true,
    campaign: 'k8s-footprint-wave1',
    regionRole: 'primary',
    requiredRegion: K3S_BURST_REGION,
    machineTypes: ['e2-standard-2'],
    workload: { script: 'footprint-k8s-wave1/driver/litellm-loaded.js', envName: 'SCENARIO', envValue: 'k8s-footprint-wave1' },
    expectedPoolSize: null,
    expectedProfile: null,
    expectedWorkers: null,
    expectedAppCount: null,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: null,
    enforceLadder: false,
    recordMeasurementSha: true,
    stages: ['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded'],
    settleSeconds: 300,
    windowSeconds: 600,
    warmupSeconds: 60,
    description:
      'k8s-footprint-wave1 runtime footprint measurement (adapter 1.17.0): one fresh e2-standard-2 node from ' +
      'terraform/gcp-k3s with footprint_mode = true plus one driver VM in us-central1. One run per apply drives five ' +
      'stages in order: bare-os, stock-k3s, argo-cd, litellm-idle, litellm-loaded. Each stage settles 300s and is ' +
      'sampled for 600s at 1 Hz. Apply id k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD. Collect returns stage ' +
      'measurements and component deltas only, never scores.',
  },
  'k8s-footprint-wave2': {
    key: 'k8s-footprint-wave2',
    kind: 'measurement',
    rps: null,
    split: 'measurement',
    cloud: 'gcp',
    harness: 'gcp-k3s',
    harnessRequired: 'gcp-k3s',
    footprintMode: true,
    campaign: 'k8s-footprint-wave2',
    regionRole: 'primary',
    requiredRegion: K3S_BURST_REGION,
    machineTypes: ['e2-standard-2'],
    workload: { script: 'footprint-k8s-wave2/driver/http-load.js', envName: 'SCENARIO', envValue: 'k8s-footprint-wave2' },
    expectedPoolSize: null,
    expectedProfile: null,
    expectedWorkers: null,
    expectedAppCount: null,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: null,
    enforceLadder: false,
    recordMeasurementSha: true,
    stages: ['bare-os', 'stock-k3s', 'postgres-idle', 'postgres-loaded', 'redis-idle', 'redis-loaded', 'mongo-idle', 'mongo-loaded', 'prometheus-idle', 'prometheus-loaded', 'grafana-idle', 'grafana-loaded', 'ollama-idle', 'ollama-loaded'],
    settleSeconds: 300,
    windowSeconds: 600,
    warmupSeconds: 60,
    description:
      'k8s-footprint-wave2 runtime footprint measurement (adapter 1.18.0): one fresh e2-standard-2 node from ' +
      'terraform/gcp-k3s with footprint_mode = true plus one driver VM in us-central1. One run per apply measures ' +
      'bare-os and stock-k3s, then postgres, redis, mongo, prometheus, grafana and ollama one at a time, each idle ' +
      '(300s settle, 600s window) and loaded (60s warm-up, 600s window) at 1 Hz. Apply id ' +
      'k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD. Collect returns per-image measurements only, never scores.',
  },
  'k8s-footprint-litellm-refresh': {
    key: 'k8s-footprint-litellm-refresh',
    kind: 'measurement',
    rps: null,
    split: 'measurement',
    cloud: 'gcp',
    harness: 'gcp-k3s',
    harnessRequired: 'gcp-k3s',
    footprintMode: true,
    campaign: 'k8s-footprint-litellm-refresh',
    regionRole: 'primary',
    requiredRegion: K3S_BURST_REGION,
    machineTypes: ['e2-standard-2'],
    workload: { script: 'footprint-k8s-wave1/driver/litellm-loaded.js', envName: 'SCENARIO', envValue: 'k8s-footprint-litellm-refresh' },
    expectedPoolSize: null,
    expectedProfile: null,
    expectedWorkers: null,
    expectedAppCount: null,
    completeness: 'optional',
    requiresCompleteCollect: false,
    aliasOf: null,
    ladder: null,
    enforceLadder: false,
    recordMeasurementSha: true,
    stages: ['bare-os', 'stock-k3s', 'argo-cd', 'litellm-idle', 'litellm-loaded'],
    settleSeconds: 300,
    windowSeconds: 600,
    warmupSeconds: 60,
    description:
      'k8s-footprint-litellm-refresh runtime footprint measurement (adapter 1.19.0): the unchanged ' +
      'k8s-footprint-wave1 protocol (bare-os, stock-k3s, argo-cd, litellm-idle, litellm-loaded; 300s settle, ' +
      '600s window at 1 Hz, 60s loaded warm-up) on one fresh e2-standard-2 node from terraform/gcp-k3s with ' +
      'footprint_mode = true plus one driver VM in us-central1, with the LiteLLM image given as an input ' +
      '(CWM_LITELLM_VERSION, CWM_LITELLM_INDEX_DIGEST, CWM_LITELLM_AMD64_DIGEST). Apply id ' +
      'k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD. Collect returns stage measurements and component ' +
      'deltas only, never scores.',
  },
};

export function scenariosRequiringCompleteCollect() {
  return SCENARIO_KEYS.filter((key) => DEFINITIONS[key].requiresCompleteCollect);
}

export function listScenarioKeys() {
  return [...SCENARIO_KEYS];
}

export function getScenario(key) {
  if (!Object.prototype.hasOwnProperty.call(DEFINITIONS, key)) {
    const err = new Error(`unknown scenario: ${key}`);
    err.code = 'UNKNOWN_SCENARIO';
    throw err;
  }
  return { ...DEFINITIONS[key], workload: { ...DEFINITIONS[key].workload } };
}

export function scenarioCatalog() {
  return SCENARIO_KEYS.map((key) => getScenario(key));
}

export function isFitScenario(key) {
  const spec = getScenario(key);
  return spec.split === 'fit';
}

export function assertNotAliased(spec) {
  if (spec.aliasOf) {
    const err = new Error(
      `scenario ${spec.key} is aliased to ${spec.aliasOf}; the worker rejects incomplete scenario support`
    );
    err.code = 'ALIASED_SCENARIO';
    throw err;
  }
  if (spec.key === 'later-day' && spec.workload.envValue === 'normal') {
    const err = new Error('later-day must not execute as SCENARIO=normal');
    err.code = 'ALIASED_SCENARIO';
    throw err;
  }
  if (spec.key === 'second-region' && spec.workload.envValue === 'normal') {
    const err = new Error('second-region must not execute as SCENARIO=normal');
    err.code = 'ALIASED_SCENARIO';
    throw err;
  }
  const typicalOwnKey =
    spec.expectedProfile === 'typical' &&
    (spec.calendarConstraint === 'later-utc-day-than-fit' ||
      spec.regionRole === 'second' ||
      spec.expectedAppCount != null);
  if (
    typicalOwnKey &&
    (spec.workload.script !== 'typical.js' || spec.workload.envValue !== spec.key)
  ) {
    const err = new Error(
      `${spec.key} must execute load/typical.js with SCENARIO=${spec.key}, not an alias of a same-day typical rung or the lean holdout script`
    );
    err.code = 'ALIASED_SCENARIO';
    throw err;
  }
}

export function utcDateString(date) {
  return date.toISOString().slice(0, 10);
}

export function assertLaterDay(spec, now, fitDateUtc) {
  if (spec.calendarConstraint !== 'later-utc-day-than-fit') return;
  if (!fitDateUtc) {
    const err = new Error(
      spec.key === 'later-day'
        ? 'later-day requires a fit campaign UTC date (run a fit scenario first, or the worker must persist one). Refusing to alias normal on the same day.'
        : `${spec.key} requires a fit campaign UTC date (CWM_FIT_CAMPAIGN_DATE or adapter state). Refusing to run it on the fit campaign day.`
    );
    err.code = 'LATER_DAY_CONSTRAINT';
    throw err;
  }
  const today = utcDateString(now);
  if (!(today > fitDateUtc)) {
    const err = new Error(
      spec.key === 'later-day'
        ? `later-day holdout requires a later UTC calendar day than the fit campaign (${fitDateUtc}); today is ${today}. Not running as normal.`
        : `${spec.key} requires a later UTC calendar day than the fit campaign (${fitDateUtc}); today is ${today}. Not running as the same-day typical rung.`
    );
    err.code = 'LATER_DAY_CONSTRAINT';
    throw err;
  }
}

export function assertSecondRegion(spec, region) {
  if (spec.regionRole !== 'second') return;
  const required = spec.requiredRegion || SECOND_REGION;
  const forbidden = spec.forbiddenRegion || PRIMARY_REGION;
  if (!region) {
    const err = new Error(
      spec.key === 'second-region'
        ? `second-region requires Terraform region ${required}; no region was resolved. Not aliasing the primary-region run.`
        : `${spec.key} requires Terraform region ${required}; no region was resolved. Not aliasing the primary-region typical apply.`
    );
    err.code = 'SECOND_REGION_CONSTRAINT';
    throw err;
  }
  if (region === forbidden) {
    const err = new Error(
      spec.key === 'second-region'
        ? `second-region must run in ${required}, not primary region ${region}. This is not a rename of the us-east-1 run.`
        : `${spec.key} must run in ${required}, not ${region}. This is not a rename of the ${forbidden} typical apply.`
    );
    err.code = 'SECOND_REGION_CONSTRAINT';
    throw err;
  }
  if (region !== required) {
    const err = new Error(
      spec.key === 'second-region'
        ? `second-region holdout is documented as ${required}; Terraform region is ${region}`
        : `${spec.key} holdout is documented as ${required}; Terraform region is ${region}`
    );
    err.code = 'SECOND_REGION_CONSTRAINT';
    throw err;
  }
}

export function assertExpectedPool(spec, poolSize) {
  if (spec.expectedPoolSize == null) return;
  if (Number(poolSize) !== spec.expectedPoolSize) {
    const err = new Error(
      `scenario ${spec.key} expects APP_POOL_SIZE=${spec.expectedPoolSize}; /api/meta reported ${poolSize}. Re-apply terraform; do not pretend the other pool topology produced this run.`
    );
    err.code = 'POOL_MISMATCH';
    throw err;
  }
}

export function reportedProfile(meta) {
  if (meta && typeof meta.profile === 'string' && meta.profile.length > 0) return meta.profile;
  return 'lean';
}

export function reportedWorkers(meta) {
  if (meta && meta.workers != null && meta.workers !== '') {
    const workers = Number(meta.workers);
    if (Number.isFinite(workers)) return workers;
  }
  return 1;
}

export function assertExpectedProfile(spec, meta) {
  const expectedProfile = spec.expectedProfile || 'lean';
  const expectedWorkers = spec.expectedWorkers == null ? 1 : spec.expectedWorkers;
  const profile = reportedProfile(meta);
  const workers = reportedWorkers(meta);
  if (profile !== expectedProfile || workers !== expectedWorkers) {
    const err = new Error(
      `scenario ${spec.key} expects profile ${expectedProfile} with ${expectedWorkers} worker(s); ` +
        `/api/meta reported profile ${profile} with ${workers} worker(s). ` +
        'Refusing to run a lean scenario on a typical stack or a typical scenario on a lean stack.'
    );
    err.code = 'PROFILE_MISMATCH';
    throw err;
  }
}

export function assertExpectedAppCount(spec, outputs) {
  if (spec.expectedAppCount == null) return;
  const expected = Number(spec.expectedAppCount);
  const ids = outputs && Array.isArray(outputs.appInstanceIds) ? outputs.appInstanceIds : [];
  const topology = outputs && outputs.topology ? outputs.topology : {};
  const declared = topology.app_count;
  const declaredMissing = declared == null || declared === '';
  const declaredNum = declaredMissing ? NaN : Number(declared);
  if (spec.cloud === 'gcp') {
    if (declaredNum !== expected) {
      const err = new Error(
        `scenario ${spec.key} expects ${expected} app server(s); ` +
          `topology.app_count=${declaredMissing ? 'unset' : declared}. ` +
          'MIG membership is read from Cloud Monitoring, not from a terraform instance list.',
      );
      err.code = 'APP_COUNT_MISMATCH';
      throw err;
    }
    return;
  }
  if (ids.length !== expected || declaredNum !== expected) {
    const err = new Error(
      `scenario ${spec.key} expects ${expected} app server(s); ` +
        `terraform reported ${ids.length} app instance id(s) and topology.app_count=${
          declaredMissing ? 'unset' : declared
        }. Refusing to label this stack with that key.`
    );
    err.code = 'APP_COUNT_MISMATCH';
    throw err;
  }
}

export function assertTypicalRegion(spec, region) {
  if (spec.expectedProfile !== 'typical') return;
  const required = spec.requiredRegion || TYPICAL_REGION;
  if (region !== required) {
    const err = new Error(
      `scenario ${spec.key} requires Terraform region ${required}; resolved region is ${region || 'unset'}.`
    );
    err.code = 'TYPICAL_REGION_CONSTRAINT';
    throw err;
  }
}
