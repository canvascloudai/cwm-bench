# k3s-burst-fit-v1

This directory is **fit / calibration** data for a new workload class: a **single-node K3s control plane under queued-job bursts** on GCP e2 machines. It is not a holdout. Do not score it as a holdout, and do not pool it with any other campaign, cloud or machine family. The holdout that tests the fit is `../k3s-burst-holdout-v1/`.

**Why this campaign exists.** The goal is to predict **operational failure**: when a small box running a Kubernetes control plane falls over under a burst of queued work. Today the engine prices this kind of stack but does not model (1) memory that grows with in-flight work, (2) K3s, Traefik and OS overhead beyond a flat reserve, (3) a queued-jobs workload type, or (4) probe timeouts counted as failures. This campaign measures those things on our own hardware so the engine can be calibrated on owned measurements. **Cost is not scored.** VM list price is already modelled.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin**. A branch name is not a pin. **No apply is allowed on this pull request's merge commit.** The section for this campaign in `typical/RUNBOOK-CANVASCLOUDAI.md` (section 18) and section 16 (GCP mechanics) apply. If they disagree with this file, this file wins.

## Frozen workload values

The preregistration pull request was merged with these values unset. They are frozen here, in a follow-up change before the measurement pin. Every value below was chosen on design grounds, **before any local or cloud measurement**, and is written into this file and `app-k3s-burst/workload.json` (`"status": "frozen"`). No local or cloud run of the workload was made before freezing. They are never tuned to a target or chosen by looking at where e2-medium fails. If anyone looks at local memory, CPU or latency before freezing them, the results report says so (`typical/PREREGISTRATION.md` section 2, rule 3). While `workload.json` is pending, the node startup script and the server refuse to run.

## Topology

| Piece | Value |
| --- | --- |
| Module | `terraform/gcp-k3s` (new). `terraform/gcp` and its cleanup addresses are unchanged |
| Region, zone | `us-central1`. One zone per apply for **both** VMs, rotated **c, then a, then f** on stockout and recorded per rep |
| Machine under test, arm `med` | 1 × `e2-medium` (shared-core, 2 vCPU, 4 GiB; confirmed read-only in preflight) |
| Machine under test, arm `std2` | 1 × `e2-standard-2` (2 vCPU, 8 GiB) |
| K3s | Single server at a pinned release (`v1.37.3+k3s1`, `var.k3s_version`), default Traefik **enabled**, default flannel, no agents. K3s system pods stay at defaults |
| Workload | `app-k3s-burst/`: 1 Deployment, **1 replica**, 1 container (Node 20, digest-pinned `node:20-bookworm-slim` image in `workload.json`), behind Traefik on port 80 |
| Driver and probe | 1 × `e2-standard-2` in the same zone, k6 **v0.54.0**. Driver CPU above about 70% in a scored window invalidates the rung |
| Network | No load balancer and no database. The driver reaches Traefik on the node's internal address, so Traefik is in the measured path. IAP SSH and driver HTTP are the only ingress |
| Disk | pd-balanced boot disks, same as `terraform/gcp` |
| Image | One pinned boot image, supplied as a variable at run time (never committed). The dry run must confirm K3s starts on it (SELinux policy, cgroup v2) |

The two arms differ **only** in machine type. Pod spec, K3s version, images, workload, ladder and timings are identical. Project id, credentials, billing export table and boot image are run-time variables. This repo does not commit them.

Two machine types are two hardware points. They cannot show that a curve generalizes to other e2 sizes.

## Workload

The workload is defined **only by what each job does**. No CPU, memory or latency target appears anywhere. Work is a fixed amount (hash rounds, MiB allocated and touched, seconds waited), not a time budget, so a starved node does the same work more slowly instead of less work.

| Route | Behaviour |
| --- | --- |
| `POST /jobs` | Accept a job: 202 and an id, appended to an in-process queue. Returns 503 when `QUEUE_LIMIT` jobs are waiting. A worker loop starts jobs up to `JOB_CONCURRENCY` |
| `GET /status` | The **probe target**. O(1) counters (queued, in flight, accepted, rejected, completed, failed), so a slow answer means the node or the process is starved, not that the route is expensive |
| `GET /healthz` | Readiness and liveness; reports the pinned git SHA |
| `GET /metrics` | RSS, heap, event-loop delay, queue counters. Reported, not scored |
| `GET /jobs/log` | Per-job queued, started and completed (or failed) timestamps, read once by the driver after the rung ends. Recording a timestamp does not change a job's work |

One job, identical for every job in a burst and deterministic:

1. **Plan:** build an object graph of `PLAN_NODES` nodes and allocate and touch `JOB_MEM_MIB` MiB, both held until the job ends.
2. **CPU:** `JOB_CPU_ROUNDS` SHA-256 rounds over a 4 KiB block, on the main thread, so a burst can starve `/status` as a single-threaded control plane would.
3. **Wait:** a timer wait of `JOB_WAIT_S` seconds (a simulated external API call) with the plan still held. This is what makes memory scale with the number of in-flight jobs.
4. **Apply:** allocate and touch `JOB_APPLY_MEM_MIB` MiB and run `JOB_APPLY_CPU_ROUNDS` rounds, then release everything.

| Constant | Value |
| --- | --- |
| `PLAN_NODES` | 256 |
| `JOB_MEM_MIB` | 32 |
| `JOB_CPU_ROUNDS` | 100000 |
| `JOB_WAIT_S` | 10 |
| `JOB_APPLY_MEM_MIB` | 8 |
| `JOB_APPLY_CPU_ROUNDS` | 25000 |
| `JOB_CONCURRENCY` | 64 |
| `QUEUE_LIMIT` | 256 |

Why these values (design grounds only):

- **One job is a modest provisioning-style unit of work.** 32 MiB is the size of a retained plan or state snapshot of a few tens of MiB, and 256 graph nodes is a small resource graph. The apply phase adds a smaller 8 MiB (state written back) and a quarter of the plan-phase hashing.
- **CPU is a fixed amount of work, not a time.** Each round is one SHA-256 over a 4 KiB block, so 100000 + 25000 rounds hash about 512 MB per job. That is the order of serializing and digesting a plan of tens of MiB a few times. Because the amount is fixed, a starved node does the same work more slowly.
- **The wait is a typical external API call,** 10 s, during which the plan stays in memory.
- **Concurrency and queue:** 64 is a round worker-pool size above the largest burst (N = 50), so every accepted job of every rung starts at once and memory scales with N. `QUEUE_LIMIT` counts only jobs still waiting (a job leaves the queue when it starts), and a busy main thread can delay starts while the burst is still arriving, so the limit is 256, well above 50. No rung should reject jobs; any 503 is reported as a result.

Declared footprint arithmetic (MiB of buffers one job holds, times jobs in flight; Node runtime, the graph and buffers are extra):

| N | Plan phase held (32 × N) | Plan + apply held (40 × N) |
| ---: | ---: | ---: |
| 10 | 320 | 400 |
| 20 | 640 | 800 |
| 30 | 960 | 1200 |
| 40 | 1280 | 1600 |
| 50 | 1600 | 2000 |

Against the 2048 MiB pod limit, the declared buffers alone stay under the limit at every rung, and overhead decides whether the top rungs reach it. Against node memory, these are declared sizes only; what the node can hold also depends on K3s, Traefik and OS overhead, which this campaign measures.

Pod spec (one value per setting, identical on both arms, never changed between rungs, reps or arms):

| Setting | Value |
| --- | --- |
| Memory request / limit | 512 MiB / 2 GiB (2048 MiB) |
| CPU request / limit | 250m / unset (the node's CPU is the constraint; `cpuLimitMilli: 0` in `workload.json`) |
| Readiness and liveness probes on `/healthz` (period, timeout, failure threshold) | Kubernetes defaults (10 s, 1 s, 3) |

The pod spec keeps the values proposed for review. A 2 GiB limit is an ordinary limit for a small control-plane pod. It is below the memory of both machines (4 GiB and 8 GiB), so a container that exceeds it is killed by its cgroup, which is counted as an OOM kill. Node-level pressure is recorded separately.

A memory limit above what the node can hold changes what an OOM means (cgroup kill versus node pressure). Whatever is chosen is recorded in every collect.

## Burst and status probe

`load/k3s-burst.js` runs two k6 scenarios in one process on the driver:

- **Burst:** at t0, **N `POST /jobs` at once** (N virtual users, one iteration each). This models N queued jobs released together, not N requests per second.
- **Probe:** `GET /status` through Traefik once every **probe interval**, client timeout **probe timeout**, for the whole rung. A probe **fails** if it does not complete within the timeout (counted as a timeout) or returns a non-2xx status (counted separately). Probe interval and timeout: **10 s and 5 s** (the timeout is less than the interval). With a 10 s interval the scored window holds about 60 probes, so one probe is about 1.7 pp of failure rate.
- The probe response carries the job counters, so job completion is read from the probe at probe resolution and once more at the end of the rung. There is no separate completion poller.
- No k6 thresholds. Raw k6 output is kept gzipped and every statistic is recomputed from it (nearest-rank, `start <= t < end`).

## Ladder

One fresh apply per **rep and arm**: three reps (`r1`, `r2`, `r3`) × two arms = **6 applies**. On each apply the ladder is **N = 10, then 20, then 40**, ascending, enforced by the adapter. Do not change the order, the burst sizes or the timings.

Each rung:

| Phase | Length |
| --- | --- |
| Baseline (probe only, not scored) | 120 s |
| Burst at t0, then the **scored window** [t0, t0 + 600 s) | 600 s |
| Recovery (probe and sampler continue; reported, not scored) | fixed 600 s |

Between rungs on one apply: `kubectl rollout restart` of the workload, then the **baseline gate**: pod Ready, probe 100% successful for 2 minutes, node memory within **128 MiB** of the post-boot baseline. 128 MiB is about 3% of e2-medium memory and 1.6% of e2-standard-2 memory: wide enough for ordinary idle drift, and narrower than the declared footprint of the smallest burst (320 MiB at N = 10), so a rung that left its job memory behind fails the gate. The gate reads baseline data only, never scored-window data. A gate that fails twice replaces the whole apply (runner fault). No node reboot between rungs; carry-over (page cache, K3s memory growth, shared-core CPU state) is handled by recording rung-start covariates.

Scenario keys: `k3s-burst-fit-10`, `k3s-burst-fit-20`, `k3s-burst-fit-40`. The number is the burst size N. Each runs `load/k3s-burst.js` with `BURST_N=<N>` and `SCENARIO=<key>`.

Apply id: `k3s-burst-fit-v1-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD`. `med` is `e2-medium` and `std2` is `e2-standard-2`; Terraform refuses an id whose arm does not match `machine_type`. The optional letter marks a replacement apply. `YYYYMMDD` is the UTC date of the apply. The adapter rejects any other form (`TEST_ID_MISMATCH`).

## Metrics

All per rung on the machine under test, plus the driver's k6 output. Missing data stays `null`; nothing is filled in.

| Metric | Source |
| --- | --- |
| **Node memory peak** (MemTotal − MemAvailable, MiB and % of MemTotal), idle baseline, time back to baseline | Guest sampler, `/proc/meminfo` every 1 s |
| **Pod memory peak** (MiB and % of the pod limit) | cgroup v2 `memory.peak` where present, else the 1 s `memory.current` maximum (a lower bound) |
| **Host overhead** (node used minus pod working set) | Same sampler |
| **OOM kills and restarts** | Pod restart count and last termination reason, cgroup `oom_kill` count, node kernel log OOM lines, kubelet eviction events. A node-level OOM or a K3s restart is its own category |
| **Probe failure rate** at the configured timeout, timeouts and non-2xx separately | k6 raw samples, scored window. Also recomputed offline at 2 s and 10 s thresholds as a sensitivity check |
| **Probe latency** p50 / p95 / p99 / max of completed probes | k6 raw samples, scored window |
| **Job outcomes**: accepted, rejected (503), completed, failed, time until all N complete | Probe responses and k6 |
| **Per-job timestamps**: queued, started, completed; start lag (started − queued) | `GET /jobs/log` after the rung. With `JOB_CONCURRENCY` 64 ≥ every N, this is the **concurrency ≥ N regime**: start lag is expected near zero, and it is reported, not assumed |
| **CPU**: node mean and peak; steal, run queue and CPU pressure (PSI) | Cloud Monitoring `instance/cpu/utilization`; guest `/proc/stat` and `/proc/pressure/cpu` |
| **Event-loop delay** | `/metrics`, read once by the driver after the rung (p99 and max since pod start). Reported, not scored |
| **Driver CPU** | Driver VM; above about 70% in the scored window invalidates the rung |
| **Covariates**: zone, boot image, K3s version, container image digest, kernel, cgroup version, pod spec, adapter version, pin, rung-start steal and idle | Recorded per rep |

Whether Cloud Monitoring exposes a scheduler-wait or credit-like metric for e2 shared-core machines is checked read-only in preflight. If it does not, only guest steal and PSI are used.

## Scoring (fixed here for both k3s-burst campaigns)

This rule is preregistered before any k3s-burst run and applies unchanged to `k3s-burst-holdout-v1`.

1. **3 valid reps per rung per arm.** Each rung is scored against the **mean of its 3 reps**, per metric. This is the primary score.
2. **Why the mean:** on low-utilisation rungs, rep-to-rep noise alone caps a per-rep score at about 95 even for a perfect prediction (on the committed oci-holdout-v3 collects, a prediction equal to the two-rep mean scores only about 95 per rep on the v1 composite), so per-rep scoring would penalize a correct model for noise. The GCP holdouts made the opposite choice ("per-rep results are primary"); this campaign differs on purpose.
3. **Per-rep scores and the spread** (min, max, coefficient of variation) are reported as secondary information, not as a pass criterion. A rung whose reps disagree strongly is flagged **high variance** rather than silently averaged: a coefficient of variation above **0.25** across the 3 reps of any relative metric. The flag never changes a band.
4. **Invalid reps:** a runner or infrastructure fault replaces the whole apply (see Replacement). OOM kills, restarts, probe timeouts, saturation and node crashes are **results**. A rep is never replaced because of its scores. A mean is computed only when all 3 reps of a rung are valid; otherwise the rung is reported **incomplete** and is not scored.
5. **Relative metrics** (node memory peak %, pod memory peak %, probe p95 of completed probes): `deltaPct = |predicted − measured_mean| / |measured_mean| × 100`, `accuracyPct = max(0, 100 − deltaPct)` (`typical/PREREGISTRATION.md` section 9.4). Bands: **pass** ≤ 20%, **marginal** > 20% and ≤ 35%, **fail** > 35%.
6. **Absolute-tolerance metrics:** probe failure rate, pass if within **5 pp** (three probes at a 10 s interval; recomputed if the interval changes). Memory peak %: an absolute tolerance of **2 pp** is reported alongside the relative score, as proposed. 2 pp is about 82 MiB on a 4 GiB node and about 164 MiB on an 8 GiB node.
7. **OOM / restart:** a binary hit or miss on "any OOM kill or restart occurred" (the mean of the 3 reps ≥ 0.5 counts as yes), with counts reported.
8. **No composite score in this campaign.** Each metric, rung and arm is reported separately, and rung labels are never combined. This is a choice for these two campaigns only, because no composite definition exists for memory and probe metrics; it is not a general rule (the accuracy page uses weighted composites for AWS and OCI). Tuning to raise any published number is still forbidden (`CONTRIBUTING.md`).
9. **Fit-set scores are labelled "fit" (in-sample)** and are never reported as holdout results.
10. **Who scores:** the runner returns raw collects and archives **without scoring**. Grok Bot runs the committed scorer `scripts/k3s_burst_score.py` (it recomputes every measured value from the raw archive with the same `k3s_metrics.py` the collect used, reads the frozen `predictions.json`, and reports any difference from the collect) and `redaction_scan.sh` on what comes back, and the results are published from that.

## Frozen predictions

"Before" predictions from the current engine for every rung and arm are frozen in `freeze/` in a pull request **after the harness merges and before the first apply**, as a record of the existing miss. They are data, not measurement code, so they are not part of the pin. The format and the check are in `freeze/README.md`. They are not edited after the first apply. The freeze records, with a UTC timestamp: the create inputs, the engine version and revision, and the production state of `CWM_ENABLE_GCP_FIT_V1` (**ON** in production since about 2026-11-26, after gcp-holdout-v2; the "default OFF" lines in the gcp-holdout result READMEs describe the code default), `CWM_RAMP_GAP_NOT_ERRORS` and `CWM_ENABLE_OCI_FIT_V1`. A flag change between freeze and scoring is reported.

## After the fit

Fit on the **fit-rung means only**, per metric and per arm, with a fit form declared before the fit. Coefficients are committed with a new measurement id. e2 results never feed any n2 or other machine-family curve, and nothing from another family feeds the e2 curve. Then the after-fit holdout predictions (N = 30 and 50, both arms) are frozen and `k3s-burst-holdout-v1` is merged and pinned. Nothing from the holdout is used to refit; a later refit makes those runs fit data and needs a new holdout.

## Engine changes that follow

Measurements never gate or withhold a prediction. These rules are conditions on **shipping** the engine change that this data calibrates:

- **(a) Per workload class.** Load-dependent memory is a curve for the K3s-burst class only, not one global curve. Existing typical, lean, GCP and OCI behaviour is unchanged. Before shipping, re-score the existing holdouts and require no drop:
  - typical-v1 after-fit holdout, 84.2 (reproduced by `typical/after-fit/score_export.py` in `scripts/ci.sh`);
  - the OCI 91.8% on the accuracy page, which is **derived from this repo, not engine-side**: the v1 weighted-closeness composite with cost excluded (P50 0.20, P95 0.25, CPU 0.20, throughput 0.15, error 0.10, renormalized by 1/0.9), averaged over the 8 rung-reps of oci-holdout-v3. The committed `typical/oci-holdout-v3/results/holdout-20261130/scores.csv` (`composite_v1`) gives 91.825, and it is re-scored from the committed collects with the frozen payloads in `typical/oci-holdout-v3/freeze/`;
  - the OCI frozen-predictions fixture keeps SHA-256 `6a735c8d9669e0fa1967fa4df3a3e4526ae7f55925c3fe31466d9fdcb697df03` before and after, and OCI outputs stay byte-identical.
- **(b) Timeout-as-failure is opt-in.** Only a request that sets a probe timeout takes the new path. A request with no timeout key is byte-identical to today. Exact-output parity on all existing fixtures (typical, lean, `gcp-fit-v1`, `oci-fit-v1`, and the frozen create payloads under `typical/`) is checked with `CWM_RAMP_GAP_NOT_ERRORS` set to **true and again to false**.
- **(c) e2 only, coexisting with the GCP fit.** The class is calibrated only on e2 measurements from these campaigns. It must not alter `gcp-fit-v1` (n2-standard-2, typical workload, flag ON): with `CWM_ENABLE_GCP_FIT_V1` on, its predictions are byte-identical before and after.
- **(d) Host overhead only with a control plane.** The separate K3s/Traefik/OS overhead applies only to stacks that run a Kubernetes control plane on the node. All other stacks keep the flat 0.5 GiB reserve.

The memory/timeout change does not ship in the same build as any OCI refit, so a regression can be attributed.

## Replacement

A **runner fault** (terraform apply error, gcloud or ssh failure, lost driver VM, K3s-ready gate timeout, baseline gate failing twice, a collect that cannot read raw samples) replaces the **whole apply**. Do not re-run a single rung on that stack. Do not pool rungs across applies. At most **3** replacement applies per rep and arm. A fourth fault **pauses and asks**.

### Stockouts and zones

- Zone order for `var.zone` is **us-central1-c, then us-central1-a, then us-central1-f**. A stockout of either VM moves to the next zone with a fresh apply.
- A partially provisioned attempt is **destroyed and cleanup-verified** before the fresh apply.
- If c, a and f are all stocked out, **pause and ask**. Do not try other zones or regions.
- Stockouts are **excluded** from the two-consecutive-identical-deterministic-error guard. Two consecutive applies that fail with the same deterministic error (not a stockout) stop and report.

### Control connection

IAP / SSH control-connection errors are transient. The controller reconnects with backoff for up to about 10 minutes and **never stops k6**. A rung is lost only if its raw k6 samples or guest samples cannot be collected; that is a runner fault.

## Spend

Soft cap **$25** of billed cost from the billing export for this campaign. At the cap, **pause and ask**. It never auto-stops, never destroys-and-continues, and never marks the campaign failed on its own. Estimated compute is about $1.40 for this campaign (about 2 h per apply at third-party list quotes of $0.0335/h for e2-medium and $0.0670/h for e2-standard-2, not verified against Google's price list), and about $2.5–5 for both campaigns including replacements. Disk, IP and network charges are not estimated. The cap is a guard, not a forecast.

## Cleanup

Destroy with the same variables used to apply. Then run `scripts/gcp-cleanup-sweep.sh` with `CWM_TEST_ID=<apply id>` immediately, and again **24 hours** later. Cleanup is **destroy-only**: retry `terraform destroy` every two hours; never delete by hand. Resource addresses are the `gcp-k3s` entry in `scripts/cleanup-compat.json`.

## Measurement pin

Current `main` at the time of writing is `b645bc378f8bd33d318b86bfe7c73bb103f13df4` (adapter **1.9.8**). That checkout has no k3s-burst keys: `run --scenario k3s-burst-fit-10` returns `UNKNOWN_SCENARIO`.

The preregistration pull request's merge commit (adapter **1.10.0**) registered the five keys, both ladders, the region, the arms, the timings and the apply-id rule, added `terraform/gcp-k3s`, `app-k3s-burst/` and `load/k3s-burst.js`, and refused every k3s-burst run and collect with `K3S_HARNESS_NOT_PINNED`. **Do not apply on that commit.**

The measurement pin is the **merge commit of the K3s harness pull request** (adapter **1.11.0**): k3s-burst run/collect in the adapter (K3s-ready gate, baseline gate, rung timing, raw k6 and guest-sample retrieval), `GET /jobs/log`, the `run-k3s` collect schema and example, the additive `k3s-node` / `driver` VM roles for the CPU selector, the read-only e2 metric check in preflight, the scorer, and `PIN.md`. A one-line follow-up writes the merge commit into `PIN.md`. The runner **must not apply** until `PIN.md` records that commit, the before-predictions are frozen, and Kevin gives the separate paid go.

## Code changes

Any change to the workload, sampler, load script, Terraform, adapter or scorer after the pin requires a **new version** (`k3s-burst-fit-v1.1`, new pin). Results from different pins or versions are never pooled. Runner-side launcher fixes outside cwm-bench are allowed only if they do not touch measurement, and their hash is recorded in the archive.

## Rules

- Measurements calibrate the engine; they never gate or withhold a prediction. A miss is published and the engine improves from owned data.
- These results override the model only for this workload class (single-node K3s, GCP e2, queued-job bursts) and the metrics measured. They are not evidence for other stacks, clouds, machine families or metrics.
- The workload is our own stand-in. No outside party's code, setup or numbers appear here or are used for calibration.
- **Publish regardless.** Every rung, rep, replacement and miss is published (`typical/PREREGISTRATION.md` section 10).

## Privacy

Archives and this directory contain no project id, project number, service-account email, billing account id, billing table name or instance identifiers beyond redacted forms.

## Amendment: driver results-directory permission fix before any scored data

After the measurement pin `809f931f1fb3f206bfc561b98996ca697450467c`, the first paid applies failed before any rung started. The driver startup script created `/opt/cwm-bench/results` as root with mode 0755, and the adapter, running over SSH as the non-root user, could not create `results/raw/<campaign>/<run>` (`Permission denied`). No rung ran, no collect was produced, and no scored data exists.

The fix changes only `terraform/gcp-k3s/userdata/driver.sh.tftpl`: the driver creates `/opt/cwm-bench/results` and `/opt/cwm-bench/results/raw` with mode 1777. `/opt/cwm-bench/load` stays 0755. The workload, load script, sampler, adapter, scorer, ladders, apply-id rule, scoring rules and frozen before-predictions are unchanged. The before-predictions in `freeze/` are not edited.

Because no scored data exists, this campaign keeps the name `k3s-burst-fit-v1` and its frozen predictions; it does not become `k3s-burst-fit-v1.1`. Under "Code changes" it gets a new measurement pin: the merge commit of the fix, written into `PIN.md` by a one-line follow-up pull request, as before. The runner must not apply until `PIN.md` records that commit. The failed applies under `809f931f` produced no data and are not results; nothing from them is pooled.

Apply ids restart under the new pin: each rep and arm starts suffix-free, the letters a, b and c count replacement applies only within the new-pin campaign, and `YYYYMMDD` is still the UTC date of each apply, which may be 20261217. The four void attempts under pin `809f931f` (r1-med, r1-meda, r1-medb, r1-medc) are recorded in the runner's archive only; they produced no collects and are never scored or pooled.

## Amendment: collect transport fix and bounded IAP retry before any scored data

After the measurement pin `1c45372358a2883af8c7277b4a1e5d83a345e7e6`, the paid campaign was restarted. One rung, `k3s-burst-fit-10`, ran to completion, and its collect then failed with `Z_DATA_ERROR` (`invalid stored block lengths`). The k3s-burst fetch commands (`driver-fetch` and `node-fetch`) return the raw files as base64 inside JSON on SSH stdout, and the adapter redacts every subprocess stdout. The redaction pattern for 40-character mixed-case tokens treats `+` and `/` as boundaries, so it can replace slices inside a base64 payload, which corrupts the gzip data. No collect was produced, and no scored data exists. Two later replacement applies failed at `wait-ready` with the transient IAP error `4047: 'Failed to lookup instance'` shortly after `terraform apply`; IAP `4003: 'failed to connect to backend'` had also failed `wait-ready` earlier.

The fix changes only the adapter transport. The two fetch calls return SSH stdout unredacted, and that stdout is parsed, never printed; stderr and SSH error messages stay redacted, and every other command's stdout is redacted as before. The decoded files are the raw measurement files, which are archived as collected and redacted only in exported archives, so they are not redacted after decoding. The redaction patterns themselves are unchanged. The k3s-burst SSH path (ready and baseline gates, k6 start and status, and both fetches) retries only IAP 4003 and 4047 failures, at most 5 times and 60 s apart, and then reports the original `GCP_SSH_FAILED`; other SSH failures are not retried. These tunnel failures happen before the remote command runs. The adapter version becomes 1.11.1.

The workload, load script, sampler, Terraform, rung timing, gates, ladders, apply-id rule, scorer, scoring rules, replacement rule and frozen before-predictions are unchanged. The before-predictions in `freeze/` are not edited. The retry changes only whether a transient tunnel failure ends an apply; it does not change what is measured.

Because no scored data exists, this campaign keeps the name `k3s-burst-fit-v1` and its frozen predictions; it does not become `k3s-burst-fit-v1.1`. Under "Code changes" it gets a new measurement pin: the merge commit of the fix, written into `PIN.md` by a one-line follow-up pull request, as before. The runner must not apply until `PIN.md` records that commit.

Apply ids restart under the new pin: each rep and arm starts suffix-free, the letters a, b and c count replacement applies only within the new-pin campaign, and `YYYYMMDD` is still the UTC date of each apply. The attempts under pin `1c45372` (r1-med, r1-meda, r1-medb, r1-medc) are recorded in the runner's archive only; none produced a collect, and they are never scored or pooled. The earlier void attempts under pin `809f931f` stay in the runner's archive only and are never scored or pooled.
