# k3s-mem-burst-fit-v1 results (fit, in-sample): paid fit campaign, 2026-12-21 to 2026-12-22

**These are fit (in-sample) results.** This campaign is calibration data for a new workload class, node-headroom memory exhaustion (kernel OOM kill or kubelet eviction) on a single-node K3s control plane under queued-job memory bursts on GCP e2 machines, preregistered in `../../PREREGISTRATION.md`. It is not a holdout and is never reported as one, and it is not pooled with the earlier `k3s-burst` campaigns. The preregistration defines **no scoring** for this fit campaign ("Measurements (no scoring in fit-v1)"): every collect has `scoring: null`, and every metric, rung and arm is reported separately. The reserved holdout that will test the resulting fit is `k3s-mem-burst-holdout-v1` on the disjoint ladder N = 20, 35 and 55, which has not run.

- Measurement pin: `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8` (PR #100 merge commit, adapter **1.14.0**), run from checkout `0cb6d17a76f7c3555daf9c4293f78af3ea0d4580` (PR #101 merge commit, which records the pin in `../../PIN.md`; the only difference from the pin is `PIN.md`). Every collect records `measurementSha` `dbe4ad41...`, `adapterVersion` `1.14.0`, `campaign` `k3s-mem-burst-fit-v1` and `split` `fit`.
- Workload: `app-k3s-mem-burst/workload.json` SHA-256 `2170db0b40f9cce58437972647530c1737daf7d2a6f36310e1a22d035194fa0f` (pod memory limit 6144 MiB, 64 MiB per job held for 15 s, job concurrency 64). Load script: `load/k3s-mem-burst.js` SHA-256 `bbd0e25e513be2e957c19041c8e8bf880609866d4c3436b725c6601dc662ccf1`.
- Predictions: this campaign has no frozen predictions file, and nothing here is scored against a prediction.
- Valid applies: 6 of 6 (3 reps x 2 arms), all in `us-central1-c`: `k3s-mem-burst-fit-v1-r1-med-20261221`, `k3s-mem-burst-fit-v1-r1-std2b-20261221`, `k3s-mem-burst-fit-v1-r2-meda-20261222`, `k3s-mem-burst-fit-v1-r2-std2-20261222`, `k3s-mem-burst-fit-v1-r3-medb-20261222`, `k3s-mem-burst-fit-v1-r3-std2a-20261222`. 18 of 18 rung collects of these applies are valid (`validity.valid` true, `validity.reasons` empty). On every apply the rungs ran in ascending order 10 -> 25 -> 45, and each rung's collect finished before the next rung started. Six earlier applies were replaced for runner or infrastructure faults and are excluded (see "Replaced applies").
- Redacted bundle returned by the runner: `k3s-mem-burst-fit-v1-paid-redacted.tar.gz`, SHA-256 `416b840d42a8b5d1515b7fa2e12faedcbdf9821d226fc3a4c4c5a1f6c03ef822`; the 18 redacted collects were also returned as `k3s-mem-burst-fit-v1-18-collects-redacted.tar.gz`, SHA-256 `573fe4f74ce42261af068921f20a36acdd2d399b2b0b64dd595c9c207a942430`. The private unredacted raw archive `k3s-mem-burst-fit-v1-paid-raw-archive.tar.gz` (SHA-256 `a6f47a654a8bb386c2ef3ed80fe39d276a2acb6072b3877a287577d1016a2b9a`) is kept as evidence and is not published. The bundles themselves are not committed.

## Summary

The campaign produced the arm separation the workload was designed for:

- **e2-medium at N = 45: kernel OOM kill in 3 of 3 reps.** In each rep the kernel log records a global OOM kill (`oom-kill:constraint=CONSTRAINT_NONE ... global_oom`) of the workload's `node` process, and the container's last state is `OOMKilled`, exit code 137. There was no kubelet eviction (`evictedCount` 0), no liveness or `Error` restart (`livenessOrErrorRestartCount` 0) and no K3s service restart. The collect field `restartCause` reads `mixed` only because the same event is counted both as a pod `OOMKilled` and as a node-level OOM. Node memory peaked at 99.38% to 99.65%, and pod memory peaked at 2371 to 2385 MiB (38.6% to 38.8% of the 6144 MiB limit), so the pod limit was never the constraint: the node ran out of memory first.
- **e2-medium at N = 25 did not OOM in any rep** (0 of 3). Node memory peaked at 87.4% to 88.4%, pod memory at 1615 to 1617 MiB, with 0 probe failures and all 25 jobs completed.
- **e2-standard-2 stayed clean at every rung** (0 of 9 rung reps with an OOM kill, eviction or restart, 0 probe failures in baseline, scored and recovery windows, all jobs completed). Burst-plateau node memory was about 31.2% at N = 10, 43.7% at N = 25 and 60.0% at N = 45; pod memory peaked at 2900 MiB (47.2% of the limit) at N = 45.
- On e2-medium at N = 45 the time from the burst to the kernel OOM kill varied widely: **327.7 s (r1), 181.2 s (r2) and 1109.0 s (r3)**. On r3 the kill came 509 s into the 600 s recovery window. All three pods were back to answering probes before their rung ended.

## Cell results: median [min-max] over 3 reps

"Collected" node memory peak % is `node.memory.peakUsedPct` as recorded in the collect. "Burst plateau" is a diagnostic (not a collected field) that removes short host-side memory spikes unrelated to the workload; see caveat 1. Pod memory % is of the 6144 MiB limit.

| Arm | N | Node idle % | Node mem peak % (collected) | Node mem peak % (burst plateau) | Pod mem peak MiB (% of limit) | OOM-killed reps | Scored probe failure % | Scored probe p50 ms | Scored probe p95 ms | Recovery probe failure % |
| --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| med (e2-medium) | 10 | 47.09 [45.78-47.46] | 63.81 [63.40-69.21] | 63.20 [62.93-63.40] | 651.2 (10.60) | 0/3 | 0 [0-0] | 3.718 [3.401-3.742] | 5.426 [4.439-6.272] | 0 [0-0] |
| med (e2-medium) | 25 | 47.08 [46.68-47.09] | 88.31 [87.39-88.39] | 88.31 [87.39-88.39] | 1615.7 (26.30) | 0/3 | 0 [0-0] | 3.567 [3.477-3.729] | 5.033 [4.114-5.238] | 0 [0-0] |
| med (e2-medium) | 45 | 45.32 [44.90-45.91] | 99.46 [99.38-99.65] | 99.46 [99.38-99.65] | 2383.2 (38.79) | **3/3** | 56.67 [30-98.33] | 3.818 [3.592-15.747] | 5.808 [5.060-15.747] | 0 [0-88.33] |
| std2 (e2-standard-2) | 10 | 23.12 [22.84-23.77] | 75.16 [74.39-76.61] | 31.25 [31.19-31.83] | 652.8 (10.62) | 0/3 | 0 [0-0] | 3.374 [3.297-3.553] | 4.076 [3.793-5.104] | 0 [0-0] |
| std2 (e2-standard-2) | 25 | 22.83 [22.34-23.09] | 43.86 [42.97-90.43] | 43.75 [42.97-43.86] | 1615.5 (26.29) | 0/3 | 0 [0-0] | 3.459 [3.367-3.466] | 4.155 [4.142-4.373] | 0 [0-0] |
| std2 (e2-standard-2) | 45 | 22.59 [22.32-22.85] | 59.98 [59.74-60.48] | 59.98 [59.74-60.48] | 2900.4 (47.21) | 0/3 | 0 [0-0] | 3.412 [3.294-3.461] | 4.367 [4.072-5.028] | 0 [0-0] |

3-rep means and spread (CV = sample standard deviation / mean):

| Arm | N | Node mem peak % collected, mean (CV) | Node mem peak % burst plateau, mean (CV) | Pod mem peak %, mean (CV) | Scored probe failure %, mean | Scored probe p50 ms, mean |
| --- | ---: | --- | --- | --- | --- | --- |
| med | 10 | 65.47 (0.050) | 63.17 (0.004) | 10.60 (0.001) | 0 | 3.620 |
| med | 25 | 88.03 (0.006) | 88.03 (0.006) | 26.30 (0.001) | 0 | 3.591 |
| med | 45 | 99.50 (0.001) | 99.50 (0.001) | 38.73 (0.003) | 61.67 | 7.719 |
| std2 | 10 | 75.39 (0.015) | 31.42 (0.011) | 10.62 (0.000) | 0 | 3.408 |
| std2 | 25 | 59.09 (0.460) | 43.52 (0.011) | 26.29 (0.000) | 0 | 3.431 |
| std2 | 45 | 60.07 (0.006) | 60.07 (0.006) | 47.21 (0.000) | 0 | 3.389 |

## Per-rep values

`measured.csv` has one row per rung rep with the collected metrics, the burst-plateau diagnostic, OOM counters, probe results, burst and job outcomes, driver CPU and scored-sample coverage.

| Apply | N | Node mem peak % collected | Node mem peak % burst plateau | Pod mem peak MiB (% of limit) | OOM kills | Evictions | Restarts (reason) | Kernel OOM kill, s after burst | Scored probe failure % (timeouts / non-2xx) | Scored p50 / p95 ms | Recovery failure % | Burst POST 202 / other | Jobs completed / N (all completed, s) | Scored coverage % |
| --- | ---: | ---: | ---: | --- | ---: | ---: | --- | ---: | --- | --- | ---: | --- | --- | ---: |
| r1-med-20261221 | 10 | 63.40 | 63.40 | 651.2 (10.60) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.742 / 6.272 | 0 | 10 / 0 | 10/10 (15.6) | 100 |
| r2-meda-20261222 | 10 | 63.81 | 63.20 | 651.1 (10.60) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.718 / 5.426 | 0 | 10 / 0 | 10/10 (15.6) | 100 |
| r3-medb-20261222 | 10 | 69.21 | 62.93 | 651.9 (10.61) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.401 / 4.439 | 0 | 10 / 0 | 10/10 (15.6) | 100 |
| r1-med-20261221 | 25 | 88.39 | 88.39 | 1616.9 (26.32) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.567 / 5.033 | 0 | 25 / 0 | 25/25 (18.8) | 100 |
| r2-meda-20261222 | 25 | 88.31 | 88.31 | 1615.7 (26.30) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.729 / 5.238 | 0 | 25 / 0 | 25/25 (18.5) | 100 |
| r3-medb-20261222 | 25 | 87.39 | 87.39 | 1615.1 (26.29) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.477 / 4.114 | 0 | 25 / 0 | 25/25 (18.6) | 100 |
| r1-med-20261221 | 45 | 99.46 | 99.46 | 2383.2 (38.79) | 1 | 0 | 1 (`OOMKilled`) | 327.7 | 56.67 (32 / 2, 502:1;503:1) | 3.818 / 5.808 | 0 | 35 / 10 | 0/45 | 100 |
| r2-meda-20261222 | 45 | 99.38 | 99.38 | 2371.1 (38.59) | 1 | 0 | 1 (`OOMKilled`) | 181.2 | 30 (17 / 1, 502:1) | 3.592 / 5.060 | 0 | 38 / 7 | 0/45 | 100 |
| r3-medb-20261222 | 45 | 99.65 | 99.65 | 2385.3 (38.82) | 1 | 0 | 1 (`OOMKilled`) | 1109.0 | 98.33 (59 / 0) | 15.747 / 15.747 | 88.33 | 38 / 7 | 0/45 | 1.7 |
| r1-std2b-20261221 | 10 | 75.16 | 31.25 | 652.8 (10.62) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.297 / 3.793 | 0 | 10 / 0 | 10/10 (15.3) | 100 |
| r2-std2-20261222 | 10 | 76.61 | 31.83 | 652.9 (10.63) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.374 / 4.076 | 0 | 10 / 0 | 10/10 (15.3) | 100 |
| r3-std2a-20261222 | 10 | 74.39 | 31.19 | 652.7 (10.62) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.553 / 5.104 | 0 | 10 / 0 | 10/10 (15.2) | 100 |
| r1-std2b-20261221 | 25 | 43.86 | 43.86 | 1615.2 (26.29) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.459 / 4.142 | 0 | 25 / 0 | 25/25 (15.9) | 100 |
| r2-std2-20261222 | 25 | 90.43 | 43.75 | 1615.5 (26.29) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.466 / 4.373 | 0 | 25 / 0 | 25/25 (15.8) | 100 |
| r3-std2a-20261222 | 25 | 42.97 | 42.97 | 1615.7 (26.30) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.367 / 4.155 | 0 | 25 / 0 | 25/25 (15.7) | 100 |
| r1-std2b-20261221 | 45 | 60.48 | 60.48 | 2900.4 (47.21) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.294 / 4.072 | 0 | 45 / 0 | 45/45 (16.5) | 100 |
| r2-std2-20261222 | 45 | 59.98 | 59.98 | 2900.9 (47.22) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.461 / 5.028 | 0 | 45 / 0 | 45/45 (16.6) | 100 |
| r3-std2a-20261222 | 45 | 59.74 | 59.74 | 2900.4 (47.21) | 0 | 0 | 0 | none | 0 (0 / 0) | 3.412 / 4.367 | 0 | 45 / 0 | 45/45 (16.5) | 100 |

Baseline probe failures were 0% in all 18 rungs. Driver CPU (`driver.peak10sBusyPct`) was 1.25% to 5.71% in every rung except `r2-std2` N = 45, where a short burst reached 43.5%; the invalidation limit is 70%.

## Failure mechanism on e2-medium at N = 45

In all three reps, node memory filled within seconds of the burst. The node then stayed at about 99.1% to 99.6% used, the 1 s guest sampler slowed to one sample every 16 s to 45 s (on r3, one gap of 351 s), and the status probes timed out at the 5 s client timeout until the kernel OOM killer terminated the workload process. The 15 s job hold stretched to minutes while the node thrashed. After the kill the pod was recreated in place, and probes returned 200 again.

| Rep | Kernel OOM kill, s after burst | Window | Scored probe timeouts (of 60) | Scored non-2xx | Node back to baseline, s after burst | Scored sample coverage |
| --- | ---: | --- | ---: | --- | ---: | --- |
| r1-med | 327.7 | scored | 32 | 502 x1, 503 x1 | 326.2 | 100% (600/600) |
| r2-meda | 181.2 | scored | 17 | 502 x1 | 174.6 | 100% (600/600) |
| r3-medb | 1109.0 | recovery (509 s into it) | 59 | 0 | 1108.8 | **1.7% (10/600)** |

- r1 and r2 recovered inside the scored window; all their recovery probes returned 200. r3 stayed unresponsive for about 18 minutes, was killed at 1109.0 s, and answered probes again from about 1130 s, about 70 s before the rung ended at 1200 s; 88.3% of its recovery probes failed.
- `SystemOOM` node events were recorded in all three reps, and `NodeNotReady` on r1 and r3. On r3 the metrics-server pod was also killed by its liveness probe.
- Job outcomes on these three rungs: k6 recorded 35, 38 and 38 HTTP 202 accepts out of 45 `POST /jobs`, and 10, 7 and 7 requests ended otherwise (client timeouts). The pod's per-job log was lost when the container was killed, so `jobs.accepted` and `jobs.completed` are 0 in these collects. Every other rung completed all N jobs (15.2 s to 18.8 s after the burst).

## Caveats

1. **Short host-side memory spikes inflate the collected `node.memory.peakUsedPct` on some rungs.** The 1 s guest samples show node used memory rising by several GiB for a few seconds and then falling back, while the workload pod sat idle at about 10 to 12 MiB, so the workload did not cause them.
   - On e2-standard-2 N = 10 the spike landed in the scored window of all 3 reps (about 3.9 to 4.1 GiB above the surrounding level, at 76.4 s, 99.0 s and 91.7 s after the burst), giving collected peaks of 75.16%, 76.61% and 74.39% against burst plateaus of 31.25%, 31.83% and 31.19%.
   - On `r2-std2` N = 25 the spike overlapped the burst (node used 6944 MiB, 90.43%, at 4.8 s, against a plateau of 3359 MiB, 43.75%).
   - Smaller spikes on e2-medium N = 10: `r3-medb` at 24.4 s (about 0.8 GiB) gives a collected 69.21% against a plateau of 62.93%, and `r2-meda` at 26.3 s (about 0.6 GiB) gives 63.82% against 63.20%.
   - On the other e2-standard-2 rungs a similar spike of about 4.3 to 4.6 GiB appears at about 619 s to 626 s, inside the recovery window, so it does not change the scored peak.
   - The archive has no guest logs that identify the cause. A periodic host process allocating and freeing a few GiB is a plausible explanation, but that is unverified.
   - The burst-plateau value is the highest node used memory in the scored window among samples where the pod holds burst memory (pod memory above 100 MiB, or pod unreadable while the node is thrashing), excluding samples more than 300 MiB above the median of those samples. It is a diagnostic; **the collected values are kept unchanged** and reported next to it. For fitting node memory, the burst-plateau values avoid the spikes.
2. **`r3-medb` N = 45 has `scoredCoveragePct` 1.7%** (10 of 600 scored samples), although the collect is `validity.valid: true`. The guest sampler stalled for 351 s, from 5.3 s to 356.5 s after the burst, while the node was wedged at about 99.5%, and kept sampling only every 30 s to 80 s until the kernel OOM kill at 1109.0 s. The OOM outcome is confirmed by the kernel log, the node events and the probes, but this rep's scored-window sample statistics rest on 10 samples, and its time to OOM is far longer than r1 and r2. Treat the timing as high variance.
3. Time to OOM on e2-medium at N = 45 varies from 181.2 s to 1109.0 s across the 3 reps, while the memory level (99.38% to 99.65%) and pod peak (2371 to 2385 MiB) are consistent.

## Replaced applies

12 applies ran in total: 6 valid and 6 replaced. Every replaced apply was destroyed with `destroyOk=true`. Their earlier-rung collects (7 collects in `collects-invalid` in the returned bundle) are excluded and not committed, as are their raw files.

| Replaced apply | Reason |
| --- | --- |
| `k3s-mem-burst-fit-v1-r1-std2-20261221` | `K3S_BASELINE_GATE_FAILED` at the N = 45 run (rungs 10 and 25 had run) |
| `k3s-mem-burst-fit-v1-r1-std2a-20261221` | `K3S_BASELINE_GATE_FAILED` at the N = 25 run (rung 10 had run) |
| `k3s-mem-burst-fit-v1-r2-med-20261221` | `K3S_BASELINE_GATE_FAILED` at the N = 45 run (rungs 10 and 25 had run) |
| `k3s-mem-burst-fit-v1-r3-med-20261222` | `GCP_SSH_FAILED` in wait-ready, SSH `Permission denied` shortly after apply |
| `k3s-mem-burst-fit-v1-r3-meda-20261222` | `K3S_BASELINE_GATE_FAILED` at the N = 45 run (rungs 10 and 25 had run) |
| `k3s-mem-burst-fit-v1-r3-std2-20261222` | `RUNNER_INTERRUPTED_CONTAINER_RESTART`: the runner's workspace container restarted during rung 10; the apply was destroyed cleanly |

The bundle does not record which baseline-gate condition failed on the four gate failures. The gate is symmetric around the post-boot node memory; on the valid `r1-med` N = 45 rung the gate needed a second attempt.

## Files

- `measured.csv`: per-rep measured values and diagnostics, including the burst-plateau node memory.
- `collects/`: the 18 redacted `run-k3s/1` collect JSONs of the 6 valid applies, as returned.
- `raw/`: the redacted raw files of the 18 rungs of the valid applies (raw k6 output as `k6.json.gz`, 1 s guest `samples.csv`, pod state, events, kernel OOM log, per-job log, driver CPU, metadata), laid out as `<apply id>/<apply id>-<scenario>/`. Export redaction replaced identifiers inside some raw files (`identity.json`, `jobs.json`, `k6.json.gz`, `events.json`, `pods.jsonl`, `ready.json`), so their SHA-256 differs from the `rawFiles.sha256` recorded in the collects; the other raw files match. The unredacted originals are kept privately as evidence.
- `redaction_scan.sh`: privacy scan of this directory, including gzip contents.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce `measured.csv` from the committed files: the collected columns come directly from `collects/`; the burst-plateau columns are computed from `raw/*/*/samples.csv` with the rule in caveat 1, using each collect's `run.t0.epochS`; `kernelOomKillAfterT0S` is the time of the `Out of memory: Killed process` line in `kernel-oom.log` minus `run.t0.epochS`.

```bash
cd typical/k3s-mem-burst-fit-v1/results/fit-20261222
bash redaction_scan.sh .
sha256sum -c SHA256SUMS
```

## Cleanup

All 12 applies were destroyed. The final cleanup check at 2026-12-22 10:32 ET (15:32:55Z) found 0 cwm-bench k3s instances, networks, disks, firewall rules or addresses, and empty Terraform state; it lists only older reserved addresses from November campaigns, which are not k3s resources. The 24-hour read-only sweep is due 2026-12-23 10:32 ET (15:32:55Z).

## Notes

- Cost is not scored. Per-rung cost is `null` in every collect. The runner's estimate for the campaign was about $2.07 (29.89 VM hours across all 12 applies), against the $25 soft cap.
- The runner's logs and per-apply logs from the bundle are not committed.
- This PR does not edit `PIN.md`, `PREREGISTRATION.md` or any measurement code.
- Next: declare the fit form, fit on these fit-rung values only (using burst-plateau node memory where host spikes inflate the collected peak), then freeze predictions for the reserved N = 20, 35 and 55 holdout.
