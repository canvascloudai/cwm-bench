# k3s-burst-holdout-v1 results (holdout): paid holdout campaign, 2026-12-17/18

**These are holdout results.** This campaign tests the `k3s-burst-fit-v1` fit at burst sizes the fit never saw (N = 30, interpolation, and N = 50, extrapolation) on GCP e2 machines, preregistered in `../../PREREGISTRATION.md`. Nothing here is fit data, and nothing here is used to refit. There is **no composite score** in this campaign (scoring rule 8): every metric, rung and arm is reported separately, and the interpolation (N = 30) and extrapolation (N = 50) rungs are never combined.

**Outcome: the holdout did not pass.** Against the frozen after-fit predictions, 8 of the 12 relative metric-cells pass, 1 is marginal and 3 fail. All 3 fails are at N = 30; there are no fails at N = 50. The preregistration sets no single numeric pass rule for the holdout, so this reading treats any failed cell as not passing, and `CWM_ENABLE_K3S_BURST_FIT_V1` stays **OFF**. The operational-failure predictions were right in every cell: the restart (OOM/restart hit) was predicted and observed in 4 of 4 cells, probe failure rate passed in 4 of 4 cells, and pod memory passed in 4 of 4 cells. The results are published regardless of outcome ("Publish regardless", `../../../k3s-burst-fit-v1/PREREGISTRATION.md`).

- Measurement pin: `9bcda16aedea87c13aa8079b2036adcd242ef8c6` (adapter **1.11.1**), run from checkout `17a1851f1eb558a0945cc6797ecad8e59796b2d2`. Every collect records `measurementSha` `9bcda16a...`, `adapterVersion` `1.11.1` and `split` `holdout`. No measurement code changed between the pin and the checkout.
- After-fit predictions (scored): `../../freeze/predictions.json` (SHA-256 `601324508af3aa219c3b976a613a79cb100e1a02d4159e23c34c5102ea10856a`), frozen **2026-12-17 17:05 ET** (22:05:33Z) on engine **1.2.94** (engine commit `dde69db3bbdc`), fit method `k3s-burst-fit-v1/liveness-restart-host-overhead-v1`. Flags at freeze: `CWM_ENABLE_GCP_FIT_V1`, `CWM_RAMP_GAP_NOT_ERRORS` and `CWM_ENABLE_OCI_FIT_V1` true, `CWM_ENABLE_K3S_BURST_FIT_V1` false; the scorer reports no flag change since the freeze.
- Before-predictions (informational baseline only, not the scored holdout predictions): `../../freeze/before-predictions.json` (SHA-256 `dee1745acf29b76845bebb1ebaa26a00817c80d3c0b3ce289d21cef87bff6361`), frozen 2026-12-16 18:11 ET (23:11:15Z) on engine **1.2.94** (engine commit `39c72a64a871`).
- Valid applies: 6 of 6, all in `us-central1-c`: `k3s-burst-holdout-v1-r1-med-20261217`, `k3s-burst-holdout-v1-r1-std2b-20261217`, `k3s-burst-holdout-v1-r{2,3}-{med,std2}-20261218`. 8 applies were attempted: `k3s-burst-holdout-v1-r1-std2-20261217` and `k3s-burst-holdout-v1-r1-std2a-20261217` failed `wait-ready` with `GCP_SSH_FAILED` (`Permission denied (publickey...)`) before any rung ran, produced no collect, and were destroyed cleanly; they are not scored. 12 of 12 rung collects are valid; `collects-invalid` is empty.
- Scoring: `scripts/k3s_burst_score.py` from the checkout above, run on the 12 collects with `--raw-root` pointing at the redacted raw files, once with each predictions file. Both runs report no problems (`problems: []`), so every measured value recomputed from the raw files matches its collect. `scores.json` (after-fit) and `scores-before.json` (before-predictions) are those outputs, byte-identical to the scoring runs on the returned bundle.
- Redacted bundle returned by the runner: `k3s-burst-holdout-v1-paid-redacted.tar.gz`, SHA-256 `c886dd9c411b69a689ec655576c37e4d7b65f371cdd0aca94d11393c15a1ca5a`. The bundle itself is not committed.

## Summary

At burst sizes **N = 30 and N = 50, the workload pod was restarted in every rep, on both arms (12 of 12 reps)**, as the fit predicted (restart for N >= 15). The restart was a **liveness-probe kill, not memory exhaustion**:

- In each of the 12 reps, Kubernetes events record `Liveness probe failed` with count 3 (`/healthz` ... `context deadline exceeded`) and `Container k3s-burst failed liveness probe, will be restarted`, **20.6 s to 30.7 s after the burst started**. The container's last termination is `Error`, exit code 137.
- Pod memory (cgroup `memory.peak`) peaked at **14.6% to 17.8% of the 2 GiB limit** (299.3 to 364.6 MiB) across all 12 reps. There were **zero** pod cgroup OOM kills, zero node OOM lines and zero K3s service restarts.
- This is the same failure mode seen at N = 20 and N = 40 in the fit campaign: the CPU-bound jobs keep the Node.js event loop busy long enough for three consecutive 1 s `/healthz` liveness probes to time out.
- Probe failure rate in the scored window was 5.00% to 6.67% per rep (3-rep means 5.00% to 6.11%), against the fitted 5.0%: failures during the restart window.

Bands for relative metrics: pass at most 20%, marginal above 20% and at most 35%, fail above 35%. Probe failure rate passes within 5 pp. "np" means not predicted.

## After-fit holdout scores (scored predictions)

3-rep means against `freeze/predictions.json`:

| Arm | N | Role | Node mem peak % (pred) | Band | Pod mem peak % of limit (pred) | Band | Probe p95 ms (pred) | Band | Probe failure % (pred 5.0) | OOM or restart, reps (pred yes) |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| med (e2-medium) | 30 | interpolation | 61.97 (55.35) | pass | 17.22 (16.71) | pass | 7.81 (39.30) | **fail** | 6.11 pass | **yes, 3/3** hit |
| med (e2-medium) | 50 | extrapolation | 72.40 (55.35) | marginal | 16.71 (16.71) | pass | 7.53 (6.45) | pass | 5.56 pass | **yes, 3/3** hit |
| std2 (e2-standard-2) | 30 | interpolation | 76.37 (27.06) | **fail** | 16.71 (17.34) | pass | 5.90 (78.97) | **fail** | 5.56 pass | **yes, 3/3** hit |
| std2 (e2-standard-2) | 50 | extrapolation | 26.35 (27.06) | pass | 16.69 (17.34) | pass | 8.40 (6.72) | pass | 5.00 pass | **yes, 3/3** hit |

Relative metric-cells: 12 in total (3 relative metrics x 4 cells). Node memory: 2 pass, 1 marginal, 1 fail. Pod memory: 4 pass. Probe p95: 2 pass, 2 fail. Probe failure rate (absolute tolerance): 4 of 4 pass. OOM/restart: 4 of 4 hits.

Spread across the 3 reps (min / max / CV):

| Arm | N | Node mem peak % | Pod mem peak % | Probe p95 ms | Probe failure % |
| --- | ---: | --- | --- | --- | --- |
| med | 30 | 54.53 / 68.70 / 0.094 | 16.17 / 17.80 / 0.043 | 5.14 / 10.16 / **0.264** | 5.00 / 6.67 |
| med | 50 | 68.62 / 76.49 / 0.045 | 16.14 / 17.76 / 0.045 | 7.20 / 7.76 / 0.032 | 5.00 / 6.67 |
| std2 | 30 | 75.05 / 77.55 / 0.013 | 14.64 / 17.77 / 0.088 | 4.51 / 7.31 / 0.194 | 5.00 / 6.67 |
| std2 | 50 | 25.81 / 26.77 / 0.015 | 14.61 / 17.78 / 0.088 | 8.09 / 8.57 / 0.026 | 5.00 / 5.00 |

Relative error and accuracy, as computed by the scorer:

| Arm | N | Node mem delta % | Node mem accuracy % | Node mem abs. delta pp (within 2 pp) | Pod mem delta % | Probe p95 delta % | Probe p95 accuracy % | Probe failure abs. delta pp |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| med | 30 | 10.69 | 89.31 | 6.63 (no) | 2.99 | 403.27 | 0.00 | 1.11 |
| med | 50 | 23.56 | 76.45 | 17.05 (no) | 0.03 | 14.39 | 85.61 | 0.56 |
| std2 | 30 | 64.57 | 35.43 | 49.31 (no) | 3.78 | 1237.81 | 0.00 | 0.56 |
| std2 | 50 | 2.72 | 97.29 | 0.72 (yes) | 3.92 | 19.93 | 80.07 | 0.00 |

## Before-predictions (informational baseline)

The same measurements scored against `freeze/before-predictions.json`, the pre-fit engine output. It does not predict restarts, probe failure rate or pod memory (all `null`, reported as "not predicted"). It is not the scored holdout prediction.

| Arm | N | Node mem peak % (pred) | Band | Probe p95 ms (pred 10) | Band | Pod mem peak % | Probe failure % | OOM or restart |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| med | 30 | 61.97 (62.5) | pass | 7.81 | marginal | 17.22 (np) | 6.11 (np) | yes, 3/3 (np) |
| med | 50 | 72.40 (62.5) | pass | 7.53 | marginal | 16.71 (np) | 5.56 (np) | yes, 3/3 (np) |
| std2 | 30 | 76.37 (31.25) | fail | 5.90 | fail | 16.71 (np) | 5.56 (np) | yes, 3/3 (np) |
| std2 | 50 | 26.35 (31.25) | pass | 8.40 | pass | 16.69 (np) | 5.00 (np) | yes, 3/3 (np) |

Of the 8 before-prediction relative metric-cells, 4 pass, 2 are marginal and 2 fail.

## Observations

1. **Both N = 30 probe p95 fails come from the N = 20 fit knots.** The fit predicts probe p95 by piecewise-linear interpolation through the arm's 3-rep mean knots at N = 10, 20 and 40. In the fit campaign each N = 20 mean was driven by a single slow rep (med 20 r2 at 206.84 ms, std2 20 r3 at 444.87 ms; the other two reps of each were 4.5 to 5.1 ms), which lifted the knots to 72.15 ms (med) and 151.22 ms (std2). Interpolating to N = 30 therefore predicted 39.30 ms (med) and 78.97 ms (std2), while the holdout N = 30 reps measured 4.51 to 10.16 ms (means 7.81 and 5.90 ms). The frozen fit form recorded this risk ("probeP95Ms knots at N = 20 are high-variance 3-rep means"). At N = 50 the prediction is clamped to the N = 40 knot (6.45 and 6.72 ms) and passes on both arms. Probe p95 counts completed probes only, so probes that failed during the restart are not in it.
2. **Short post-restart host memory spikes set the node-memory peaks on std2 N = 30 and med N = 50.** In all 3 std2 N = 30 reps the 1 s guest samples show node used memory rising over 1 to 2 s to 75.05% to 77.55% and dropping straight back, 27.5 to 41.0 s after the pod's memory fell at the restart, while the pod itself used about 8 MiB; the next-highest sample in each rep is 59.5% to 64.3%. All 3 med N = 50 reps peak at 68.62% to 76.49% 1.4 to 7.7 s after the pod memory fell, with the pod at about 8 to 9 MiB. These are the same class of unmodeled short host memory spikes seen in the fit campaign (for example std2 N = 10), and the frozen fit form states that short host memory spikes are not modelled. The node-memory model (host overhead plus pod peak) predicts 27.06% on std2 and 55.35% on med.
3. **med N = 30 node memory passed, but two of its reps also show single-sample spikes** (r2 62.69%, r3 68.70%), here 8 to 12 s *before* the pod memory fell, with the pod still at about 266 to 276 MiB. std2 N = 50 shows no spikes: its peaks (25.81% to 26.77%) occur while the pod is at 259 to 316 MiB, and it passes.
4. **High-variance flag (CV above 0.25):** only med 30 probe p95 (0.264). A flag never changes a band. Driver CPU peaked at 5.89% or less in the scored window of every rung (limit 70%), so none of these reps is a runner fault.
5. **Replacements:** `r1-std2` and `r1-std2a` both failed at `wait-ready` with the same error, `GCP_SSH_FAILED` (`Permission denied`), after provisioning but before K3s was ready and before any rung ran. Both were destroyed cleanly (empty Terraform state, no leftovers), and the second replacement, `r1-std2b`, was valid. The runner treated the SSH failure as transient and continued with a second replacement rather than pausing after two identical errors. No collect from either failed attempt exists, so no measurement is affected.

## Per-rep values

`measured.csv` has one row per rep with the scored metrics and diagnostics (node and pod memory, probe latency and failures, restarts and termination reasons, OOM counters, burst outcomes, driver CPU, event-loop delay). `per-rep-table.csv` adds per-rep diagnostics for the node-memory peaks (pod memory at the peak sample, next-highest sample, liveness-kill and restart times).

| Arm | N | Rep | Node mem peak % | Pod mem peak % (MiB) | Probe p95 ms | Probe failure % | Restarts (reason) | Liveness kill, s after burst | Burst accepted / other |
| --- | ---: | --- | ---: | --- | ---: | ---: | --- | ---: | --- |
| med | 30 | r1 | 54.528 | 16.172 (331.2) | 10.157 | 5.000 | 1 (Error, exit 137) | 20.6 | 26 / 4 |
| med | 30 | r2 | 62.691 | 17.700 (362.5) | 8.126 | 6.667 | 1 (Error, exit 137) | 29.7 | 30 / 0 |
| med | 30 | r3 | 68.702 | 17.801 (364.6) | 5.143 | 6.667 | 1 (Error, exit 137) | 29.3 | 30 / 0 |
| med | 50 | r1 | 76.493 | 16.138 (330.5) | 7.763 | 6.667 | 1 (Error, exit 137) | 30.7 | 29 / 21 |
| med | 50 | r2 | 68.616 | 17.759 (363.7) | 7.203 | 5.000 | 1 (Error, exit 137) | 21.4 | 27 / 23 |
| med | 50 | r3 | 72.095 | 16.219 (332.2) | 7.630 | 5.000 | 1 (Error, exit 137) | 22.1 | 27 / 23 |
| std2 | 30 | r1 | 77.550 | 17.769 (363.9) | 4.509 | 6.667 | 1 (Error, exit 137) | 27.4 | 29 / 1 |
| std2 | 30 | r2 | 75.050 | 14.640 (299.8) | 5.893 | 5.000 | 1 (Error, exit 137) | 24.9 | 21 / 9 |
| std2 | 30 | r3 | 76.524 | 17.729 (363.1) | 7.307 | 5.000 | 1 (Error, exit 137) | 21.6 | 28 / 2 |
| std2 | 50 | r1 | 26.765 | 17.777 (364.1) | 8.535 | 5.000 | 1 (Error, exit 137) | 20.9 | 26 / 24 |
| std2 | 50 | r2 | 25.810 | 14.614 (299.3) | 8.089 | 5.000 | 1 (Error, exit 137) | 20.8 | 20 / 30 |
| std2 | 50 | r3 | 26.467 | 17.680 (362.1) | 8.572 | 5.000 | 1 (Error, exit 137) | 22.2 | 28 / 22 |

No burst request was rejected (0 rejected in every rep).

## Files

- `scores.json`: output of `scripts/k3s_burst_score.py` against the after-fit `freeze/predictions.json` (schema `cwm-bench/k3s-burst-scores/v1`).
- `scores-before.json`: output of the same scorer against `freeze/before-predictions.json` (informational baseline).
- `measured.csv`: per-rep measured values and diagnostics, same columns as the fit results.
- `per-rep-table.csv`: per-rep values with node-memory peak diagnostics.
- `collects/`: the 12 redacted `run-k3s/1` collect JSONs, as returned.
- `raw/`: the redacted raw files of the 12 rungs (raw k6 output as `k6.json.gz`, 1 s guest `samples.csv`, pod state, events, kernel OOM log, per-job log, driver CPU, metadata), laid out as `<apply id>/<apply id>-<scenario>/` for `--raw-root`. Export redaction replaced identifiers inside some raw files, so the SHA-256 of the 12 `events.json` and 12 `k6.json.gz` files differs from the `rawFiles.sha256` recorded in the collects; the unredacted originals are kept privately as evidence. The measured values are unaffected: the scorer's recompute from these files matches every collect.
- `redaction_scan.sh`: privacy scan of this directory, including gzip contents.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k3s-burst-holdout-v1/results/holdout-20261218
python3 scripts/k3s_burst_score.py \
  --predictions typical/k3s-burst-holdout-v1/freeze/predictions.json \
  --raw-root $R/raw --collects $R/collects \
  --out /tmp/k3s-burst-holdout-v1-scores.json
cmp /tmp/k3s-burst-holdout-v1-scores.json $R/scores.json

python3 scripts/k3s_burst_score.py \
  --predictions typical/k3s-burst-holdout-v1/freeze/before-predictions.json \
  --raw-root $R/raw --collects $R/collects \
  --out /tmp/k3s-burst-holdout-v1-scores-before.json
cmp /tmp/k3s-burst-holdout-v1-scores-before.json $R/scores-before.json

bash $R/redaction_scan.sh $R
```

## Cleanup

All 8 applies (6 valid, 2 failed replacements) were destroyed. The final cleanup check at 2026-12-17 23:58 ET (2026-12-18 04:58:28Z) found 0 k3s-burst instances, networks, disks, firewall rules or addresses, and empty Terraform state. The preregistered 24-hour read-only sweep is due 2026-12-18 23:58 ET.

## Notes

- Cost is not scored. Per-rung cost is `null` in every collect. The runner's estimate for the campaign was about $0.85 (12.54 VM hours), against the $25 soft cap.
- `CWM_ENABLE_K3S_BURST_FIT_V1` stays OFF, and K3s-burst is not added to the accuracy page on the basis of this holdout.
- This PR does not edit `PIN.md`, `PREREGISTRATION.md`, `freeze/` or any measurement code.
