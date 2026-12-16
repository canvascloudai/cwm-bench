/**
 * k3s-burst-fit-v1 / k3s-burst-holdout-v1 catalog wiring (adapter 1.10.0).
 *
 * Frozen catalog constants for a single-node K3s control plane under
 * queued-job bursts on GCP e2 machines in us-central1. The ladder variable is
 * the burst size N (jobs queued at once), not a request rate. The scenario
 * `rps` field carries N only so the shared ladder-order check
 * (ladder.mjs) can enforce the ascending order; it is never a rate.
 *
 * Adapter 1.10.0 registers the keys, ladders, region, arms and apply-id rule
 * only. Run and collect refuse every k3s-burst key with
 * K3S_HARNESS_NOT_PINNED before any cloud call. The measurement pin is the
 * merge commit of the follow-up harness pull request (run/collect, guest
 * sampler collector, run-k3s schema), recorded in each campaign's PIN.md.
 */

export const K3S_BURST_REGION = 'us-central1';
/** Stockout order for the single zone used by an apply (both VMs share it). */
export const K3S_BURST_ZONE_ORDER = Object.freeze(['us-central1-c', 'us-central1-a', 'us-central1-f']);
export const K3S_BURST_FIT_LADDER = Object.freeze([10, 20, 40]);
export const K3S_BURST_HOLDOUT_LADDER = Object.freeze([30, 50]);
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
 * Apply id: k3s-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD.
 * The optional letter counts whole-apply replacements for that rep and arm
 * (a = first). YYYYMMDD is the UTC date of the apply.
 */
export const K3S_BURST_TEST_ID_RE = /^k3s-burst-(fit|holdout)-v1-r([123])-(med|std2)([a-c]?)-(\d{8})$/;

export function parseK3sBurstTestId(testId) {
  const match = K3S_BURST_TEST_ID_RE.exec(String(testId || ''));
  if (!match) return null;
  const [, split, rep, arm, replacement, stamp] = match;
  const date = new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}T00:00:00Z`);
  const validDate = Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10).replaceAll('-', '') === stamp;
  if (!validDate) return null;
  return {
    campaign: `k3s-burst-${split}-v1`,
    split,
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
  if (!parsed || parsed.split !== spec.split) {
    const err = new Error(
      `scenario ${spec.key} requires test id k3s-burst-${spec.split}-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD; got ${testId || 'unset'}`,
    );
    err.code = 'TEST_ID_MISMATCH';
    throw err;
  }
  return parsed;
}

export function refuseK3sUntilHarnessPinned(spec) {
  const err = new Error(
    `scenario ${spec.key} is registered for ${spec.campaign}, but this adapter has no K3s harness. ` +
      'Do not apply. The measurement pin moves to the K3s harness merge commit in a follow-up pull request ' +
      `(typical/${spec.campaign}/PREREGISTRATION.md, "Measurement pin").`,
  );
  err.code = 'K3S_HARNESS_NOT_PINNED';
  throw err;
}
