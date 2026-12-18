# k3s-burst-holdout-v2

This directory is the **second holdout** for the K3s-burst campaigns: a single-node K3s control plane under queued-job bursts on GCP e2 machines. It tests a **v2 fit** at **burst sizes that no k3s-burst campaign has measured** (N = 25, 45 and 60).

The goal is the same as the earlier campaigns': predict **operational failure** (when the box falls over under a burst), not cost. Cost is not scored.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin**. A branch name is not a pin. **No apply is allowed on this pull request's merge commit. This campaign does not start until the v2 engine fit is merged, the after-fit predictions are frozen, and this directory's PIN.md is merged.**

## Provenance and fit data

- Fit data for the v2 fit: the 30 valid reps of **k3s-burst-fit-v1/fit-20261217** (N = 10, 20, 40; 18 reps) and **k3s-burst-holdout-v1/holdout-20261218** (N = 30, 50; 12 reps), on both arms (e2-medium and e2-standard-2). The holdout-v1 reps were scored as holdout results when they were published; they become fit data only for this later v2 fit, and the published holdout-v1 results are not changed.
- k3s-burst-holdout-v1 did not pass: of its 12 relative metric-cells, 8 passed, 1 was marginal and 3 failed (both N = 30 probe p95 cells and std2 N = 30 node memory; med N = 50 node memory was marginal). The restart, probe failure rate and pod memory predictions were right in 4 of 4 cells. The two causes found afterwards are described below.
- Test data for this holdout: only the reps of this campaign, at N = 25, 45 and 60, none of which has been measured before. Nothing measured in this campaign is used to refit.

### What the 30 prior reps showed (disclosed before any v2 run)

1. **Node memory peaks: short guest-OS memory bursts tied to VM uptime, not to burst size or to the pod restart.** Across the 30 reps, short (about 1–15 s) rises in guest memory used, with a drop in page cache, appear at about the same VM uptime on different applies:
   - on **e2-standard-2**, 5 of the 6 valid applies had one such burst at **10.8–11.1 minutes after apply start**, inside rung 1. This is why std2 rung 1 (N = 10 in the fit, N = 30 in holdout-v1) had high node memory peaks, while std2 rungs 2 and 3 did not;
   - on **e2-medium**, bursts clustered at **37.6–39.9 minutes after apply start** in the holdout-v1 applies, inside rung 2 (N = 50), which is why med N = 50 node memory was marginal; e2-medium also had smaller bursts earlier in rung 1;
   - **rung 3 of the 3-rung fit ladder (about 63–76 minutes after apply start) had no such burst inside its scored window in 6 of 6 fit applies.** With the burst seconds set aside, node memory is flat across N on each arm (about 54–56% on e2-medium, about 26–27% on e2-standard-2).

   The official node memory metric is unchanged: it is still the peak over the scored window, bursts included. The v2 fit predicts the flat level, so a burst inside the scored window of the scored rung would raise the measured peak and could fail that cell. That is a real risk of this holdout, disclosed here.
2. **Probe p95 outliers at N = 20.** Probe p95 is the nearest-rank 95th percentile of successful probes in the scored window. In 2 of the restart reps, both at N = 20 (0 of 18 at N = 30, 40 and 50), the probe 30 s after the burst succeeded slowly instead of failing with 503 during the restart, which lifted the 3-rep mean used as the N = 20 fit knot. The v1 fit interpolated N = 30 between those knots and predicted 39.3 ms (med) and 79.0 ms (std2), while the measured N = 30 means were 7.8 ms and 5.9 ms. If one N = 60 rep catches a slow successful probe around the restart, that cell can still miss.

## What is shared with the earlier campaigns

These are **identical** to ../k3s-burst-fit-v1/PREREGISTRATION.md and ../k3s-burst-holdout-v1/PREREGISTRATION.md and are not restated, so they cannot drift:

- **Topology** (terraform/gcp-k3s, us-central1, one zone for both VMs with c → a → f stockout rotation, arms e2-medium and e2-standard-2, driver e2-standard-2, pinned K3s, Traefik in the path, no load balancer, no database).
- **Workload**: app-k3s-burst/ and the frozen workload.json (job constants, pod spec, probe interval and timeout).
- **Burst and status probe** (load/k3s-burst.js), **rung timing** (120 s baseline, 600 s scored window, 600 s fixed recovery), the **baseline gate** between rungs, and the **metrics**.
- **Scoring**: the section "Scoring (fixed here for both k3s-burst campaigns)", including 3 reps per rung scored against the **mean of the 3 reps**, per-rep scores and spread as secondary, the relative bands (pass ≤ 20%, marginal > 20% and ≤ 35%, fail > 35%), the absolute tolerances, the OOM/restart hit rule, and **no composite score**.
- **Who scores**: the runner returns raw collects and archives without scoring; Grok Bot runs the committed scorer scripts/k3s_burst_score.py and redaction_scan.sh.
- **Replacement, stockouts, control connection, cleanup, rules and privacy.**

This pull request changes none of those files. scripts/lib/adapter/k3s_metrics.py, scripts/lib/adapter/k3s_remote.py, terraform/gcp-k3s/, app-k3s-burst/ and load/k3s-burst.js are byte-identical to measurement pin 9bcda16aedea87c13aa8079b2036adcd242ef8c6.

## Ladder

One fresh apply per **rep and arm**: three reps (r1, r2, r3) × two arms = **6 applies**. On each apply the ladder is **N = 25, then 45, then 60**, ascending, enforced by the adapter.

| Rung | Burst size N | Scenario key | Role |
| --- | ---: | --- | --- |
| 1 | 25 | k3s-burst-holdout-25 | ascending warm-up rung, **published unscored** |
| 2 | 45 | k3s-burst-holdout-45 | ascending warm-up rung, **published unscored** |
| 3 | 60 | k3s-burst-holdout-60 | **scored holdout rung** on both arms (3 reps each) |

**Declared before any run: only rung 3 (N = 60) is scored, on both arms.** Rungs 1 and 2 are run so that the scored rung sits at the same ladder position (rung 3) and about the same VM uptime as the fit ladder's rung 3, where no guest-OS memory burst fell inside the scored window in the 6 fit applies. Rungs 1 and 2 are published with their measured values, without bands, and never enter the pass rule. The scorer reports them under unscoredCells. N = 60 is an extrapolation beyond the largest previously measured N (50). The burst sizes were fixed before any v2 measurement.

The scenario keys keep the k3s-burst-holdout-<N> form of the earlier holdout because load/k3s-burst.js accepts only SCENARIO values matching ^k3s-burst-(fit|holdout)-<N>$, and the load script stays byte-identical. The keys 25, 45 and 60 belong to k3s-burst-holdout-v2 only; the collect records campaign k3s-burst-holdout-v2.

Apply id: k3s-burst-holdout-v2-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD (same replacement and date rules as before). The adapter accepts a v2 id only on a v2 key and rejects fit-v1 and holdout-v1 ids there, and rejects v2 ids on the fit-v1 and holdout-v1 keys (TEST_ID_MISMATCH).

**Terraform label note.** terraform/gcp-k3s stays byte-identical, and its apply-id pattern recognises only k3s-burst-{fit|holdout}-v1 ids. A v2 apply is therefore accepted and named by its test_id as before, but its resources carry the label campaign=plan-review instead of a campaign name, and Terraform does not check that the id's arm matches machine_type (a non-apply id takes its arm label from machine_type). The adapter still checks the arm against the machine type before any load (MACHINE_TYPE_MISMATCH). Cleanup and the cleanup sweep select resources by the test_id label and by name, so they are unaffected. The campaign of each collect comes from the apply id parsed by the adapter.

## Scoring and pass rule

The scoring rules of the earlier campaigns apply unchanged to the scored rung. On rung 3 (N = 60), for each arm, the 3-rep mean is compared with the frozen after-fit prediction:

- **Relative metric-cells** (node memory peak %, pod memory peak %, probe p95): 2 arms × 3 metrics = **6 scored relative metric-cells**.
- **Probe failure rate**: pass if within **5 pp**, per arm.
- **OOM/restart**: an exact hit or miss per arm ("any OOM kill or restart occurred", the mean of the 3 reps ≥ 0.5 counts as yes).

**This holdout passes only if all 6 scored relative metric-cells are pass or marginal with 0 fails, the probe failure rate passes on both arms, and the OOM/restart prediction is a hit on both arms.** A scored rung that is incomplete (fewer than 3 valid reps) cannot pass. Results are published regardless of outcome.

## Frozen predictions

This pull request does **not** add PIN.md or predictions. The **after-fit** predictions of the v2 engine fit for the scored rung (N = 60, both arms) are frozen in freeze/ after this pull request is merged (its merge commit becomes the new measurement pin) and after the v2 engine fit is merged, and **before any v2 apply**, in the follow-up pull request that adds PIN.md. They record the create inputs, the engine version and revision the predictions were frozen on, the fit data used, and the production state of the engine flags, including CWM_ENABLE_K3S_BURST_FIT_V1. Predictions are not edited after the first apply.

**CWM_ENABLE_K3S_BURST_FIT_V1 stays OFF** until this holdout passes under the rule above, and K3s-burst is not added to the accuracy page before that.

## Spend

Soft cap **$25** of billed cost for this campaign, **pause and ask**, never auto-stop. Estimated compute is about $1.30 (6 applies of 3 rungs each, list-price based, not verified against Google's price list).

## Measurement pin

This pull request registers the k3s-burst-holdout-v2 keys (adapter **1.12.0**) on the unchanged gcp-k3s harness. It is not permission to apply.

The measurement pin is the merge commit of this pull request, recorded in this directory's PIN.md by the follow-up freeze pull request. The runner **must not apply** until that PIN.md and the frozen after-fit predictions are merged on main and Kevin gives the separate paid go.

## Code changes

Any change to measurement code, the load script, the adapter, Terraform or the scorer after the pin requires a **new version** (k3s-burst-holdout-v2.1, new pin) and fresh frozen predictions. Results from different pins or versions are never pooled.
