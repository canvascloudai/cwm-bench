# k3s-burst-holdout-v3 results (holdout): paid holdout campaign, 2026-12-19

**These are holdout results.** This campaign tests the v3 K3s-burst fit (`k3s-burst-fit-v3/liveness-restart-host-overhead-v3`) at burst sizes no k3s-burst campaign had measured (N = 15, 35 and 55) on GCP e2 machines, preregistered in `../../PREREGISTRATION.md`. Only rung 3 (N = 55, an interpolation between previously measured burst sizes) is scored, on both arms; rungs 1 and 2 (N = 15 and 35) are published unscored warm-up rungs. Nothing here is fit data, and nothing here is used to refit. There is **no composite score** in this campaign: every metric, rung and arm is reported separately.

**Outcome: the holdout passed.** Against the frozen after-fit predictions at N = 55, all 6 scored relative metric-cells pass, with 0 marginal and 0 failed: node memory peak %, pod memory peak % and probe p50 on both arms. The probe failure rate passes on both arms (med 5.556%, std2 5.0%, against 5%), and the OOM/restart prediction is a hit on both arms (restart predicted and observed in 6 of 6 scored reps). The pass rule (`../../PREREGISTRATION.md`, "Scoring and pass rule") is met. The scorer writes no verdict field; the verdict applies the preregistered pass rule to the scorer output. `CWM_ENABLE_K3S_BURST_FIT_V1` is still **OFF**, and K3s-burst is not on the accuracy page; this PR does not change either.

- Measurement pin: `34faed58c799d580bbd162f69202bbd07d49eb79` (adapter **1.13.0**), run from checkout `08b38362e430cf7e701ba1078fff29b9c0c1daec`. Every collect records `measurementSha` `34faed58...`, `adapterVersion` `1.13.0`, `campaign` `k3s-burst-holdout-v3` and `split` `holdout`. No measurement code changed between the pin and the checkout.
- After-fit predictions (scored): `../../freeze/predictions.json` (SHA-256 `97fb60504aa46e8caef86b614621043041d230a75dfe12d280852d31c67a291c`), frozen **2026-12-19 08:53 ET** (13:53:51Z) on engine **1.2.94** (engine commit `8f7a9a611d56`), fit method `k3s-burst-fit-v3/liveness-restart-host-overhead-v3`, fitted on the 48 valid reps of `k3s-burst-fit-v1/fit-20261217`, `k3s-burst-holdout-v1/holdout-20261218` and `k3s-burst-holdout-v2/holdout-20261219`. Flags at freeze: `CWM_ENABLE_GCP_FIT_V1`, `CWM_RAMP_GAP_NOT_ERRORS` and `CWM_ENABLE_OCI_FIT_V1` true, `CWM_ENABLE_K3S_BURST_FIT_V1` false; the scorer reports no flag change since the freeze (`flagChangesSinceFreeze: []`). This campaign has no before-predictions file.
- Valid applies: 6 of 6, with 0 replacements, all in `us-central1-c`: `k3s-burst-holdout-v3-r{1,2,3}-{med,std2}-20261219`. 18 of 18 rung collects are valid (`validity.reasons` empty); `collects-invalid` is empty. On every apply the rungs ran in ascending order 15 -> 35 -> 55, and each rung's collect finished before the next rung started. The campaign ran from 2026-12-19 09:24 ET to 18:20 ET.
- Scoring: `scripts/k3s_burst_score.py` from the checkout above, run on the 18 collects with `--raw-root` pointing at the redacted raw files. Because export redaction left 4 JSON files unparseable (see "Redaction disclosure" below), the scorer was run on the repaired copies in `scoring-input/`, not on `collects/` and `raw/` as returned. It reports no problems (`problems: []`), so every measured value recomputed from the raw files matches its collect. `scores.json` is that output.
- Redacted bundle returned by the runner: `k3s-burst-holdout-v3-paid-redacted.tar.gz`, SHA-256 `99ca039df940f2ff830d8eda5cf4a0f1c0ab12f045ebdc851d0c5c248de86d29`. The bundle itself is not committed. The runner's logs and per-apply logs from the bundle are not committed either.

## Summary

The workload pod was restarted in **16 of 18 reps**. On the scored rung N = 55 it was restarted in every rep on both arms (6 of 6), as the fit predicted (restart for N >= 15). On the unscored rung N = 15, std2 r2 and r3 were **not** restarted, although their events record 2 `Liveness probe failed` (`/healthz` ... `context deadline exceeded`) each; N = 15 is the fit's restart threshold, and this rung is not scored.

Every restart was a **liveness-probe kill, not memory exhaustion**:

- In each of the 16 restarted reps, Kubernetes events record `Container k3s-burst failed liveness probe, will be restarted`, **21.5 s to 30.0 s after the burst started**. The container's last termination is `Error`, exit code 137.
- Pod memory (cgroup `memory.peak`) peaked at **16.2% to 19.7% of the 2 GiB limit** (332.1 to 402.9 MiB) across the 18 reps. There were **zero** pod cgroup OOM kills, zero kernel OOM lines, zero node-level OOM lines and zero K3s service restarts.
- Probe failure rate in the scored window of the scored rung was 3.33% to 6.67% per rep (3-rep means 5.556% med, 5.0% std2), against the fitted 5.0%.

Bands for relative metrics: pass at most 20%, marginal above 20% and at most 35%, fail above 35%. Probe failure rate passes within 5 pp. In this holdout the scored probe latency metric is **probe p50**; probe p95 is informational only.

## Scored rung N = 55: after-fit holdout scores

3-rep means against `freeze/predictions.json`:

| Arm | N | Role | Node mem peak % (pred) | Band | Pod mem peak % of limit (pred) | Band | Probe p50 ms (pred) | Band | Probe failure % (pred 5.0) | OOM or restart, reps (pred yes) |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| med (e2-medium) | 55 | interpolation | 60.851 (54.511) | pass | 17.763 (16.801) | pass | 2.997 (3.502) | pass | 5.556 pass | **yes, 3/3** hit |
| std2 (e2-standard-2) | 55 | interpolation | 26.315 (26.760) | pass | 17.219 (17.870) | pass | 3.247 (3.133) | pass | 5.000 pass | **yes, 3/3** hit |

Scored relative metric-cells: 6 in total (3 relative metrics x 2 arms): 6 pass, 0 marginal, 0 fail. Probe failure rate (absolute tolerance): 2 of 2 pass. OOM/restart: 2 of 2 hits. All 3 valid reps per arm are present.

Informational probe p95 at N = 55 (published as measured, without a band, never enters the pass rule):

| Arm | N | Probe p95 ms, 3-rep mean (pred) | Reps | Min / max / CV |
| --- | ---: | --- | --- | --- |
| med | 55 | 13.360 (8.126) | 9.941, 22.282, 7.858 | 7.858 / 22.282 / 0.477 |
| std2 | 55 | 96.171 (7.307) | 77.573, 202.697, 8.243 | 8.243 / 202.697 / 0.837 |

Spread across the 3 reps (min / max / CV):

| Arm | N | Node mem peak % | Pod mem peak % | Probe p50 ms | Probe failure % |
| --- | ---: | --- | --- | --- | --- |
| med | 55 | 54.017 / 74.192 / 0.155 | 17.697 / 17.800 / 0.003 | 2.960 / 3.028 / 0.009 | 5.000 / 6.667 |
| std2 | 55 | 26.054 / 26.765 / 0.012 | 16.217 / 17.776 / 0.041 | 2.944 / 3.516 / 0.072 | 3.333 / 6.667 |

Relative error and accuracy, as computed by the scorer:

| Arm | N | Node mem delta % | Node mem accuracy % | Node mem abs. delta pp (within 2 pp) | Pod mem delta % | Pod mem accuracy % | Probe p50 delta % | Probe p50 accuracy % | Probe failure abs. delta pp |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| med | 55 | 10.419 | 89.581 | 6.340 (no) | 5.414 | 94.586 | 16.837 | 83.163 | 0.556 |
| std2 | 55 | 1.692 | 98.308 | 0.445 (yes) | 3.781 | 96.219 | 3.501 | 96.499 | 0.000 |

## Unscored warm-up rungs N = 15 and N = 35

Published as measured, without bands; they never enter the pass rule. The v3 predictions recorded for them in `freeze/predictions.json` (`unscoredPredictions`, information only) are the same per-arm values as N = 55.

| Arm | N | Rung | Node mem peak % (v3 prediction) | Pod mem peak % (v3 prediction) | Probe p50 ms (v3 prediction) | Probe p95 ms (v3 prediction, informational) | Probe failure % (v3 prediction 5.0) | OOM or restart, reps (v3 prediction yes) |
| --- | ---: | ---: | --- | --- | --- | --- | --- | --- |
| med | 15 | 1 | 65.415 (54.511) | 18.386 (16.801) | 3.199 (3.502) | 53.947 (8.126) | 2.222 | yes, 3/3 |
| med | 35 | 2 | 68.730 (54.511) | 17.134 (16.801) | 3.245 (3.502) | 269.026 (8.126) | 4.444 | yes, 3/3 |
| std2 | 15 | 1 | 71.695 (26.760) | 17.788 (17.870) | 3.225 (3.133) | 4.786 (7.307) | 1.111 | 1/3 |
| std2 | 35 | 2 | 26.309 (26.760) | 17.356 (17.870) | 3.077 (3.133) | 5.044 (7.307) | 5.556 | yes, 3/3 |

Spread across the 3 reps (min / max / CV):

| Arm | N | Node mem peak % | Pod mem peak % | Probe p50 ms | Probe p95 ms | Probe failure % |
| --- | ---: | --- | --- | --- | --- | --- |
| med | 15 | 58.899 / 69.898 / 0.072 | 17.724 / 19.675 / 0.050 | 3.121 / 3.270 / 0.019 | 7.271 / 142.573 / 1.162 | 1.667 / 3.333 |
| med | 35 | 56.813 / 79.830 / 0.137 | 16.771 / 17.680 / 0.023 | 3.001 / 3.531 / 0.067 | 7.055 / 759.942 / 1.291 | 3.333 / 5.000 |
| std2 | 15 | 69.787 / 72.763 / 0.019 | 17.776 / 17.810 / 0.001 | 3.176 / 3.267 / 0.012 | 4.261 / 5.214 / 0.083 | 0.000 / 1.667 |
| std2 | 35 | 25.927 / 26.563 / 0.011 | 16.510 / 17.792 / 0.035 | 2.937 / 3.337 / 0.060 | 4.293 / 5.539 / 0.107 | 5.000 / 6.667 |

## Observations

1. **Probe p50 stayed stable while probe p95 swung widely, as the preregistration expected.** Across all 18 reps, probe p50 was 2.937 to 3.531 ms. Probe p95 ranged from 4.261 ms to 759.942 ms, and at the scored rung its 3-rep means were 13.360 ms (med) and 96.171 ms (std2) against 8.126 and 7.307 ms predicted. The preregistration disclosed that probe p95 is dominated by a few slow successful probes around the restart, which is why this holdout scores probe p50.
2. **The short guest-memory bursts tied to VM uptime appeared on the unscored warm-up rungs, where earlier campaigns saw them.** Rung 1 (N = 15) started 9.1 to 10.4 minutes after apply start: std2 peaked at 72.534%, 69.787% and 72.763% at 10.8 to 11.2 minutes after apply start, and med r2 and r3 peaked at 69.898% and 67.447% at 10.7 and 11.0 minutes (med r1 peaked at 58.899%). On rung 2 (N = 35), med r3 peaked at 69.548% at 38.0 minutes after apply start; med r2 peaked at 79.830% at 37.9 minutes, not flagged as a single-sample spike. These line up with the 10.8-minute (std2) and 37.6-39.9-minute (med) bursts described in `../../PREREGISTRATION.md`.
3. **One scored rep had a guest-memory burst inside the scored window.** med N = 55 r3 peaked at 74.192% at 65.0 minutes after apply start, a single-sample spike with the pod at about 8.3 MiB; its other two reps peaked at 54.344% and 54.017%. The 3-rep mean, 60.851%, is 10.419% above the prediction and passes. The preregistration disclosed this residual risk. std2 N = 55 showed no such burst (26.054% to 26.765%).
4. **High-variance flag (CV above 0.25):** neither scored cell is flagged. Driver CPU peaked at 5.353% or less in any rep (limit 70%), so none of these reps is a runner fault.
5. **No replacements.** All 6 applies were valid on the first attempt.

## Per-rep values

`measured.csv` has one row per rep with the scored metrics and diagnostics (node and pod memory, probe latency and failures, restarts and termination reasons, OOM counters, burst outcomes, driver CPU, event-loop delay). `per-rep-table.csv` adds per-rep diagnostics for the node-memory peaks (minutes after apply start, pod memory at the peak sample, next-highest sample, single-sample spike flag, liveness-kill and restart times).

| Arm | N | Rep | Role | Node mem peak % | Pod mem peak % (MiB) | Probe p50 ms | Probe p95 ms | Probe failure % | Restarts (reason) | Liveness kill, s after burst | Burst accepted / other |
| --- | ---: | --- | --- | ---: | --- | ---: | ---: | ---: | --- | ---: | --- |
| med | 15 | r1 | unscored | 58.899 | 19.675 (402.9) | 3.207 | 7.271 | 3.333 | 1 (Error, exit 137) | 25.6 | 15 / 0 |
| med | 15 | r2 | unscored | 69.898 | 17.758 (363.7) | 3.121 | 142.573 | 1.667 | 1 (Error, exit 137) | 28.1 | 15 / 0 |
| med | 15 | r3 | unscored | 67.447 | 17.724 (363.0) | 3.270 | 11.998 | 1.667 | 1 (Error, exit 137) | 21.5 | 15 / 0 |
| std2 | 15 | r1 | unscored | 72.534 | 17.810 (364.8) | 3.231 | 4.883 | 0.000 | 1 (Error, exit 137) | 23.6 | 15 / 0 |
| std2 | 15 | r2 | unscored | 69.787 | 17.777 (364.1) | 3.267 | 4.261 | 1.667 | 0 | | 15 / 0 |
| std2 | 15 | r3 | unscored | 72.763 | 17.776 (364.0) | 3.176 | 5.214 | 1.667 | 0 | | 15 / 0 |
| med | 35 | r1 | unscored | 56.813 | 16.952 (347.2) | 3.531 | 7.055 | 5.000 | 1 (Error, exit 137) | 25.8 | 29 / 6 |
| med | 35 | r2 | unscored | 79.830 | 17.680 (362.1) | 3.001 | 759.942 | 5.000 | 1 (Error, exit 137) | 28.6 | 30 / 5 |
| med | 35 | r3 | unscored | 69.548 | 16.771 (343.5) | 3.203 | 40.081 | 3.333 | 1 (Error, exit 137) | 28.6 | 30 / 5 |
| std2 | 35 | r1 | unscored | 26.437 | 16.510 (338.1) | 2.956 | 5.539 | 5.000 | 1 (Error, exit 137) | 25.9 | 29 / 6 |
| std2 | 35 | r2 | unscored | 26.563 | 17.766 (363.9) | 3.337 | 5.299 | 5.000 | 1 (Error, exit 137) | 26.4 | 30 / 5 |
| std2 | 35 | r3 | unscored | 25.927 | 17.792 (364.4) | 2.937 | 4.293 | 6.667 | 1 (Error, exit 137) | 30.0 | 31 / 4 |
| med | 55 | r1 | scored | 54.344 | 17.800 (364.6) | 3.004 | 9.941 | 5.000 | 1 (Error, exit 137) | 29.9 | 31 / 24 |
| med | 55 | r2 | scored | 54.017 | 17.791 (364.4) | 2.960 | 22.282 | 5.000 | 1 (Error, exit 137) | 23.5 | 29 / 26 |
| med | 55 | r3 | scored | 74.192 | 17.697 (362.4) | 3.028 | 7.858 | 6.667 | 1 (Error, exit 137) | 27.6 | 30 / 25 |
| std2 | 55 | r1 | scored | 26.765 | 17.664 (361.8) | 3.280 | 77.573 | 3.333 | 1 (Error, exit 137) | 28.0 | 30 / 25 |
| std2 | 55 | r2 | scored | 26.125 | 16.217 (332.1) | 3.516 | 202.697 | 5.000 | 1 (Error, exit 137) | 28.3 | 30 / 25 |
| std2 | 55 | r3 | scored | 26.054 | 17.776 (364.1) | 2.944 | 8.243 | 6.667 | 1 (Error, exit 137) | 30.0 | 31 / 24 |

No burst request was rejected (0 rejected in every rep).

## Redaction disclosure

Export redaction of the returned bundle replaced the epoch-millisecond job timestamps (`queuedAt`/`startedAt`/`completedAt`, and `queuedAtMs`/`startedAtMs`/`completedAtMs` in the collects) with a bare, unquoted `REDACTED` in the jobs data of two reps on the unscored rung 1: **std2 N = 15 r2 and r3**. This affects 4 files:

- `collects/k3s-burst-holdout-v3-r2-std2-20261219-k3s-burst-holdout-15.collect.json` (45 bare values)
- `collects/k3s-burst-holdout-v3-r3-std2-20261219-k3s-burst-holdout-15.collect.json` (45 bare values)
- `raw/k3s-burst-holdout-v3-r2-std2-20261219/k3s-burst-holdout-v3-r2-std2-20261219-k3s-burst-holdout-15/jobs.json` (45 bare values)
- `raw/k3s-burst-holdout-v3-r3-std2-20261219/k3s-burst-holdout-v3-r3-std2-20261219-k3s-burst-holdout-15/jobs.json` (45 bare values)

These 4 files are committed **exactly as returned** and do not parse as JSON. The official scorer stops with a JSON error on the collects as returned. No other committed file has a bare `REDACTED`.

To score, repaired copies were made, and they are committed separately under `scoring-input/`:

- `scoring-input/collects/`: the 18 collects, with the 2 affected collects repaired by replacing each bare `REDACTED` with `null`. The other 16 are byte-identical to `collects/`.
- `scoring-input/raw/`: the raw files, with the 2 affected `jobs.json` repaired by replacing each bare `REDACTED` with `0`; in the same step the 15 `failedAt` values that were `null` became `0`, and the JSON was rewritten without spaces after `:` and `,`. The other raw files are byte-identical to `raw/`.

Jobs are not a scored metric, and the per-job seconds-after-t0 fields (`queuedS`, `startedS`, `completedS`) are unchanged. The scorer run on `scoring-input/` with `--raw-root` reports `problems: []`, and a recompute on the 16 collects whose files parse as returned also reports no mismatches. The returned bundle is kept unchanged as evidence outside this repository.

## Files

- `scores.json`: output of `scripts/k3s_burst_score.py` against the after-fit `freeze/predictions.json` (schema `cwm-bench/k3s-burst-scores/v1`), run on `scoring-input/`. Rungs 1 and 2 are reported under `unscoredCells`; probe p95 is reported under `informationalMetrics`.
- `measured.csv`: per-rep measured values and diagnostics, same columns as the holdout-v1 and holdout-v2 results, read from `scoring-input/collects/`.
- `per-rep-table.csv`: per-rep values with node-memory peak diagnostics and the rung role.
- `collects/`: the 18 redacted `run-k3s/1` collect JSONs, as returned (2 of them unparseable, see above).
- `raw/`: the redacted raw files of the 18 rungs as returned (raw k6 output as `k6.json.gz`, 1 s guest `samples.csv`, pod state, events, kernel OOM log, per-job log, driver CPU, metadata), laid out as `<apply id>/<apply id>-<scenario>/`. 2 `jobs.json` files are unparseable, see above. Export redaction replaced identifiers inside some raw files, so the SHA-256 of the `events.json` and `k6.json.gz` files differs from the `rawFiles.sha256` recorded in the collects; the unredacted originals are kept privately as evidence.
- `scoring-input/`: the repaired copies of `collects/` and `raw/` used for scoring, laid out the same way.
- `redaction_scan.sh`: privacy scan of this directory, including gzip contents.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k3s-burst-holdout-v3/results/holdout-20261219
python3 scripts/k3s_burst_score.py \
  --predictions typical/k3s-burst-holdout-v3/freeze/predictions.json \
  --raw-root $R/scoring-input/raw --collects $R/scoring-input/collects \
  --out /tmp/k3s-burst-holdout-v3-scores.json
cmp /tmp/k3s-burst-holdout-v3-scores.json $R/scores.json

bash $R/redaction_scan.sh $R
(cd $R && sha256sum -c SHA256SUMS)
```

## Cleanup

All 6 applies were destroyed, each with no leftovers. The final cleanup check at 2026-12-19 18:22 ET (23:22:13Z) found 0 k3s-burst leftovers. The preregistered 24-hour read-only sweep is due 2026-12-20 18:22 ET.

## Notes

- Cost is not scored. Per-rung cost is `null` in every collect. The runner's estimate for the campaign was about $1.21 (17.85 VM hours), against the $25 soft cap.
- `CWM_ENABLE_K3S_BURST_FIT_V1` stays OFF until it is enabled separately, and this PR does not add K3s-burst to the accuracy page.
- This PR does not edit `PIN.md`, `PREREGISTRATION.md`, `freeze/` or any measurement code.
