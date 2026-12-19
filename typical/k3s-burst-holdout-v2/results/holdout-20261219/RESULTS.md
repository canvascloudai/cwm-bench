# k3s-burst-holdout-v2 results (holdout): paid holdout campaign, 2026-12-18/19

**These are holdout results.** This campaign tests the v2 K3s-burst fit (`k3s-burst-fit-v2/liveness-restart-host-overhead-v2`) at burst sizes no k3s-burst campaign had measured (N = 25, 45 and 60) on GCP e2 machines, preregistered in `../../PREREGISTRATION.md`. Only rung 3 (N = 60, an extrapolation beyond the largest previously measured N = 50) is scored, on both arms; rungs 1 and 2 (N = 25 and 45) are published unscored warm-up rungs. Nothing here is fit data, and nothing here is used to refit. There is **no composite score** in this campaign: every metric, rung and arm is reported separately.

**Outcome: the holdout did not pass.** Against the frozen after-fit predictions at N = 60, 4 of the 6 scored relative metric-cells pass, 0 are marginal and 2 fail: probe p95 on both arms (med 351.15 ms against 7.417 ms predicted, std2 42.49 ms against 7.177 ms). Node memory and pod memory pass on both arms, the probe failure rate passes on both arms (within 1.2 pp of 5%), and the OOM/restart prediction is a hit on both arms (restart predicted and observed in 6 of 6 scored reps). The pass rule (`../../PREREGISTRATION.md`, "Scoring and pass rule") requires 0 failed relative metric-cells, so `CWM_ENABLE_K3S_BURST_FIT_V1` stays **OFF**. The results are published regardless of outcome ("Results are published regardless of outcome", `../../PREREGISTRATION.md`).

- Measurement pin: `4a4370d695c828d8dc92db3e86ec0bb3ca5c221e` (adapter **1.12.0**), run from checkout `49333e22e1e57ccc883fbc719e30fe510b7dcc58`. Every collect records `measurementSha` `4a4370d6...`, `adapterVersion` `1.12.0`, `campaign` `k3s-burst-holdout-v2` and `split` `holdout`. No measurement code changed between the pin and the checkout.
- After-fit predictions (scored): `../../freeze/predictions.json` (SHA-256 `450e5e0d6c5824af31b799829299fd3b8b68363d03f45deda3f06f4ea77ee38c`), frozen **2026-12-18 12:54 ET** (17:54:43Z) on engine **1.2.94** (engine commit `6fb6e08fe126`), fit method `k3s-burst-fit-v2/liveness-restart-host-overhead-v2`, fitted on the 30 valid reps of `k3s-burst-fit-v1/fit-20261217` and `k3s-burst-holdout-v1/holdout-20261218`. Flags at freeze: `CWM_ENABLE_GCP_FIT_V1`, `CWM_RAMP_GAP_NOT_ERRORS` and `CWM_ENABLE_OCI_FIT_V1` true, `CWM_ENABLE_K3S_BURST_FIT_V1` false; the scorer reports no flag change since the freeze. This campaign has no before-predictions file.
- Valid applies: 6 of 6, all in `us-central1-c`: `k3s-burst-holdout-v2-r1-med-20261218`, `k3s-burst-holdout-v2-r1-std2a-20261218`, `k3s-burst-holdout-v2-r2-{med,std2}-20261218`, `k3s-burst-holdout-v2-r3-{med,std2}-20261219`. 7 applies were attempted: `k3s-burst-holdout-v2-r1-std2-20261218` failed the K3s-ready gate with `K3S_READY_TIMEOUT` (fault class runner) before any rung ran, produced no collect, and was destroyed cleanly; its replacement `r1-std2a` was valid. 18 of 18 rung collects are valid; `collects-invalid` is empty. On every apply the rungs ran in ascending order 25 -> 45 -> 60, and each rung's collect finished before the next rung started.
- Scoring: `scripts/k3s_burst_score.py` from the checkout above, run on the 18 collects with `--raw-root` pointing at the redacted raw files. It reports no problems (`problems: []`), so every measured value recomputed from the raw files matches its collect. `scores.json` is that output, byte-identical to the scoring run on the returned bundle.
- Redacted bundle returned by the runner: `k3s-burst-holdout-v2-paid-redacted.tar.gz`, SHA-256 `c21a2d3f07567470007fcfe4e2a4a3953c060e865096b033b42ee19339215e83`. The bundle itself is not committed.

## Summary

At every burst size, **N = 25, 45 and 60, the workload pod was restarted in every rep, on both arms (18 of 18 reps)**, as the fit predicted (restart for N >= 15). The restart was a **liveness-probe kill, not memory exhaustion**:

- In each of the 18 reps, Kubernetes events record `Liveness probe failed` (`/healthz` ... `context deadline exceeded`) and `Container k3s-burst failed liveness probe, will be restarted`, **22.2 s to 30.3 s after the burst started**. The container's last termination is `Error`, exit code 137.
- Pod memory (cgroup `memory.peak`) peaked at **16.1% to 17.8% of the 2 GiB limit** (330.7 to 365.5 MiB) in 17 of 18 reps; std2 N = 25 r3 peaked at 35.4% (724.1 MiB), on an unscored rung. There were **zero** pod cgroup OOM kills, zero node OOM lines and zero K3s service restarts.
- Probe failure rate in the scored window was 3.33% to 6.67% per rep (3-rep means 3.89% to 6.11%), against the fitted 5.0%.

Bands for relative metrics: pass at most 20%, marginal above 20% and at most 35%, fail above 35%. Probe failure rate passes within 5 pp.

## Scored rung N = 60: after-fit holdout scores

3-rep means against `freeze/predictions.json`:

| Arm | N | Role | Node mem peak % (pred) | Band | Pod mem peak % of limit (pred) | Band | Probe p95 ms (pred) | Band | Probe failure % (pred 5.0) | OOM or restart, reps (pred yes) |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| med (e2-medium) | 60 | extrapolation | 59.09 (54.53) | pass | 16.87 (16.81) | pass | 351.15 (7.42) | **fail** | 3.89 pass | **yes, 3/3** hit |
| std2 (e2-standard-2) | 60 | extrapolation | 26.51 (26.65) | pass | 17.20 (17.09) | pass | 42.49 (7.18) | **fail** | 5.56 pass | **yes, 3/3** hit |

Scored relative metric-cells: 6 in total (3 relative metrics x 2 arms). Node memory: 2 pass. Pod memory: 2 pass. Probe p95: 2 fail. Probe failure rate (absolute tolerance): 2 of 2 pass. OOM/restart: 2 of 2 hits. All 3 valid reps per arm are present.

Spread across the 3 reps (min / max / CV):

| Arm | N | Node mem peak % | Pod mem peak % | Probe p95 ms | Probe failure % |
| --- | ---: | --- | --- | --- | --- |
| med | 60 | 53.39 / 69.13 / 0.120 | 16.24 / 17.82 / 0.040 | 253.25 / 448.26 / 0.227 | 3.33 / 5.00 |
| std2 | 60 | 26.06 / 26.77 / 0.012 | 16.15 / 17.76 / 0.043 | 7.67 / 103.25 / **1.015** | 5.00 / 6.67 |

Relative error and accuracy, as computed by the scorer:

| Arm | N | Node mem delta % | Node mem accuracy % | Node mem abs. delta pp (within 2 pp) | Pod mem delta % | Probe p95 delta % | Probe p95 accuracy % | Probe failure abs. delta pp |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| med | 60 | 7.72 | 92.28 | 4.56 (no) | 0.36 | 97.89 | 2.11 | 1.11 |
| std2 | 60 | 0.51 | 99.49 | 0.14 (yes) | 0.66 | 83.11 | 16.89 | 0.56 |

## Unscored warm-up rungs N = 25 and N = 45

Published as measured, without bands; they never enter the pass rule. The v2 predictions recorded for them in `freeze/predictions.json` (`unscoredPredictions`, information only) are the same per-arm values as N = 60.

| Arm | N | Rung | Node mem peak % (v2 prediction) | Pod mem peak % (v2 prediction) | Probe p95 ms (v2 prediction) | Probe failure % (v2 prediction 5.0) | OOM or restart, reps (v2 prediction yes) |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| med | 25 | 1 | 57.46 (54.53) | 16.77 (16.81) | 17.22 (7.42) | 5.00 | yes, 3/3 |
| med | 45 | 2 | 72.46 (54.53) | 16.71 (16.81) | 105.02 (7.42) | 6.11 | yes, 3/3 |
| std2 | 25 | 1 | 69.28 (26.65) | 23.12 (17.09) | 88.44 (7.18) | 5.00 | yes, 3/3 |
| std2 | 45 | 2 | 26.60 (26.65) | 17.21 (17.09) | 160.11 (7.18) | 5.56 | yes, 3/3 |

Spread across the 3 reps (min / max / CV):

| Arm | N | Node mem peak % | Pod mem peak % | Probe p95 ms | Probe failure % |
| --- | ---: | --- | --- | --- | --- |
| med | 25 | 54.71 / 62.08 / 0.057 | 16.17 / 17.85 / 0.046 | 5.51 / 35.35 / 0.755 | 5.00 / 5.00 |
| med | 45 | 70.39 / 73.72 / 0.020 | 16.17 / 17.73 / 0.043 | 11.71 / 275.72 / 1.151 | 5.00 / 6.67 |
| std2 | 25 | 66.98 / 72.24 / 0.032 | 16.21 / 35.36 / 0.375 | 4.06 / 255.75 / 1.338 | 3.33 / 6.67 |
| std2 | 45 | 25.98 / 27.02 / 0.017 | 16.23 / 17.69 / 0.040 | 6.74 / 463.28 / 1.339 | 5.00 / 6.67 |

## Observations

1. **Both scored probe p95 fails come from slow successful probes before the restart.** Probe p95 is the nearest-rank 95th percentile of successful probes in the scored window (about 57 successes), which is the 3rd slowest success. In the N = 60 reps the probes sent 10 s, 20 s and sometimes 30 s after the burst often succeeded slowly (about 100 ms to 2.4 s) instead of failing; the 503 failures started at 30 s (std2 r1 and r2) or 40 s (all 3 med reps and std2 r3). On med, all 3 N = 60 reps had 3 slow successful probes, so p95 was 253.25, 351.93 and 448.26 ms. On std2, r1 had 2 slow successes (p95 16.55 ms), r2 had 1 clearly slow success (p95 7.67 ms), and r3 had 3, the 3rd at 103.2 ms (p95 103.25 ms). Probe p50 stayed at 2.8 to 3.9 ms in every N = 60 rep. The preregistration disclosed this risk from the N = 20 fit reps ("single-rep slow-probe outliers at N = 20 are not modelled"), where it had been seen in 2 of the restart reps at N = 20 and in 0 of 18 reps at N = 30, 40 and 50. At N = 60 it occurred in most scored reps. Slow successful probes also appear on the unscored rungs (for example std2 N = 25 r1, med N = 45 r2, std2 N = 45 r3).
2. **The short guest-memory bursts tied to VM uptime appeared where the preregistration expected them, on the unscored warm-up rungs.** On std2, all 3 valid applies show a burst peaking at **10.8 minutes after apply start**, inside rung 1 (N = 25): node peaks 72.24%, 68.61% and 66.98%, with the pod at about 8 MiB. On med, all 3 applies show a burst peaking at **38.2 to 39.2 minutes after apply start**, inside rung 2 (N = 45): node peaks 73.72%, 73.25% and 70.39%, with the pod at about 7 to 9 MiB. These match the 10.8-11.1 minute (std2 rung 1) and 37.6-39.9 minute (med rung 2) bursts described in `../../PREREGISTRATION.md`. med N = 25 r3 also shows a smaller burst (62.08%) at 10.9 minutes after apply start.
3. **One scored rep had a guest-memory burst inside the scored window.** med N = 60 r3 peaked at 69.13% at 65.5 minutes after apply start (65.3 s after the burst), a single-sample spike with the pod at about 9.5 MiB; its other two reps peaked at 53.39% and 54.77%. The 3-rep mean, 59.09%, is 7.72% above the prediction and passes. std2 N = 60 showed no such burst (26.06% to 26.77%).
4. **High-variance flag (CV above 0.25):** std2 N = 60 is flagged high variance because of probe p95 (CV 1.015). A flag never changes a band. Driver CPU peaked at 6.65% or less in the scored window of every rung (limit 70%), so none of these reps is a runner fault.
5. **Replacement:** `r1-std2` failed the K3s-ready gate with `K3S_READY_TIMEOUT` after provisioning and before any rung ran. It was destroyed cleanly (no leftovers), and the replacement `r1-std2a` was valid. No collect from the failed attempt exists, so no measurement is affected.

## Per-rep values

`measured.csv` has one row per rep with the scored metrics and diagnostics (node and pod memory, probe latency and failures, restarts and termination reasons, OOM counters, burst outcomes, driver CPU, event-loop delay). `per-rep-table.csv` adds per-rep diagnostics for the node-memory peaks (minutes after apply start, pod memory at the peak sample, next-highest sample, single-sample spike flag, liveness-kill and restart times).

| Arm | N | Rep | Role | Node mem peak % | Pod mem peak % (MiB) | Probe p95 ms | Probe p50 ms | Probe failure % | Restarts (reason) | Liveness kill, s after burst | Burst accepted / other |
| --- | ---: | --- | --- | ---: | --- | ---: | ---: | ---: | --- | ---: | --- |
| med | 25 | r1 | unscored | 55.585 | 16.282 (333.4) | 10.798 | 3.814 | 5.000 | 1 (Error, exit 137) | 29.1 | 25 / 0 |
| med | 25 | r2 | unscored | 54.707 | 16.171 (331.2) | 35.347 | 3.818 | 5.000 | 1 (Error, exit 137) | 25.9 | 25 / 0 |
| med | 25 | r3 | unscored | 62.075 | 17.846 (365.5) | 5.507 | 3.201 | 5.000 | 1 (Error, exit 137) | 25.8 | 25 / 0 |
| std2 | 25 | r1 | unscored | 72.235 | 17.785 (364.2) | 255.753 | 3.581 | 3.333 | 1 (Error, exit 137) | 22.2 | 25 / 0 |
| std2 | 25 | r2 | unscored | 68.609 | 16.213 (332.0) | 5.524 | 3.731 | 5.000 | 1 (Error, exit 137) | 30.1 | 25 / 0 |
| std2 | 25 | r3 | unscored | 66.981 | 35.356 (724.1) | 4.055 | 2.957 | 6.667 | 1 (Error, exit 137) | 22.7 | 25 / 0 |
| med | 45 | r1 | unscored | 73.724 | 16.232 (332.4) | 27.629 | 3.747 | 6.667 | 1 (Error, exit 137) | 29.6 | 29 / 16 |
| med | 45 | r2 | unscored | 73.251 | 16.170 (331.2) | 275.716 | 3.507 | 5.000 | 1 (Error, exit 137) | 28.5 | 27 / 18 |
| med | 45 | r3 | unscored | 70.393 | 17.728 (363.1) | 11.712 | 2.964 | 6.667 | 1 (Error, exit 137) | 30.3 | 31 / 14 |
| std2 | 45 | r1 | unscored | 26.793 | 17.690 (362.3) | 10.298 | 3.383 | 5.000 | 1 (Error, exit 137) | 28.6 | 31 / 14 |
| std2 | 45 | r2 | unscored | 25.976 | 16.234 (332.5) | 6.742 | 3.874 | 6.667 | 1 (Error, exit 137) | 29.9 | 29 / 16 |
| std2 | 45 | r3 | unscored | 27.019 | 17.694 (362.4) | 463.281 | 2.849 | 5.000 | 1 (Error, exit 137) | 29.4 | 31 / 14 |
| med | 60 | r1 | scored | 54.765 | 16.553 (339.0) | 351.933 | 3.585 | 3.333 | 1 (Error, exit 137) | 28.1 | 29 / 31 |
| med | 60 | r2 | scored | 53.386 | 16.243 (332.7) | 448.257 | 3.488 | 5.000 | 1 (Error, exit 137) | 29.1 | 28 / 32 |
| med | 60 | r3 | scored | 69.125 | 17.820 (364.9) | 253.253 | 2.796 | 3.333 | 1 (Error, exit 137) | 28.4 | 30 / 30 |
| std2 | 60 | r1 | scored | 26.707 | 17.764 (363.8) | 16.548 | 3.375 | 6.667 | 1 (Error, exit 137) | 30.2 | 31 / 29 |
| std2 | 60 | r2 | scored | 26.063 | 16.147 (330.7) | 7.665 | 3.925 | 5.000 | 1 (Error, exit 137) | 27.1 | 28 / 32 |
| std2 | 60 | r3 | scored | 26.765 | 17.692 (362.3) | 103.247 | 2.903 | 5.000 | 1 (Error, exit 137) | 29.6 | 31 / 29 |

No burst request was rejected (0 rejected in every rep). std2 N = 25 r1 is the replacement apply `r1-std2a`.

## Files

- `scores.json`: output of `scripts/k3s_burst_score.py` against the after-fit `freeze/predictions.json` (schema `cwm-bench/k3s-burst-scores/v1`). Rungs 1 and 2 are reported under `unscoredCells`.
- `measured.csv`: per-rep measured values and diagnostics, same columns as the holdout-v1 results.
- `per-rep-table.csv`: per-rep values with node-memory peak diagnostics and the rung role.
- `collects/`: the 18 redacted `run-k3s/1` collect JSONs, as returned.
- `raw/`: the redacted raw files of the 18 rungs (raw k6 output as `k6.json.gz`, 1 s guest `samples.csv`, pod state, events, kernel OOM log, per-job log, driver CPU, metadata), laid out as `<apply id>/<apply id>-<scenario>/` for `--raw-root`. Export redaction replaced identifiers inside some raw files, so the SHA-256 of the 18 `events.json` and 18 `k6.json.gz` files differs from the `rawFiles.sha256` recorded in the collects; the unredacted originals are kept privately as evidence. The measured values are unaffected: the scorer's recompute from these files matches every collect.
- `redaction_scan.sh`: privacy scan of this directory, including gzip contents.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k3s-burst-holdout-v2/results/holdout-20261219
python3 scripts/k3s_burst_score.py \
  --predictions typical/k3s-burst-holdout-v2/freeze/predictions.json \
  --raw-root $R/raw --collects $R/collects \
  --out /tmp/k3s-burst-holdout-v2-scores.json
cmp /tmp/k3s-burst-holdout-v2-scores.json $R/scores.json

bash $R/redaction_scan.sh $R
```

## Cleanup

All 7 applies (6 valid, 1 failed attempt) were destroyed, each with `post-destroy-clean=true` and no leftovers. The final cleanup check at 2026-12-18 22:51 ET (2026-12-19 03:51:45Z) found 0 k3s-burst leftovers. The preregistered 24-hour read-only sweep is due 2026-12-19 22:51 ET.

## Notes

- Cost is not scored. Per-rung cost is `null` in every collect. The runner's estimate for the campaign was about $1.25 (18.47 VM hours), against the $25 soft cap.
- `CWM_ENABLE_K3S_BURST_FIT_V1` stays OFF, and K3s-burst is not added to the accuracy page on the basis of this holdout.
- This PR does not edit `PIN.md`, `PREREGISTRATION.md`, `freeze/` or any measurement code.
