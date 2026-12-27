# k3s-mem-burst-holdout-v2 results (holdout): paid blind holdout campaign, 2026-12-26

**These are holdout results.** This campaign is the blind holdout (v2) for the `k3s-mem-burst` workload class, node-headroom memory exhaustion (kernel OOM kill or kubelet eviction) on a single-node K3s control plane under queued-job memory bursts on GCP e2 machines. It tests the revised `k3s-mem-burst-fit-v1` calibration (`node-headroom-oom-pod-ceiling-v2`) on the disjoint ladder N = 15, 30 and 55, preregistered in `../../PREREGISTRATION.md`. All three rungs are scored on both arms. Nothing here is fit data, and nothing here is used to refit. There is **no composite score**: every metric, rung and arm is reported separately.

**Outcome: the holdout passed** under the preregistered rule (`../../PREREGISTRATION.md`, "Scoring and pass rule"), applied literally:

| Gate | Required | Result |
| --- | --- | --- |
| Completeness | 18 of 18 valid collects (6 cells x 3 reps) | 18 of 18, pass |
| Binary OOM / no-OOM classification | 6 of 6 cells exact hits | 6 of 6, pass |
| Scored relative metric-cells | all 17 pass or marginal, 0 fail | 16 pass, 1 marginal, 0 fail, pass |
| Probe failure rate separation | 6 of 6 cells pass | 6 of 6, pass |

The single marginal cell is `med` (e2-medium) N = 55 pod memory, at 20.64% relative error (marginal is above 15% and at most 25%). `CWM_ENABLE_K3S_MEM_BURST_FIT_V1` is still **OFF**, and this workload is not on the accuracy page; this PR does not change either.

- Measurement pin: `f473debd9523d1680decfdd6f8678c6005d841d0` (PR #105 merge commit, adapter **1.16.0**), run from checkout `8277f689199e4bbd52fe5b6c83d09cc7d49b5845` (PR #106 merge commit, which adds this preregistration, `PIN.md` and the frozen predictions). Every collect records `measurementSha` `f473debd...`, `adapterVersion` `1.16.0`, `campaign` `k3s-mem-burst-holdout-v2` and `split` `holdout`. No measurement code changed between the pin and the checkout.
- Workload: `app-k3s-mem-burst/workload.json` SHA-256 `2170db0b40f9cce58437972647530c1737daf7d2a6f36310e1a22d035194fa0f` (pod memory limit 6144 MiB, 64 MiB per job held for 15 s, job concurrency 64). Load script: `load/k3s-mem-burst.js` SHA-256 `bbd0e25e513be2e957c19041c8e8bf880609866d4c3436b725c6601dc662ccf1`.
- Frozen blind predictions (scored): `../../freeze/predictions.json` (SHA-256 `2d95a00be7d7d914e3c0a40d45a727d17e18a2a5c5d1de2779e30f43094ff5b3`), frozen **2026-12-26 10:32 ET** (15:32:54Z) on engine **1.2.97** (engine commit `07d16a19303e`), fit method `k3s-mem-burst-fit-v1/node-headroom-oom-pod-ceiling-v2`. Preregistration SHA-256 `4a04990107a67af8fe6f090f7f49f11a3562caa0d87d8855e5f33f0eac50e05e`; both match `../../PIN.md`.
- Valid applies: 6 of 6 (3 reps x 2 arms), all in `us-central1-c`: `k3s-mem-burst-holdout-v2-r1-med-20261226`, `k3s-mem-burst-holdout-v2-r1-std2-20261226`, `k3s-mem-burst-holdout-v2-r2-med-20261226`, `k3s-mem-burst-holdout-v2-r2-std2-20261226`, `k3s-mem-burst-holdout-v2-r3-meda-20261226`, `k3s-mem-burst-holdout-v2-r3-std2-20261227`. 18 of 18 rung collects of these applies are valid (`validity.valid` true, `validity.reasons` empty). On every apply the rungs ran in ascending order 15 -> 30 -> 55, and each rung's collect finished before the next rung started. One earlier apply was replaced (see "Replaced apply"). The campaign ran from 2026-12-26 10:43 ET (15:43:59Z) to 21:12 ET (2026-12-27 02:12:34Z).
- Scoring: offline, from the redacted collects and raw `samples.csv`, with `score.py` in this directory, which is not part of the pinned measurement code. It recomputes the burst-plateau node memory with the preregistered fit-v1 caveat-1 rule and applies the pass rule. `scores.json` is its output.
- Redacted bundle returned by the runner: SHA-256 `0fa2dc10d857802c5e38fd53103149e4e06d7aadc0ac7b1996e04cf40588d4d9`; the 18 redacted collects were also returned separately, SHA-256 `52f6cd0219c75db443e84a1b31494e3750bc7a17a42becca3eb08c58941762b5`. The private unredacted raw archive (SHA-256 `15adfcb80c80196970d4276fe955bf5de7574c61f2c6b1da27cb86c1e6dddc2b`) is kept as evidence and is not published. The bundles themselves are not committed.

## Summary

- **e2-medium at N = 55: node-headroom kernel OOM kill, predicted and observed.** All 3 reps record a global OOM kill (`oom-kill:constraint=CONSTRAINT_NONE ... global_oom`) of the workload's `node` process in the kernel log, 5 node-level OOM lines and 2 pod cgroup OOM kills each, and a `SystemOOM` node event. `oomKilledCount` is 1 on `r1-med` and `r2-med`; on `r3-meda` the container termination is recorded as `Error` (exit 137), so `oomKilledCount` is 0, but the kernel log shows the same global OOM kill 917.0 s after the burst. The cell indicator is 2 of 3 reps (>= 0.5), so the cell is **Yes**, a hit. There was no kubelet eviction and no K3s service restart. The kill came 1041.5 s (r1), 6.6 s (r2) and 917.0 s (r3-meda) after the burst.
- **The other five cells did not OOM**, as predicted: 0 OOM kills, evictions or restarts in all 15 rung reps, 0 scored probe failures, and all N jobs completed.
- Every non-OOM pod memory and burst-plateau node memory cell is within 1.73% of its prediction, and every non-OOM probe p50 cell is within 7.64%.
- Scored probe failure rate is 0% on all 5 non-OOM cells, and 66.111% on e2-medium N = 55 (frozen point 56.667%), above the 10.0% separation threshold.

## Scored cells: 3-rep means against `freeze/predictions.json`

Relative error bands: pass at most 15%, marginal above 15% and at most 25%, fail above 25%. Node memory is the burst-plateau value. Rep values are in order r1, r2, r3 (r3-meda for `med`).

| Arm | N | Metric | Predicted | Measured mean | Rep values | Rel. err | Verdict |
| --- | ---: | --- | ---: | ---: | --- | ---: | --- |
| med | 15 | pod mem % | 15.826 | 15.838 | 15.867, 15.823, 15.825 | 0.08% | PASS |
| med | 15 | node plateau % | 71.566 | 72.185 | 71.577, 72.481, 72.497 | 0.87% | PASS |
| med | 15 | probe p50 ms | 3.6425 | 3.553 | 3.511, 3.493, 3.656 | 2.45% | PASS |
| med | 30 | pod mem % | 31.506 | 31.608 | 31.708, 31.553, 31.562 | 0.32% | PASS |
| med | 30 | node plateau % | 96.050 | 94.390 | 95.966, 94.568, 92.635 | 1.73% | PASS |
| med | 30 | probe p50 ms | 3.6425 | 3.381 | 3.286, 3.407, 3.449 | 7.19% | PASS |
| med | 55 | pod mem % | 38.789 | 30.782 | 26.852, 38.777, 26.718 | 20.64% | **MARGINAL** |
| med | 55 | node plateau % | 99.461 | 90.988 | 99.673, 73.646, 99.644 | 8.52% | PASS |
| med | 55 | probe p50 ms | 3.6425 | 10.611 | 18.825, 3.255, 9.754 | 191.32% | informational |
| std2 | 15 | pod mem % | 15.842 | 15.855 | 15.852, 15.861, 15.852 | 0.08% | PASS |
| std2 | 15 | node plateau % | 35.307 | 35.104 | 34.729, 35.461, 35.122 | 0.57% | PASS |
| std2 | 15 | probe p50 ms | 3.412 | 3.673 | 3.455, 3.542, 4.021 | 7.64% | PASS |
| std2 | 30 | pod mem % | 31.522 | 31.517 | 31.519, 31.515, 31.517 | 0.02% | PASS |
| std2 | 30 | node plateau % | 47.769 | 47.316 | 47.431, 46.943, 47.574 | 0.95% | PASS |
| std2 | 30 | probe p50 ms | 3.412 | 3.378 | 3.287, 3.336, 3.510 | 1.01% | PASS |
| std2 | 55 | pod mem % | 57.655 | 57.658 | 57.660, 57.660, 57.654 | 0.01% | PASS |
| std2 | 55 | node plateau % | 68.538 | 68.242 | 68.158, 68.142, 68.427 | 0.43% | PASS |
| std2 | 55 | probe p50 ms | 3.412 | 3.361 | 3.425, 3.272, 3.387 | 1.48% | PASS |

17 scored relative metric-cells: 16 PASS, 1 MARGINAL, 0 FAIL. Probe p50 on `med` N = 55 is informational and unscored, as preregistered for the OOM-predicted cell.

## OOM / no-OOM classification

A rep has a node-headroom OOM event if `oomKilledCount >= 1` or `evictedCount >= 1`; a cell is **Yes** if at least 2 of 3 reps have one.

| Arm | N | Predicted | oomKilledCount / evictedCount per rep (r1, r2, r3) | Kernel global OOM kill of `node` | Measured | Hit |
| --- | ---: | --- | --- | --- | --- | --- |
| med | 15 | No | 0/0, 0/0, 0/0 | 0 of 3 | No | yes |
| med | 30 | No | 0/0, 0/0, 0/0 | 0 of 3 | No | yes |
| med | 55 | Yes | 1/0, 1/0, 0/0 | **3 of 3** | Yes (2 of 3 by counter) | yes |
| std2 | 15 | No | 0/0, 0/0, 0/0 | 0 of 3 | No | yes |
| std2 | 30 | No | 0/0, 0/0, 0/0 | 0 of 3 | No | yes |
| std2 | 55 | No | 0/0, 0/0, 0/0 | 0 of 3 | No | yes |

On `med` N = 55 the failure is node-headroom OOM, not liveness-probe starvation: the kernel log of every rep shows the global OOM kill of the workload process, and the pod limit (6144 MiB) was never reached.

## Probe failure rate separation

| Arm | N | Rule | Measured mean | Rep values | Frozen point | Result |
| --- | ---: | --- | ---: | --- | ---: | --- |
| med | 15 | <= 5.0% | 0.000% | 0, 0, 0 | 0 | PASS |
| med | 30 | <= 5.0% | 0.000% | 0, 0, 0 | 0 | PASS |
| med | 55 | >= 10.0% | 66.111% | 98.333, 1.667, 98.333 | 56.667 | PASS |
| std2 | 15 | <= 5.0% | 0.000% | 0, 0, 0 | 0 | PASS |
| std2 | 30 | <= 5.0% | 0.000% | 0, 0, 0 | 0 | PASS |
| std2 | 55 | <= 5.0% | 0.000% | 0, 0, 0 | 0 | PASS |

## Per-rep values

`measured.csv` has one row per rung rep with the collected metrics, the burst-plateau diagnostic, OOM counters, probe results, burst and job outcomes and driver CPU.

| Apply | N | Node mem peak % collected | Node mem peak % burst plateau | Pod mem peak MiB (% of limit) | OOM kills | Evictions | Restarts (reason) | Kernel OOM kill, s after burst | Scored probe failure % (timeouts / non-2xx) | Scored p50 / p95 ms | Recovery failure % | Burst POST 202 / other | Jobs completed | Scored coverage % |
| --- | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: | --- | --- | ---: | --- | --- | ---: |
| r1-med-20261226 | 15 | 71.578 | 71.577 | 974.9 (15.867) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.511 / 4.215 | 0 | 15 / 0 | 15 | 100 |
| r2-med-20261226 | 15 | 72.482 | 72.481 | 972.2 (15.823) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.493 / 4.205 | 0 | 15 / 0 | 15 | 100 |
| r3-meda-20261226 | 15 | 72.498 | 72.497 | 972.3 (15.825) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.656 / 4.244 | 0 | 15 / 0 | 15 | 100 |
| r1-med-20261226 | 30 | 95.967 | 95.966 | 1948.2 (31.708) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.286 / 4.692 | 0 | 30 / 0 | 30 | 100 |
| r2-med-20261226 | 30 | 94.569 | 94.568 | 1938.6 (31.553) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.407 / 4.971 | 0 | 30 / 0 | 30 | 100 |
| r3-meda-20261226 | 30 | 92.635 | 92.635 | 1939.2 (31.562) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.449 / 4.457 | 0 | 30 / 0 | 30 | 100 |
| r1-med-20261226 | 55 | 99.673 | 99.673 | 1649.8 (26.852) | 1 | 0 | 1 (`OOMKilled`) | 1041.5 | 98.333 (59 / 0) | 18.825 / 18.825 | 73.770 | 38 / 17 | 0 | 2.2 |
| r2-med-20261226 | 55 | 85.793 | 73.646 | 2382.5 (38.777) | 1 | 0 | 1 (`OOMKilled`) | 6.6 | 1.667 (0 / 1) | 3.255 / 5.892 | 0 | 38 / 17 | 0 | 100 |
| r3-meda-20261226 | 55 | 99.644 | 99.644 | 1641.6 (26.718) | 0 | 0 | 1 (`Error`) | 917.0 | 98.333 (59 / 0) | 9.754 / 9.754 | 56.667 | 37 / 18 | 0 | 2.2 |
| r1-std2-20261226 | 15 | 71.021 | 34.729 | 973.9 (15.852) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.455 / 4.042 | 0 | 15 / 0 | 15 | 100 |
| r2-std2-20261226 | 15 | 62.505 | 35.461 | 974.5 (15.861) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.542 / 4.463 | 0 | 15 / 0 | 15 | 100 |
| r3-std2-20261227 | 15 | 67.210 | 35.122 | 974.0 (15.852) | 0 | 0 | 0 | none | 0 (0 / 0) | 4.021 / 6.910 | 0 | 15 / 0 | 15 | 100 |
| r1-std2-20261226 | 30 | 57.776 | 47.431 | 1936.6 (31.519) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.287 / 4.106 | 0 | 30 / 0 | 30 | 100 |
| r2-std2-20261226 | 30 | 89.961 | 46.943 | 1936.3 (31.515) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.336 / 4.100 | 0 | 30 / 0 | 30 | 100 |
| r3-std2-20261227 | 30 | 61.299 | 47.574 | 1936.4 (31.517) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.510 / 4.248 | 0 | 30 / 0 | 30 | 100 |
| r1-std2-20261226 | 55 | 68.158 | 68.158 | 3542.6 (57.660) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.425 / 4.360 | 0 | 55 / 0 | 55 | 100 |
| r2-std2-20261226 | 55 | 68.142 | 68.142 | 3542.6 (57.660) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.272 / 3.916 | 0 | 55 / 0 | 55 | 100 |
| r3-std2-20261227 | 55 | 68.427 | 68.427 | 3542.2 (57.654) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.387 / 3.921 | 0 | 55 / 0 | 55 | 100 |

Driver CPU (`driver.peak10sBusyPct`) was 1.40% to 6.36% in every rung; the invalidation limit is 70%. On `med` N = 55, k6 recorded 37 to 38 HTTP 202 accepts out of 55 `POST /jobs`; the pod's per-job log was lost when the container was killed, so `jobs.completed` is 0.

## Failure mechanism on e2-medium at N = 55

| Rep | Kernel OOM kill, s after burst | Container last state | Scored probe timeouts (of 60) | Scored sample coverage | Node back to baseline, s after burst |
| --- | ---: | --- | ---: | --- | ---: |
| r1-med | 1041.5 | `OOMKilled` | 59 | 2.2% (13/600) | 1038.8 |
| r2-med | 6.6 | `OOMKilled` | 0 (1 non-2xx) | 100% (600/600) | 4.4 |
| r3-meda | 917.0 | `Error`, exit 137 | 59 | 2.2% (13/600) | 909.9 |

On r1 and r3-meda the node filled within seconds of the burst and stayed near 99.6% while the guest sampler stalled, so the scored window holds only 13 samples; the kernel OOM kill came in the recovery window, after which the node returned to baseline. On r2 the kernel killed the workload 6.6 s after the burst, the node recovered within seconds, and only 1 of 60 scored probes failed.

## Replaced apply

7 applies ran: 6 valid and 1 replaced. The replaced apply was destroyed with `destroyOk=true` and a clean post-destroy check. Its two earlier-rung collects are excluded and not committed, as are its raw files, following the fit-v1 results.

| Replaced apply | Replacement | Reason |
| --- | --- | --- |
| `k3s-mem-burst-holdout-v2-r3-med-20261226` | `k3s-mem-burst-holdout-v2-r3-meda-20261226` | `COLLECT_INVALID_JSON_EXIT_128` at the N = 55 collect (rungs 15 and 30 had run and collected validly) |

- N = 15 and N = 30 of `r3-med` collected normally, were valid, and showed no OOM kill, eviction or restart. They match the valid reps: N = 15 pod 972.6 MiB (15.83%), burst plateau 73.28%; N = 30 pod 1939.6 MiB (31.57%), burst plateau 93.89%.
- The N = 55 run exited 0 (22:26:40Z to 22:54:03Z). Its collect started at 22:54:03Z, wrote 0 bytes, and ended at 23:14:03Z with exit 128, exactly the runner controller's own 20-minute collect timeout. Every other collect took about 17 to 26 s. No raw N = 55 files were retrieved, and the VMs were destroyed, so node trouble during that collect cannot be ruled out.
- The replacement is accepted as a missing-raw runner fault. Because N = 15 and N = 30 showed no OOM event, the rule that pauses instead of replacing did not apply.
- The replacement cannot change the `med` N = 55 OOM classification: `r1-med` and `r2-med` both recorded `oomKilledCount` 1, so the cell is Yes whatever the lost rep would have shown.

## Informational notes (do not change any verdict)

1. **`med` N = 55 pod memory is marginal because of pre-stall sampling on r1 and r3-meda.** The collected `pod.memory.peakMiB` is 1649.8 MiB (26.852%) on `r1-med` and 1641.6 MiB (26.718%) on `r3-meda`, the level sampled before the sampler stalled. The raw `pod_mem_peak_bytes` counter in `samples.csv` later reads 2430.1 MiB (reached 1038.8 s after the burst) and 2438.9 MiB (909.9 s), against 2383.2 MiB predicted; `r2-med` collected 2382.5 MiB (38.777%). The cell is scored as collected, per the preregistration.
2. **`r2-med` N = 55 burst-plateau node memory excludes the burst peak under the literal rule.** The rule drops the sample at 3.4 s (3133.5 MiB, pod 1754.7 MiB), 633 MiB above the median (2500.4 MiB) of the only 4 burst samples before the kill at 6.6 s, giving 73.646%. That sample is the burst peak, not a host spike; it is the collected peak (85.793%). Counting it gives a cell mean of 95.037% and a relative error of 4.45%, still PASS.
3. **Short host-side memory spikes inflate the collected node memory peak on e2-standard-2**, as in fit-v1. Collected peaks: N = 15 71.021%, 62.505%, 67.210% against plateaus of 34.7% to 35.5%; N = 30 57.776%, 89.961%, 61.299% against plateaus of 46.9% to 47.6% (`r2-std2` N = 30 had 4 samples excluded, the spike overlapping the burst). std2 N = 55 collected equals plateau. The collected values are kept unchanged.
4. Probe p95 is informational on all cells. 3-rep means: med 4.221, 4.707 and 11.490 ms; std2 5.138, 4.151 and 4.066 ms (N = 15, 30, 55).

## Files

- `RESULTS.md`: this report.
- `scores.json`: scorer output, with the verdict, the four gates, per-cell scores and per-rep derived values. `invalidApplyCollects` holds the derived values of the replaced apply's N = 15 and N = 30 collects (informational, never scored).
- `measured.csv`: per-rep measured values and diagnostics for the 18 valid collects.
- `score.py`: the offline scorer.
- `collects/`: the 18 redacted `run-k3s/1` collect JSONs of the 6 valid applies, as returned.
- `raw/`: the redacted raw files of the 18 rungs of the valid applies (raw k6 output as `k6.json.gz`, 1 s guest `samples.csv`, pod state, events, kernel OOM log, per-job log, driver CPU, metadata), laid out as `<apply id>/<apply id>-<scenario>/`. Export redaction replaced identifiers inside some raw files (`events.json`, `identity.json`, `jobs.json`, `k6.json.gz`, `meta.json`, `pods.jsonl`), so their SHA-256 differs from the `rawFiles.sha256` recorded in the collects; the other raw files match. The unredacted originals are kept privately as evidence.
- `redaction_scan.sh`: privacy scan of this directory, including gzip contents.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k3s-mem-burst-holdout-v2/results/holdout-20261226
python3 $R/score.py /tmp/k3s-mem-burst-holdout-v2-scores.json /tmp/k3s-mem-burst-holdout-v2-measured.csv
cmp /tmp/k3s-mem-burst-holdout-v2-scores.json $R/scores.json
cmp /tmp/k3s-mem-burst-holdout-v2-measured.csv $R/measured.csv

bash $R/redaction_scan.sh $R
(cd $R && sha256sum -c SHA256SUMS)
```

## Cleanup

All 7 applies were destroyed, each with no leftovers and empty Terraform state. The final cleanup check at 2026-12-26 21:14 ET (2026-12-27 02:14:03Z) found no cwm-bench k3s instances, networks, disks, firewall rules or addresses; it lists only older reserved addresses from November campaigns, which are not k3s resources. The 24-hour read-only sweep is due 2026-12-27 21:14 ET (2026-12-28 02:14:03Z).

## Notes

- Cost is not scored. Per-rung cost is `null` in every collect. The runner's estimate for the campaign was about $1.39 (20.95 VM hours across all 7 applies), against the $25 soft cap.
- The runner's logs and per-apply logs from the bundle are not committed; the per-apply apply, destroy and cleanup logs held numeric GCP network IDs.
- This PR does not edit `PIN.md`, `PREREGISTRATION.md`, `freeze/` or any measurement code.
