# k3s-burst-fit-v1 results (fit, in-sample): paid fit campaign, 2026-12-17

**These are fit (in-sample) results.** This campaign is calibration data for the single-node K3s queued-job burst workload class on GCP e2 machines, preregistered in `../../PREREGISTRATION.md`. It is not a holdout and is never reported as one. There is **no composite score** in this campaign (scoring rule 8): every metric, rung and arm is reported separately. The holdout that tests the fit is `../../../k3s-burst-holdout-v1/` (N = 30 and 50), which has not run.

- Measurement pin: `9bcda16aedea87c13aa8079b2036adcd242ef8c6` (adapter **1.11.1**), run from checkout `9dd90aa4a8d4aeb01e7327170921551685fdf1e2`. Every collect records `measurementSha` `9bcda16a...` and `adapterVersion` `1.11.1`.
- Before-predictions: `../../freeze/predictions.json` (SHA-256 `e472823e269d4b1cfa7876e1b6fcca7b3f2626e2749b085e91a1e4fef3d4629b`), frozen **2026-12-16 18:10 ET** (23:10:38Z) on engine **1.2.94** (engine commit `39c72a64a871`). Flags at freeze: `CWM_ENABLE_GCP_FIT_V1`, `CWM_RAMP_GAP_NOT_ERRORS` and `CWM_ENABLE_OCI_FIT_V1` all true; the scorer reports no flag change since the freeze.
- Valid applies: 6 of 6, 0 replacements, all in `us-central1-c`: `k3s-burst-fit-v1-r{1,2,3}-{med,std2}-20261217`. 18 of 18 rung collects are valid; `collects-invalid` is empty. Attempts under the earlier pins produced no collect and are not scored or pooled.
- Scoring: `scripts/k3s_burst_score.py` from the checkout above, run on the 18 collects with `--raw-root` pointing at the redacted raw files. It reports no problems (`problems: []`), so every measured value recomputed from the raw files matches its collect. `scores.json` is its output, byte-identical to the scoring run on the returned bundle.
- Redacted bundle returned by the runner: `k3s-burst-fit-v1-paid-redacted.tar.gz`, SHA-256 `eef7146efd3fe4eb36242b2c3279c91dc11fe2d9f6b98c17f0f968fe230717da`. The bundle itself is not committed.

## Summary

At burst sizes **N = 20 and N = 40, the workload pod was restarted in every rep, on both arms (12 of 12 reps)**. At N = 10 it was never restarted (0 of 6 reps). The restart was a **liveness-probe kill, not memory exhaustion**:

- In each of the 12 reps, Kubernetes events record `Liveness probe failed` with count 3 (`/healthz` ... `context deadline exceeded`) and `Container k3s-burst failed liveness probe, will be restarted`, **20.4 s to 30.9 s after the burst started**. The container's last termination is `Error`, exit code 137.
- Pod memory (cgroup `memory.peak`) peaked at **15.7% to 19.7% of the 2 GiB limit** (322.5 to 403.8 MiB) across all 18 reps. There were **zero** pod cgroup OOM kills, zero node OOM lines and zero K3s service restarts.
- The workload runs each job's fixed hashing work on the Node.js main thread (`app-k3s-burst/src/server.js`). The liveness and readiness probes use a 1 s timeout with failure threshold 3, every 10 s. The interpretation consistent with these observations is that the CPU-bound jobs kept the event loop busy long enough for three consecutive 1 s `/healthz` probes to time out. The event-loop delay read after each rung (`/metrics`, reported not scored) does not cover this directly, because the restarted pod resets it.
- Job outcomes before the restart, from the `jobs_completed` counter in the probe responses: at N = 10 all 10 jobs completed in every rep; at N = 20, 19 or 20 of 20 jobs had completed before the restart in each rep; at N = 40, 5 or 6 jobs had completed, and 10 to 15 of the 40 `POST /jobs` requests returned 502. The per-job log (`GET /jobs/log`) read after the rung comes from the restarted pod, so the collects record 0 completed jobs at N = 20 and 40.
- Probe failures in the scored window were almost all 503/502 responses during the restart window.

The before-predictions do not predict restarts, probe failure rate or pod memory (all `null`, reported as "not predicted"). The engine's before-predictions did not anticipate this failure mode.

## Cell results: 3-rep means against the before-predictions (fit, in-sample)

Bands for relative metrics: pass at most 20%, marginal above 20% and at most 35%, fail above 35%. "np" means not predicted.

| Arm | N | Node mem peak % (pred) | Band | Pod mem peak % of limit (pred) | Probe p95 ms (pred 10) | Band | Probe failure % (pred) | OOM or restart, reps (pred) |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- |
| med (e2-medium) | 10 | 59.58 (62.5) | pass | 16.55 (np) | 5.04 | fail | 0.00 (np) | no, 0/3 (np) |
| med (e2-medium) | 20 | 62.59 (62.5) | pass | 16.85 (np) | 72.15 | fail | 3.89 (np) | **yes, 3/3** (np) |
| med (e2-medium) | 40 | 54.07 (62.5) | pass | 16.72 (np) | 6.45 | fail | 5.00 (np) | **yes, 3/3** (np) |
| std2 (e2-standard-2) | 10 | 53.00 (31.25) | fail | 17.59 (np) | 5.14 | fail | 0.56 (np) | no, 0/3 (np) |
| std2 (e2-standard-2) | 20 | 26.46 (31.25) | pass | 17.24 (np) | 151.22 | fail | 2.78 (np) | **yes, 3/3** (np) |
| std2 (e2-standard-2) | 40 | 26.31 (31.25) | pass | 17.20 (np) | 6.72 | fail | 5.00 (np) | **yes, 3/3** (np) |

Spread across the 3 reps (min / max / CV):

| Arm | N | Node mem peak % | Pod mem peak % | Probe p95 ms | Probe failure % |
| --- | ---: | --- | --- | --- | --- |
| med | 10 | 54.22 / 66.15 / 0.083 | 15.76 / 17.76 / 0.052 | 4.41 / 5.39 / 0.089 | 0.00 / 0.00 |
| med | 20 | 53.08 / 79.63 / 0.193 | 16.22 / 18.02 / 0.049 | 4.53 / 206.84 / **1.320** | 3.33 / 5.00 |
| med | 40 | 53.11 / 54.60 / 0.013 | 16.18 / 17.76 / 0.044 | 5.34 / 7.69 / 0.149 | 5.00 / 5.00 |
| std2 | 10 | 26.94 / 70.39 / **0.354** | 15.75 / 19.72 / 0.093 | 3.83 / 7.18 / **0.284** | 0.00 / 1.67 |
| std2 | 20 | 26.29 / 26.76 / 0.008 | 16.17 / 17.78 / 0.044 | 3.98 / 444.87 / **1.373** | 1.67 / 3.33 |
| std2 | 40 | 26.16 / 26.53 / 0.006 | 16.15 / 17.77 / 0.043 | 5.82 / 7.21 / 0.095 | 5.00 / 5.00 |

Relative error and accuracy, as computed by the scorer:

| Arm | N | Node mem delta % | Node mem accuracy % | Node mem abs. delta pp (within 2 pp) | Probe p95 delta % | Probe p95 accuracy % |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| med | 10 | 4.90 | 95.11 | 2.92 (no) | 98.33 | 1.67 |
| med | 20 | 0.14 | 99.86 | 0.09 (yes) | 86.14 | 13.86 |
| med | 40 | 15.60 | 84.40 | 8.43 (no) | 55.08 | 44.92 |
| std2 | 10 | 41.04 | 58.96 | 21.75 (no) | 94.45 | 5.55 |
| std2 | 20 | 18.10 | 81.90 | 4.79 (no) | 93.39 | 6.61 |
| std2 | 40 | 18.78 | 81.22 | 4.94 (no) | 48.71 | 51.29 |

## Observations

1. **Probe p95 failed in all 6 cells.** The before-prediction is a flat 10 ms in every cell. Measured means are 5.04, 6.45, 5.14 and 6.72 ms on med 10, med 40, std2 10 and std2 40, where the prediction is about twice the measured value. On the two N = 20 cells the means are 72.15 ms (med) and 151.22 ms (std2), each driven by a single slow rep: med 20 r2 at 206.84 ms and std2 20 r3 at 444.87 ms; the other two reps of each cell are 4.5 to 5.1 ms. Probe p95 counts completed probes only, so probes that failed during the restart are not in it.
2. **Short guest memory spikes outside the pod set some node-memory peaks.** In a few reps the 1 s guest samples show node used memory jumping for about 2 to 3 s and then returning, while pod memory stayed flat. Examples: std2 10 r1 peaked at 4736 MiB (61.68%) at 108.8 s and std2 10 r3 at 5405 MiB (70.39%) at 90.2 s, against about 1850 MiB in neighbouring samples; med 20 r2 peaked at 2908 MiB (79.63%) at 144.2 s, after the pod had restarted (pod memory about 8 MiB); med 10 r2 peaked at 2416 MiB (66.15%) at 297.1 s. These spikes drive the std2 10 node-memory fail and its high-variance flag. A diagnostic spike-robust peak (maximum of 5-sample rolling medians, **not** the preregistered metric) gives a std2 10 mean of 30.44% instead of 53.00%. **The official preregistered values are retained unchanged.** The archive has no guest logs that identify what caused the spikes.
3. **High-variance flags (CV above 0.25)** are raised on med 20 probe p95 (1.320), std2 10 node memory (0.354) and probe p95 (0.284), and std2 20 probe p95 (1.373). A flag never changes a band. Driver CPU peaked at 4.65% or less in the scored window of every rung (limit 70%), so none of these reps is a runner fault.
4. **Node memory on e2-medium** measured 54 to 63% across the ladder against a flat 62.5% prediction (pass in all three cells). On e2-standard-2 the prediction is a flat 31.25%; N = 20 and 40 measured about 26.3 to 26.5% (pass), and N = 10 measured 53.00% (fail) because of the spikes in item 2.

## Per-rep values

`measured.csv` has one row per rep with the scored metrics and diagnostics (node and pod memory, probe latency and failures, restarts and termination reasons, OOM counters, burst outcomes, driver CPU, event-loop delay).

| Arm | N | Rep | Node mem peak % | Pod mem peak % (MiB) | Probe p95 ms | Probe failure % | Restarts (reason) | Liveness kill, s after burst | Burst accepted / 502 |
| --- | ---: | --- | ---: | --- | ---: | ---: | --- | ---: | --- |
| med | 10 | r1 | 54.223 | 16.142 (330.6) | 4.407 | 0.000 | 0 | none | 10 / 0 |
| med | 10 | r2 | 66.148 | 15.755 (322.7) | 5.391 | 0.000 | 0 | none | 10 / 0 |
| med | 10 | r3 | 58.380 | 17.759 (363.7) | 5.328 | 0.000 | 0 | none | 10 / 0 |
| med | 20 | r1 | 53.082 | 16.318 (334.2) | 4.531 | 5.000 | 1 (Error) | 28.9 | 20 / 0 |
| med | 20 | r2 | 79.627 | 16.223 (332.2) | 206.837 | 3.333 | 1 (Error) | 29.6 | 20 / 0 |
| med | 20 | r3 | 55.050 | 18.022 (369.1) | 5.079 | 3.333 | 1 (Error) | 30.3 | 20 / 0 |
| med | 40 | r1 | 53.109 | 16.177 (331.3) | 7.689 | 5.000 | 1 (Error) | 26.7 | 29 / 11 |
| med | 40 | r2 | 54.596 | 16.236 (332.5) | 6.314 | 5.000 | 1 (Error) | 21.6 | 25 / 15 |
| med | 40 | r3 | 54.496 | 17.760 (363.7) | 5.342 | 5.000 | 1 (Error) | 28.4 | 30 / 10 |
| std2 | 10 | r1 | 61.680 | 17.302 (354.3) | 4.414 | 0.000 | 0 | none | 10 / 0 |
| std2 | 10 | r2 | 26.942 | 15.746 (322.5) | 3.832 | 0.000 | 0 | none | 10 / 0 |
| std2 | 10 | r3 | 70.391 | 19.717 (403.8) | 7.182 | 1.667 | 0 | none | 10 / 0 |
| std2 | 20 | r1 | 26.755 | 17.773 (364.0) | 3.981 | 3.333 | 1 (Error) | 20.4 | 20 / 0 |
| std2 | 20 | r2 | 26.293 | 16.170 (331.2) | 4.796 | 3.333 | 1 (Error) | 30.9 | 20 / 0 |
| std2 | 20 | r3 | 26.332 | 17.775 (364.0) | 444.873 | 1.667 | 1 (Error) | 29.5 | 20 / 0 |
| std2 | 40 | r1 | 26.235 | 17.773 (364.0) | 7.147 | 5.000 | 1 (Error) | 26.4 | 29 / 11 |
| std2 | 40 | r2 | 26.164 | 16.153 (330.8) | 5.821 | 5.000 | 1 (Error) | 26.8 | 27 / 13 |
| std2 | 40 | r3 | 26.530 | 17.686 (362.2) | 7.206 | 5.000 | 1 (Error) | 27.7 | 30 / 10 |

## Files

- `scores.json`: output of `scripts/k3s_burst_score.py` (schema `cwm-bench/k3s-burst-scores/v1`).
- `measured.csv`: per-rep measured values and diagnostics.
- `collects/`: the 18 redacted `run-k3s/1` collect JSONs, as returned.
- `raw/`: the redacted raw files of the 18 rungs (raw k6 output as `k6.json.gz`, 1 s guest `samples.csv`, pod state, events, kernel OOM log, per-job log, driver CPU, metadata), laid out as `<apply id>/<apply id>-<scenario>/` for `--raw-root`. Export redaction replaced identifiers inside some raw files, so their SHA-256 differs from the `rawFiles.sha256` recorded in the collects; the unredacted originals are kept privately as evidence. The measured values are unaffected: the scorer's recompute from these files matches every collect.
- `redaction_scan.sh`: privacy scan of this directory, including gzip contents.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
python3 scripts/k3s_burst_score.py \
  --predictions typical/k3s-burst-fit-v1/freeze/predictions.json \
  --raw-root typical/k3s-burst-fit-v1/results/fit-20261217/raw \
  --collects typical/k3s-burst-fit-v1/results/fit-20261217/collects \
  --out /tmp/k3s-burst-fit-v1-scores.json
cmp /tmp/k3s-burst-fit-v1-scores.json typical/k3s-burst-fit-v1/results/fit-20261217/scores.json
```

## Cleanup

All 6 applies were destroyed. The final cleanup check at 2026-12-17 12:56 ET (17:56:20Z) found 0 k3s-burst instances, networks, disks, firewall rules or addresses, and empty Terraform state. The preregistered 24-hour read-only sweep is due 2026-12-18 12:56 ET.

## Notes

- Cost is not scored. Per-rung cost is `null` in every collect. The runner's estimate for the campaign was about $1.41 (17.70 VM hours), against the $25 soft cap.
- This PR does not edit `PIN.md`, `PREREGISTRATION.md`, `freeze/` or any measurement code.
- Next, under "After the fit" in the preregistration: declare the fit form, fit on these fit-rung means only, then freeze after-fit predictions for the N = 30 and 50 holdout.
