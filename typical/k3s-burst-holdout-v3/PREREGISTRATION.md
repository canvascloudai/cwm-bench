# k3s-burst-holdout-v3

This directory is the **third holdout** for the K3s-burst campaigns: a single-node K3s control plane under queued-job bursts on GCP e2 machines. It tests a **v3 fit** at **burst sizes that no k3s-burst campaign has measured** (N = 15, 35 and 55).

The goal is the same as the earlier campaigns': predict **operational failure** (when the box falls over under a burst), not cost. Cost is not scored.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin**. A branch name is not a pin. **No apply is allowed on this pull request's merge commit. This campaign does not start until the v3 engine fit is merged, the after-fit predictions are frozen, and this directory's PIN.md is merged.**

## Provenance and fit data

- Fit data for the v3 fit: the 48 valid reps of **k3s-burst-fit-v1/fit-20261217** (N = 10, 20, 40; 18 reps), **k3s-burst-holdout-v1/holdout-20261218** (N = 30, 50; 12 reps) and **k3s-burst-holdout-v2/holdout-20261219** (N = 25, 45, 60; 18 reps), on both arms (e2-medium and e2-standard-2). The holdout-v1 and holdout-v2 reps were scored as holdout results when they were published; they become fit data only for this later v3 fit, and the published holdout results are not changed.
- k3s-burst-holdout-v2 did not pass: of its 6 scored relative metric-cells at N = 60, 4 passed and 2 failed (probe p95 on both arms). Node memory, pod memory and the probe failure rate passed on both arms, and the restart prediction was a hit on both arms.
- Test data for this holdout: only the reps of this campaign, at N = 15, 35 and 55, none of which has been measured before. Nothing measured in this campaign is used to refit.

### What the 48 prior reps showed (disclosed before any v3 run)

1. **Probe p95 is dominated by a few slow successful probes around the restart, and swings widely between reps.** Probe p95 is the nearest-rank 95th percentile of successful probes in the scored window (about 57 successes in a restart rep), which is the 3rd slowest success. When 1 to 3 probes sent before the restart succeed slowly (about 100 ms to 2.4 s) instead of failing with 503, p95 jumps by 10x to 50x. Across the 48 reps, probe p95 ranged from 3.8 ms to 463.3 ms. **Probe p50** (the nearest-rank median of the successful probes in the scored window, `probe.scored.okP50Ms` in every collect) stayed between **2.71 ms and 4.29 ms** in all 48 reps. **This holdout therefore scores probe p50 as its probe latency metric, and publishes probe p95 as measured, informational and unscored.** Probe p50 is already recorded by the unchanged collector; no measurement code changes.
2. **Node memory peaks: short guest-OS memory bursts tied to VM uptime.** As described in ../k3s-burst-holdout-v2/PREREGISTRATION.md, short rises in guest memory used appear at about the same VM uptime on different applies: on **e2-standard-2** at about **10.8 minutes after apply start** (inside rung 1), and on **e2-medium** at about **37.6–39.9 minutes after apply start** (inside rung 2). Rung 3 of the 3-rung ladders (about 63–76 minutes after apply start) had no such burst inside its scored window in 11 of the 12 rung-3 applies so far (fit-v1 N = 40 and holdout-v2 N = 60, both arms). The one exception is **e2-medium N = 60 r3 in holdout-v2**, which peaked at 69.13% at 65.5 minutes after apply start; its 3-rep mean (59.09%) still passed. The official node memory metric is unchanged: it is still the peak over the scored window, bursts included. The v3 fit predicts the flat level, so a **rare rung-3 guest-OS memory burst on e2-medium** could raise the measured peak and could fail that cell. That is a small residual risk of this holdout, disclosed here.
3. **Pod memory: one outlier rep.** Pod memory peaked at 14.6% to 19.7% of the 2 GiB limit in 47 of the 48 reps. In one rep (e2-standard-2, N = 25 r3 in holdout-v2, an unscored rung) it peaked at 35.4% (724 MiB): the liveness kill was recorded 22.7 s after the burst, but the container's memory kept rising until about 34 s, so the peak continued to grow after the kill decision. If such a **rare pod-kill-delay outlier** lands on the scored rung, the pod memory cell can miss. That is a small residual risk of this holdout, disclosed here.

## What is shared with the earlier campaigns

These are **identical** to ../k3s-burst-fit-v1/PREREGISTRATION.md, ../k3s-burst-holdout-v1/PREREGISTRATION.md and ../k3s-burst-holdout-v2/PREREGISTRATION.md and are not restated, so they cannot drift:

- **Topology** (terraform/gcp-k3s, us-central1, one zone for both VMs with c → a → f stockout rotation, arms e2-medium and e2-standard-2, driver e2-standard-2, pinned K3s, Traefik in the path, no load balancer, no database).
- **Workload**: app-k3s-burst/ and the frozen workload.json (job constants, pod spec, probe interval and timeout).
- **Burst and status probe** (load/k3s-burst.js), **rung timing** (120 s baseline, 600 s scored window, 600 s fixed recovery), the **baseline gate** between rungs, and the **metrics**.
- **Scoring**: the section "Scoring (fixed here for both k3s-burst campaigns)", including 3 reps per rung scored against the **mean of the 3 reps**, per-rep scores and spread as secondary, the relative bands (pass ≤ 20%, marginal > 20% and ≤ 35%, fail > 35%), the absolute tolerances, the OOM/restart hit rule, and **no composite score**. The only scoring change in this holdout is that probe p50 takes the place of probe p95 as the scored probe latency metric (see **Scoring and pass rule**).
- **Who scores**: the runner returns raw collects and archives without scoring; Grok Bot runs the committed scorer scripts/k3s_burst_score.py and redaction_scan.sh.
- **Replacement, stockouts, control connection, cleanup, rules and privacy.**

This pull request changes none of those files. scripts/lib/adapter/k3s_metrics.py, scripts/lib/adapter/k3s_remote.py, terraform/gcp-k3s/, app-k3s-burst/ and load/k3s-burst.js are byte-identical to measurement pins 9bcda16aedea87c13aa8079b2036adcd242ef8c6 and 4a4370d695c828d8dc92db3e86ec0bb3ca5c221e.

## Ladder

One fresh apply per **rep and arm**: three reps (r1, r2, r3) × two arms = **6 applies**, 18 rung collects. On each apply the ladder is **N = 15, then 35, then 55**, ascending, enforced by the adapter.

| Rung | Burst size N | Scenario key | Role |
| --- | ---: | --- | --- |
| 1 | 15 | k3s-burst-holdout-15 | ascending warm-up rung, **published unscored** |
| 2 | 35 | k3s-burst-holdout-35 | ascending warm-up rung, **published unscored** |
| 3 | 55 | k3s-burst-holdout-55 | **scored holdout rung** on both arms (3 reps each) |

**Declared before any run: only rung 3 (N = 55) is scored, on both arms.** Rungs 1 and 2 are run so that the scored rung sits at the same ladder position (rung 3) and about the same VM uptime as the earlier 3-rung ladders' rung 3. Rungs 1 and 2 are published with their measured values, without bands, and never enter the pass rule. The scorer reports them under unscoredCells. N = 15, 35 and 55 are interpolations between previously measured burst sizes (10, 20, 25, 30, 40, 45, 50 and 60). N = 55 stays below the workload's job concurrency of 64. The burst sizes were fixed before any v3 measurement.

The scenario keys keep the k3s-burst-holdout-<N> form of the earlier holdouts because load/k3s-burst.js accepts only SCENARIO values matching ^k3s-burst-(fit|holdout)-<N>$, and the load script stays byte-identical. The keys 15, 35 and 55 belong to k3s-burst-holdout-v3 only; the collect records campaign k3s-burst-holdout-v3.

Apply id: k3s-burst-holdout-v3-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD (same replacement and date rules as before). The adapter accepts a v3 id only on a v3 key and rejects fit-v1, holdout-v1 and holdout-v2 ids there, and rejects v3 ids on the fit-v1, holdout-v1 and holdout-v2 keys (TEST_ID_MISMATCH).

**Terraform label note.** terraform/gcp-k3s stays byte-identical, and its apply-id pattern recognises only k3s-burst-{fit|holdout}-v1 ids. A v3 apply is therefore accepted and named by its test_id as before, but its resources carry the label campaign=plan-review instead of a campaign name, and Terraform does not check that the id's arm matches machine_type (a non-apply id takes its arm label from machine_type). The adapter still checks the arm against the machine type before any load (MACHINE_TYPE_MISMATCH). Cleanup and the cleanup sweep select resources by the test_id label and by name, so they are unaffected. The campaign of each collect comes from the apply id parsed by the adapter.

## Scoring and pass rule

The scoring rules of the earlier campaigns apply to the scored rung, with probe p50 in place of probe p95. On rung 3 (N = 55), for each arm, the 3-rep mean is compared with the frozen after-fit prediction:

- **Relative metric-cells** (node memory peak %, pod memory peak %, **probe p50**): 2 arms × 3 metrics = **6 scored relative metric-cells**.
- **Probe failure rate**: pass if within **5 pp**, per arm.
- **OOM/restart**: an exact hit or miss per arm ("any OOM kill or restart occurred", the mean of the 3 reps ≥ 0.5 counts as yes).
- **Probe p95**: published as measured for each rung and arm, with the frozen prediction if one is recorded, **without a band and unscored**. It never enters the pass rule. The scorer reports it under informationalMetrics on the scored cells.

**This holdout passes only if all 6 scored relative metric-cells are pass or marginal with 0 fails, the probe failure rate passes on both arms, and the OOM/restart prediction is a hit on both arms.** A scored rung that is incomplete (fewer than 3 valid reps) cannot pass. Results are published regardless of outcome.

## Frozen predictions

This pull request does **not** add PIN.md or predictions. The **after-fit** predictions of the v3 engine fit for the scored rung (N = 55, both arms) are frozen in freeze/ after this pull request is merged (its merge commit becomes the new measurement pin) and after the v3 engine fit is merged, and **before any v3 apply**, in the follow-up pull request that adds PIN.md. They record the create inputs, the engine version and revision the predictions were frozen on, the fit data used, and the production state of the engine flags, including CWM_ENABLE_K3S_BURST_FIT_V1. Each scored prediction row carries probeP50Ms. Predictions are not edited after the first apply.

**CWM_ENABLE_K3S_BURST_FIT_V1 stays OFF** until this holdout passes under the rule above, and K3s-burst is not added to the accuracy page before that.

## Spend

Soft cap **$25** of billed cost for this campaign, **pause and ask**, never auto-stop. Estimated compute is about $1.30 (6 applies of 3 rungs each, list-price based, not verified against Google's price list).

## Measurement pin

This pull request registers the k3s-burst-holdout-v3 keys (adapter **1.13.0**) on the unchanged gcp-k3s harness. It is not permission to apply.

The measurement pin is the merge commit of this pull request, recorded in this directory's PIN.md by the follow-up freeze pull request. The runner **must not apply** until that PIN.md and the frozen after-fit predictions are merged on main and Kevin gives the separate paid go.

## Code changes

Any change to measurement code, the load script, the adapter, Terraform or the scorer after the pin requires a **new version** (k3s-burst-holdout-v3.1, new pin) and fresh frozen predictions. Results from different pins or versions are never pooled.
