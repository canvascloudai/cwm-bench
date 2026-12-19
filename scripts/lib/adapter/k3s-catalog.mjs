/**
 * k3s-burst-fit-v1 / k3s-burst-holdout-v1 / k3s-burst-holdout-v2 /
 * k3s-burst-holdout-v3 catalog constants (adapter 1.10.0+).
 *
 * Frozen catalog constants for a single-node K3s control plane under
 * queued-job bursts on GCP e2 machines in us-central1. The ladder variable is
 * the burst size N (jobs queued at once), not a request rate. The scenario
 * `rps` field carries N only so the shared ladder-order check
 * (ladder.mjs) can enforce the ascending order; it is never a rate.
 *
 * Adapter 1.10.0 registered the keys, ladders, region, arms and apply-id rule.
 * Adapter 1.11.0 adds the harness (k3s-burst.mjs: K3s-ready gate, baseline
 * gate, rung timing, raw k6 and guest-sample retrieval, run-k3s collect). The
 * measurement pin is the merge commit of that harness pull request, recorded
 * in each campaign's PIN.md.
 */

export const K3S_BURST_REGION = 'us-central1';
/** Stockout order for the single zone used by an apply (both VMs share it). */
export const K3S_BURST_ZONE_ORDER = Object.freeze(['us-central1-c', 'us-central1-a', 'us-central1-f']);
export const K3S_BURST_FIT_LADDER = Object.freeze([10, 20, 40]);
export const K3S_BURST_HOLDOUT_LADDER = Object.freeze([30, 50]);
/** k3s-burst-holdout-v2: ascending 25 -> 45 -> 60; rung 3 (N = 60) is the scored rung. */
export const K3S_BURST_HOLDOUT_V2_LADDER = Object.freeze([25, 45, 60]);
/** k3s-burst-holdout-v3: ascending 15 -> 35 -> 55; rung 3 (N = 55) is the scored rung. */
export const K3S_BURST_HOLDOUT_V3_LADDER = Object.freeze([15, 35, 55]);
/** Arm token in the apply id -> machine type under test. Nothing else differs between arms. */
export const K3S_BURST_ARMS = Object.freeze({ med: 'e2-medium', std2: 'e2-standard-2' });
export const K3S_BURST_REPS = 3;
export const K3S_BURST_SPEND_CAP_USD = 25;
export const K3S_BURST_MAX_REPLACEMENTS = 3;
/** Rung timing: probe-only baseline, burst at t0, scored window, fixed recovery window. */
export const K3S_BURST_BASELINE_S = 120;
export const K3S_BURST_SCORED_S = 600;
export const K3S_BURST_RECOVERY_S = 600;

/**
 * Apply id: k3s-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD, and
 * k3s-burst-holdout-v2-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD (adapter 1.12.0), and
 * k3s-burst-holdout-v3-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD (adapter 1.13.0).
 * The optional letter counts whole-apply replacements for that rep and arm
 * (a = first). YYYYMMDD is the UTC date of the apply. There is no fit-v2.
 */
export const K3S_BURST_TEST_ID_RE = /^k3s-burst-(fit-v1|holdout-v1|holdout-v2|holdout-v3)-r([123])-(med|std2)([a-c]?)-(\d{8})$/;

export function parseK3sBurstTestId(testId) {
  const match = K3S_BURST_TEST_ID_RE.exec(String(testId || ''));
  if (!match) return null;
  const [, campaignSuffix, rep, arm, replacement, stamp] = match;
  const date = new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}T00:00:00Z`);
  const validDate = Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10).replaceAll('-', '') === stamp;
  if (!validDate) return null;
  return {
    campaign: `k3s-burst-${campaignSuffix}`,
    split: campaignSuffix.startsWith('fit') ? 'fit' : 'holdout',
    rep: Number(rep),
    arm,
    machineType: K3S_BURST_ARMS[arm],
    replacement: replacement || null,
    stamp,
  };
}

export function assertK3sBurstTestId(spec, testId) {
  if (spec.harness !== 'gcp-k3s') return null;
  const parsed = parseK3sBurstTestId(testId);
  // The id must name the scenario's own campaign, so a fit, holdout-v1,
  // holdout-v2 or holdout-v3 id is refused on another campaign's key
  // (TEST_ID_MISMATCH).
  if (!parsed || parsed.campaign !== spec.campaign) {
    const version = spec.campaign.slice(spec.campaign.lastIndexOf('-') + 1);
    const err = new Error(
      `scenario ${spec.key} requires test id k3s-burst-${spec.split}-${version}-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD; got ${testId || 'unset'}`,
    );
    err.code = 'TEST_ID_MISMATCH';
    throw err;
  }
  return parsed;
}
