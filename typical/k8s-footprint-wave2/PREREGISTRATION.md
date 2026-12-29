# k8s-footprint-wave2

This directory is the **fit / measurement** preregistration for `k8s-footprint-wave2`, a runtime footprint campaign for six container images on a single-node K3s cluster on GCP. It measures the idle and loaded runtime footprint (memory and CPU) of each image's own container, one image at a time, on top of stock single-node K3s `v1.37.3+k3s1`:

| Image | Repository and tag |
| --- | --- |
| `postgres` | `docker.io/library/postgres:19.0` |
| `redis` | `docker.io/library/redis:8.12.2` |
| `mongo` | `docker.io/library/mongo:9.0.9` |
| `prometheus` | `docker.io/prom/prometheus:v3.17.0` |
| `grafana` | `docker.io/grafana/grafana:13.4.1` |
| `ollama` | `docker.io/ollama/ollama:0.40.26` with model `qwen2.5:0.5b` |

`k8s-footprint-wave2` is a **new campaign**. It does not supersede `k8s-footprint-wave1`, `k8s-footprint-wave1.1` or `k8s-footprint-wave1.2` (`typical/k8s-footprint-wave1*/`), whose preregistrations, pins and results stay on record unchanged. It reuses the `k8s-footprint-wave1` sampler, controller helpers and reducer functions unchanged from `footprint-k8s-wave1/`, on the same `terraform/gcp-k3s` `footprint_mode` stack.

### Background

- The harness and adapter key were added by pull request #115 (adapter `1.18.0`, scenario key `k8s-footprint-wave2`), merged as `24dcbc8a9718792fa92b846704cf3bdac8cae4c8`.
- One **unscored short-timing rehearsal**, `k8s-footprint-wave2-r3-std2c-20261229` (`us-central1-c`, 2026-12-29), ran on a scratch copy in which only the three timing constants were changed to a 30 s settle, a 60 s window and a 15 s warm-up. It passed on the first attempt: all 14 stages were collected, the collect was valid with no problems, all 8 pin checks passed, every image's load completed with 0 failed operations or requests, and no fix was needed. The VMs were destroyed and cleanup was verified clean. Estimated cost was about **$0.11**. The rehearsal is not a paid rep and is not a result of this campaign. **Nothing from the rehearsal is pooled with `k8s-footprint-wave2`, and none of its values is used** as a catalog value, an expectation or a threshold.
- Because the rehearsal needed no fix, the measurement pin is the pull request #115 merge commit, unchanged.

It is a **measurement / calibration campaign, not a blind holdout**. There are no frozen predictions, nothing is scored against a prediction, and **cost is not modelled or scored**. The campaign produces measured values, their spread across reps, and proposed catalog entries with receipts. Whether any entry is added to a catalog is decided separately after the results are published.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin** (`PIN.md`). A branch name is not a pin. **No paid apply is allowed until this pull request is merged on `main` and a separate paid go is given.**

## Topology

| Piece | Value |
| --- | --- |
| Module | `terraform/gcp-k3s` applied with `footprint_mode = true` (opt-in; the default `false` leaves the burst campaigns unchanged) |
| Region, zone | `us-central1`. One zone per apply for both VMs, starting in `us-central1-c`, rotated **c, then a, then f** on stockout and recorded per apply |
| Node (machine under test) | 1 × `e2-standard-2` (2 dedicated vCPU, 8 GiB). `e2-medium` is not used: it is shared-core, so CPU millicores would include steal noise |
| Driver | 1 × `e2-standard-2` in the same zone, k6 **v0.54.0**, running the database load generator (`footprint-k8s-wave2/driver/db-load.py`), the HTTP load script (`footprint-k8s-wave2/driver/http-load.js`) and the Prometheus metrics exporter (`footprint-k8s-wave2/driver/metrics-exporter.py`) |
| OS | Pinned Rocky Linux 9.8 boot image (supplied as a runtime variable, never committed), cgroup v2 |
| K3s | Single server at `v1.37.3+k3s1`, default install, installed by the stage controller only after the `bare-os` stage |
| Disk | 30 GiB `pd-balanced` boot disks on both VMs |
| Network | No load balancer. Each image is reached from the driver on NodePort **30080**; for `k8s-footprint-wave2` apply ids only, the driver-to-node firewall rule also allows TCP 30080. One footprint-only firewall rule lets the node reach the driver (TCP 18080), which Prometheus uses to scrape the driver exporter. IAP SSH is the only ingress |

With `footprint_mode = true` the node boots the pinned OS without installing K3s, deploying the burst app or starting the burst sampler (`terraform/gcp-k3s/userdata/node-footprint.sh.tftpl`), so stage 1 is measured on the fresh OS.

## Stages and sequence

One `run` per fresh apply drives **14 stages** in order. The adapter allows one run per fresh apply.

| Stage | Name | What is measured |
| ---: | --- | --- |
| 1 | `bare-os` | Fresh Rocky Linux 9.8 VM before K3s is installed |
| 2 | `stock-k3s` | K3s `v1.37.3+k3s1` default install, no workload |
| 3–4 | `postgres-idle`, `postgres-loaded` | Postgres 19.0 |
| 5–6 | `redis-idle`, `redis-loaded` | Redis 8.12.2 |
| 7–8 | `mongo-idle`, `mongo-loaded` | MongoDB 9.0.9 |
| 9–10 | `prometheus-idle`, `prometheus-loaded` | Prometheus v3.17.0 |
| 11–12 | `grafana-idle`, `grafana-loaded` | Grafana 13.4.1 |
| 13–14 | `ollama-idle`, `ollama-loaded` | Ollama 0.40.26 with `qwen2.5:0.5b` |

`bare-os` and `stock-k3s` each wait until ready, settle **300 s**, and are sampled for **600 s at 1 Hz**.

Then, for each image in the order postgres, redis, mongo, prometheus, grafana, ollama, one at a time:

1. The image is pulled by index digest (`crictl pull`, retried; if the pre-pull fails, kubelet pulls the same digest), `manifests/<image>.yaml` is applied with `kubectl apply --server-side --force-conflicts`, and the controller polls until the Deployment exists and its pod is ready. For Ollama, the controller first places the pinned model on disk (see **Images and configuration**).
2. The driver seeds the dataset (postgres, redis, mongo) or probes the endpoint (prometheus `/-/ready`, grafana `/api/dashboards/uid/cwm-bench`, ollama `/api/tags`) over NodePort 30080, so a broken path fails before any window (`FOOTPRINT_SEED_FAILED`).
3. `<image>-idle`: **300 s settle, 600 s window at 1 Hz**, with no load.
4. The driver starts the fixed load. `<image>-loaded`: **60 s warm-up, then a 600 s window at 1 Hz**. The load runs for warm-up + window + **30 s** (690 s), so it covers the whole window.
5. The driver waits for the load to exit, the namespace is deleted, the controller waits until the namespace and the pod cgroup are gone, and the image is removed (and the Ollama model directory deleted).
6. The controller waits up to 120 s for node memory to return within 512 MiB of the `stock-k3s` baseline. The outcome is recorded in `teardown`; a miss does not fail the run, because image values come from the container and not from node deltas.

Every image runs as one replica in namespace `cwm-fp-<image>`, with no resource requests or limits and a TCP or HTTP readiness probe only.

**Recorded at every sample:** node memory (`/proc/meminfo`) and CPU (`/proc/stat` including steal), the `k3s.service` cgroup, every pod and container cgroup (`memory.current`, `memory.peak`, `memory.stat` `anon`/`file`/`inactive_file`, `cpu.stat` `usage_usec`), summed process Rss and Pss from `smaps_rollup`, and the pod list with images, image ids, readiness and restart counts. Samples and pod polls are written per stage. The driver records 1 Hz CPU samples per image, the load summary and exit code, the seed or probe record, and for Prometheus the exporter scrape statistics.

## Images and configuration

- **postgres:** `POSTGRES_USER`/`POSTGRES_DB` `cwmbench`/`bench`, fixed benchmark-only password, data on an `emptyDir`. Default server settings.
- **redis:** no auth (image default); background RDB snapshots off (`redis-server --save ""`), so a fork-and-save does not land at random inside one window.
- **mongo:** root user with auth enabled, fixed benchmark-only password.
- **prometheus:** the image's self-scrape plus 20 jobs `bench-0` … `bench-19` against the driver exporter, `scrape_interval: 15s`. The exporter serves one gauge per target while idle and 500 series per target during the loaded stage; the switch happens when the load starts.
- **grafana:** one provisioned dashboard (`cwm-bench`, five text panels). Anonymous viewer access is enabled for the load. Telemetry, update checks, news and plugin preinstall are off.
- **ollama:** `OLLAMA_MODELS=/models` on a hostPath of `/opt/cwm-k3s/ollama-models`, `OLLAMA_KEEP_ALIVE=-1`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_CONTEXT_LENGTH=2048`, `OLLAMA_NO_CLOUD=1`. Before the manifest is applied, the controller verifies the committed model manifest and downloads every blob by digest. After the pod is ready it checks that `/api/tags` reports the pinned manifest digest and that `/api/ps` lists no loaded model; otherwise the run fails.

Postgres and MongoDB use SCRAM-SHA-256 authentication. The servers are throwaway and reachable only from the driver.

## Load profiles

| Image | Generator | Load |
| --- | --- | --- |
| postgres | `driver/db-load.py` | pgbench-shaped schema at scale 1 (100,000 accounts) and the pgbench default TPC-B-like transaction (3 UPDATE, 1 SELECT, 1 INSERT in one transaction) at **100 transactions/s** over 4 connections, SCRAM-SHA-256 auth. |
| redis | `driver/db-load.py` | 100,000 seeded keys with 256-byte values; **1000 operations/s** over 4 connections, 60% GET of seeded keys and 40% SET into a second key space capped at 100,000 keys. |
| mongo | `driver/db-load.py` | 10,000 seeded documents with a 256-byte payload and one secondary index; **250 operations/s** over 4 connections, 60% find by `_id` and 40% insert of 2 KiB unique-payload documents into a second collection capped at 50,000 documents, SCRAM-SHA-256 auth. |
| prometheus | k6 `driver/http-load.js` | 20 synthetic targets on the driver exporter, 500 series each (**10,000 series**), scraped every 15 s, plus **5 PromQL queries/s** from k6. |
| grafana | k6 `driver/http-load.js` | **10 requests/s** from k6 as an anonymous viewer, rotating over dashboard fetch, dashboard search and the dashboard HTML page. |
| ollama | k6 `driver/http-load.js` | **One `/api/generate` request every 10 s** with a fixed prompt, `num_predict` 16, `temperature` 0, `seed` 42, `num_ctx` 2048, `num_thread` 1, CPU only. |

## Frozen definitions

- **MiB** = bytes / 1,048,576 (KiB / 1024).
- **Node used MiB:** median over the window of `(MemTotal - MemAvailable) / 1024`.
- **Node CPU millicores:** busy jiffies / total jiffies over the window × CPU count × 1000, where busy = total − idle − iowait.
- **Image memory, default:** median over the window of the summed process Rss (`smaps_rollup`) of the image container's processes / 1024, as in `k8s-footprint-wave1`. Used for redis, mongo, prometheus, grafana and ollama (`memoryMetric: "rss"` in `images.json`).
- **Image memory, postgres:** median over the window of the summed process **Pss** of the container's processes / 1024 (`memoryMetric: "pss"`). Postgres runs 8–12 processes that all map the same `shared_buffers` shared memory, and summed Rss counts that shared memory once per process, so summed Rss overstates Postgres memory (about 3× Pss under load in a local check). Summed Pss divides each shared page among the processes that map it, so it counts that memory once.
- **Recorded beside the memory value for every image:** `processRssMiB`, `processPssMiB`, cgroup `memoryCurrentMiB`, `memoryAnonMiB`, `workingSetMiB` (`memory.current − inactive_file`) and the process count.
- **Field name:** the collect reports each image's memory value as `images.<image>.idle.memoryRssMiB` and `images.<image>.loaded.memoryRssMiB`, and names the metric in `images.<image>.memoryMetric`. **For postgres, `memoryRssMiB` holds summed Pss**, not Rss; its summed Rss is in `crossCheck.<state>.processRssMiB`.
- **Image CPU millicores:** container cgroup `usage_usec` delta over the window / window seconds / 1000.
- **k3s baseline:** `stock-k3s` node values and the `stock-k3s` minus `bare-os` delta, recorded for context. It is not a wave 2 catalog quantity.
- **Ollama idle** is the Ollama server with `qwen2.5:0.5b` **on disk and not loaded** into memory. The idle window comes before any generation request, and the controller fails the run if the model is already loaded before it. The first request in the loaded-stage warm-up loads the model, and `OLLAMA_KEEP_ALIVE=-1` keeps it loaded through the loaded window. The Ollama idle value therefore does not include the loaded model.

### Catalog quantities

Each image has four quantities. The catalog memory field of each image is fed by the value below.

| Image | Catalog memory field fed by | Idle memory | Loaded memory | Idle CPU | Loaded CPU |
| --- | --- | --- | --- | --- | --- |
| postgres | **summed process Pss** (reported as `memoryRssMiB`, `memoryMetric` "summed process Pss") | `postgres-idle` | `postgres-loaded` | `postgres-idle` | `postgres-loaded` |
| redis | summed process Rss | `redis-idle` | `redis-loaded` | `redis-idle` | `redis-loaded` |
| mongo | summed process Rss | `mongo-idle` | `mongo-loaded` | `mongo-idle` | `mongo-loaded` |
| prometheus | summed process Rss | `prometheus-idle` | `prometheus-loaded` | `prometheus-idle` | `prometheus-loaded` |
| grafana | summed process Rss | `grafana-idle` | `grafana-loaded` | `grafana-idle` | `grafana-loaded` |
| ollama | summed process Rss (idle = model on disk, not loaded) | `ollama-idle` | `ollama-loaded` | `ollama-idle` | `ollama-loaded` |

Memory is the image's `memoryRssMiB` and CPU is the image's `cpuMillicores` in that window. PSS/RSS cross-checks, cgroup `memory.current`, `anon` and working set are archived alongside.

### Aggregation and receipt readiness

- **Catalog value = median of the 3 valid reps**, computed per quantity. Report min, max and spread (max − min).
- A quantity is **receipt-ready** when all 3 reps are valid and its spread is at most **10% of the median**, or at most **16 MiB** (memory) / **20 millicores** (CPU) for small values.
- **Loaded memory at least idle memory:** an image's catalog entry also requires `loaded.memoryRssMiB >= idle.memoryRssMiB` on the medians (the collect reports this per rep as `loadedMemoryAtLeastIdle`). The reducer reports it and it **does not affect apply validity**. If an image's medians fail it, that image's memory pair is not receipt-ready and no entry is proposed for that image; the other images are unaffected.
- **Per-image independence:** receipt readiness is decided per image. If one image has a quantity that fails the spread rule, or fails the loaded-memory check, that image gets no proposed entry, and the other images' entries are still proposed if they meet their own rules. A quantity that is not receipt-ready is still published as measured.
- Proposed receipt ids: `k8s-footprint-wave2-<image>-<YYYYMMDD>` (`<image>` = `postgres`, `redis`, `mongo`, `prometheus`, `grafana` or `ollama`). The public results record the measurement pin, campaign, versions, image and model digests, OS and kernel beside each proposed entry.
- Aggregation and receipt readiness are computed offline from the returned collects and raw archive, never by the runner.

## Replicates, apply IDs and verification gate

- **Replicates:** 3 fresh valid applies (`r1`, `r2`, `r3`), one node each, giving 3 collects.
- **Apply ID format:** `k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD`, where `YYYYMMDD` is the UTC date on which that apply starts. Each rep starts suffix-free; `a`, `b` and `c` mark whole-apply replacements of that rep, counted only within this campaign. Adapter `1.18.0` rejects any other id on this key (`TEST_ID_MISMATCH`).
- **Already used:** `k8s-footprint-wave2-r3-std2c-20261229` was used by the unscored rehearsal and must not be reused. If `r3` needs a third replacement while the UTC date is 20261229, or any rep has used every suffix available to it on a date, the campaign pauses and asks.
- **Apply order:** `r1-std2`, `r2-std2`, `r3-std2`, one apply at a time, with destroy and verified cleanup before the next apply starts.
- **One-time verification gate on `r1`:** there is no separate validation apply. `r1` runs the full protocol. After `r1`'s collect, a one-time check verifies that the bare-OS stage ran before K3s was installed, that all 14 stages were collected in order with the configured settle, window and warm-up (300 s, 600 s, 60 s, 1 Hz), that the collect is complete, and that each image's recorded image id (`covariates.imageIds.<image>`) contains its pinned index digest or amd64 digest and that the recorded Ollama model digest (`covariates.ollamaModelDigest`) equals the pinned manifest digest. If `r1` passes and is valid, it counts as rep `r1`, and `r2` and `r3` continue unattended. If the gate fails, it is a measurement-code failure, not a runner fault: the apply is not replaced, and the campaign pauses and reports.

## Validity

An apply is valid only when its collect has `validity.valid === true`. The pinned reducer and adapter check:

- `allStagesCollected`: all 14 stages collected with window markers;
- `stageCoverageOk`: sampler coverage at least 95% of each window;
- `stageWindowLengthOk`: each window within max(5 s, 2%) of the configured 600 s;
- `imagesSampled`: in each image window, the image container is sampled in at least 95% of expected samples and has memory and CPU values;
- `oneImageAtATime`: no pod of another `cwm-fp-*` image namespace in an image window;
- `imagesRemoved`: every image's namespace and pod cgroup were gone after its teardown;
- `noPodRestarts`: no pod restarts inside any window (restart deltas inside the window, as in `k8s-footprint-wave1.2`);
- `allPodsReady`: all running pods Ready in every window;
- `cgroupV2`;
- `noKernelOom`: no kernel OOM line;
- `driverCpuBelow70Pct`: driver CPU below 70% over every image's loaded window;
- `loadDelivered`: for every image, load exit code 0, failed rate at most 1%, succeeded operations or requests at least 95% of scheduled, and for Prometheus all 20 scrape targets active;
- `pinsMatch`: K3s version, every image digest and the Ollama model digest match the pins.

`loadedMemoryAtLeastIdle` and the teardown memory-return outcome are reported and do not affect validity.

## Runner faults, replacements and stop rules

- **Runner-side faults are invalid reps**, never scored or aggregated. They include a terraform apply error, a gcloud or SSH failure, a lost VM, `FOOTPRINT_READY_TIMEOUT`, `FOOTPRINT_BARE_OS_INVALID`, `FOOTPRINT_DRIVER_IP_MISSING`, `FOOTPRINT_SEED_FAILED`, `FOOTPRINT_START_FAILED`, `FOOTPRINT_STAGE_FAILED`, `FOOTPRINT_RUN_TIMEOUT`, `FOOTPRINT_LOAD_NOT_STARTED`, `FOOTPRINT_LOAD_STOP_TIMEOUT`, `FOOTPRINT_REMOTE_OUTPUT_INVALID`, `FOOTPRINT_RAW_MISSING`, `FOOTPRINT_REDUCE_FAILED`, and a collect with `validity.valid` false.
- A runner fault replaces the **whole apply** with a fresh apply (`a`, then `b`, then `c`). Never re-run a stage on the same apply, and never pool stages across applies. At most 3 replacement applies per rep; a fourth fault for the same rep pauses and asks.
- **Deterministic stop rule:** stop immediately and report after two consecutive applies fail with the same deterministic error code and message (quota, API disabled, permission, validator, `FOOTPRINT_STAGE_FAILED` with the same stage and error, `FOOTPRINT_SEED_FAILED` with the same image and error, or `GCP_SSH_FAILED` with the same stderr), whatever earlier applies did. Do not start a third attempt with that error. Stockouts and API 5xx responses are transient.
- **Pause only for:** a measurement-code change, a failed suite, spend over the cap, a cleanup failure, two consecutive identical deterministic errors, a failed one-time verification gate on `r1`, or a prereg violation. Otherwise the runner does the obvious next step and logs it.
- **Runner rules:** no GitHub integration, writes, pull requests or comments; anonymous read-only HTTPS clone of the public repository only; unlimited CPU-credit (bursting) mode; the runner returns the redacted collect JSONs and raw archive without scoring, aggregation or commentary.

## Redaction

Before publishing, replace the GCP project id and project number, service-account and other account emails, billing account id and billing table name, VM IP addresses, SSH keys, numeric instance ids and numeric network ids with `REDACTED`, including inside gzip files. Redact only inside JSON string values so every JSON file stays valid JSON; never replace a numeric value. The original unredacted archive is kept privately as evidence.

## Spend

Fixed timing is 186 minutes per rep (2 × 15 + 6 × 26). With pulls, handshakes, teardown, provisioning and cleanup, expect about 3.6–4 hours and about $0.50–$0.60 per rep, or about **11–12 hours and $1.50–$1.80** for three reps (list-price based). Soft cap **$25** of billed cost for this campaign, **pause and ask**, never auto-stop.

## Cleanup

Cleanup is destroy-only with the same Terraform variables used to apply, followed by `scripts/gcp-cleanup-sweep.sh`. Zero cwm-bench instances and zero k3s networks, disks, firewall rules (including the footprint-only rules) and addresses must remain before the next apply and after the campaign. The sweep runs again 24 hours after the final cleanup.

## Measurement pin

The measurement pin is `24dcbc8a9718792fa92b846704cf3bdac8cae4c8` (the merge commit of pull request #115, adapter **1.18.0**), recorded in `PIN.md`. This pull request adds only the `k8s-footprint-wave2` preregistration and pin; it makes no adapter or measurement-code change.

## Code changes

Any change to measurement code, the manifests, the model manifest, the load scripts, the exporter, the adapter or Terraform after the pin requires a **new campaign version** (`k8s-footprint-wave2.1`) with a new pin. Measurements from different pins are never pooled.
