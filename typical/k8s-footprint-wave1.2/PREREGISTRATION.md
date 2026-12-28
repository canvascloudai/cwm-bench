# k8s-footprint-wave1.2

This directory is the **fit / measurement** preregistration for `k8s-footprint-wave1`, a runtime footprint campaign for Kubernetes components and one container image on a single-node K3s cluster on GCP. It measures the idle and loaded runtime footprint (memory and CPU) of:

- the `k3s` component: stock single-node K3s `v1.37.3+k3s1` with its default bundled system pods, excluding the bare OS;
- the `argo-cd` component: the default Argo CD `v3.6.7` install, excluding K3s and the bare OS;
- the `litellm` image: `docker.io/litellm/litellm:v1.115.1`, idle and under a fixed load.

`k8s-footprint-wave1.2` is a **new campaign version** of `k8s-footprint-wave1`, as required by the "Code changes" rule after a measurement-code change. It supersedes `k8s-footprint-wave1.1` (`typical/k8s-footprint-wave1.1/`) and `k8s-footprint-wave1` (`typical/k8s-footprint-wave1/`), whose preregistrations and pins stay on record unchanged.

### Why k8s-footprint-wave1.2 exists

- `k8s-footprint-wave1` ran under measurement pin `03045fa33b778162096186f1c726b7bf57a3a0b6` (pull request #108 merge commit). It **paused after two consecutive deterministic failures** with the same error: applies `r1-std2` and `r1-std2a` (both `us-central1-c`) each completed the `bare-os` stage and then failed in `install_k3s`, where `kubectl wait --for=condition=Ready node/cwm-k3s-node` ran immediately after the K3s `install.sh` returned, before the node had registered, and failed with `nodes "cwm-k3s-node" not found`. The campaign produced **0 valid collects**. Both applies were destroyed and cleanup was verified clean. Estimated spend was about **$0.11**. Pull request #110 fixed that readiness race, and `k8s-footprint-wave1.1` was pinned at `077819390091169cd603cd73e52fc80498f30785` (pull request #110 merge commit).
- `k8s-footprint-wave1.1` ran under that pin and **paused with 0 valid collects**. `r1-std2b-20261228` failed at the start of the run with `GCP_SSH_FAILED`: `driver-stub-start` hit `Permission denied: '/opt/cwm-bench'`, a driver bootstrap race in which the run checked that the K3s node was ready but not that the driver bootstrap had finished. `r1-std2c-20261228` completed `bare-os` and `stock-k3s` and then failed at the Argo CD install: client-side `kubectl apply` rejected the `applicationsets.argoproj.io` CRD because its `metadata.annotations` exceeded the 262,144-byte `last-applied-configuration` limit (`Too long`). Both applies were destroyed and cleanup was verified clean. Estimated spend was about **$0.11**.
- One **unscored short-timing rehearsal**, `r3-std2c-20261228` (30 s settle, 60 s window, 15 s warm-up; about **$0.09**; destroyed and verified clean), then ran on a scratch copy. The Argo CD server-side apply and the driver readiness wait worked. LiteLLM `v1.115.1` refused to start without a master key, so the rehearsal added `LITELLM_DANGEROUSLY_PERMIT_WEAK_OR_UNSET_MASTER_KEY=true` on that scratch copy and reran the five stages on the same VM after removing K3s. With that setting, all five stages, k6 (**751 requests, 0 failed**) and collect completed, and the version and image pin checks passed. The collect was invalid only for `noPodRestarts`: `argocd-dex-server` restarted twice during the Argo CD install, before the Argo CD measurement window, and the reducer counted cumulative restarts since boot. The rehearsal is not a paid rep and is not a result of this campaign.
- Pull request #112 made four measurement-code fixes:
  - `install_argocd` uses `kubectl apply --server-side --force-conflicts`, which installs the same stock Argo CD resources and avoids the client-side annotation limit.
  - The remote helper gains a read-only `driver-status` check, and `wait-ready` and `run` (before `driver-stub-start`) wait, bounded, until the driver bootstrap has created `/opt/cwm-bench`, a writable `/opt/cwm-bench/results/raw`, and `/opt/cwm-bench/TARGET.env` with the measurement SHA, and the stub and k6 are present.
  - The LiteLLM manifest sets `LITELLM_DANGEROUSLY_PERMIT_WEAK_OR_UNSET_MASTER_KEY=true` so `v1.115.1` starts without a master key. The load script sends no key, and the node is reachable only from the driver.
  - `noPodRestarts` checks restart deltas inside each stage's measurement window, per `(namespace, pod uid, container)`, instead of the cumulative `restartCount` since boot. A container fails when its `restartCount` rises above its baseline in the window, or when a pod uid absent from the baseline appears in the window with `restartCount > 0`. Restarts from an earlier install are recorded as informational `preWindowMaxRestartCount` and do not fail the window. This matches the validity rule that there are no pod restarts in every window. Stage definitions, settle, window and warm-up timings, sampling, and the catalog quantities are unchanged.
- Because the measurement code changed, this is campaign version `k8s-footprint-wave1.2` with a new measurement pin: `2f9d23611fc4ce40334bb94ccc79f86b432be957`, the merge commit of pull request #112.
- **Fresh start:** `k8s-footprint-wave1.2` starts with **replacement counts reset to 0** for every rep. The failed applies of `k8s-footprint-wave1` and `k8s-footprint-wave1.1`, and the unscored rehearsal, do not count as replacements or toward any stop rule here. Nothing from those prior attempts or from the rehearsal is pooled with `k8s-footprint-wave1.2`.
- **Unchanged:** topology, stages, frozen definitions, catalog quantities, aggregation and receipt readiness, replicates, apply id format, the one-time verification gate on `r1`, runner faults, replacement and stop rules, redaction, spend and cleanup are the same as `k8s-footprint-wave1.1`. The validity rule is unchanged in meaning (no pod restarts in every window); only the reducer check now measures restarts inside each window. The adapter scenario key stays `k8s-footprint-wave1` (adapter `1.17.0`), so apply ids keep the `k8s-footprint-wave1-` prefix.

It is a **measurement / calibration campaign, not a blind holdout**. There are no frozen predictions, nothing is scored against a prediction, and **cost is not modelled or scored**. The campaign produces measured values, their spread across reps, and proposed catalog entries with receipts. Whether any entry is added to a catalog is decided separately after the results are published.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin** (`PIN.md`). A branch name is not a pin. **No paid apply is allowed until this pull request is merged on `main` and a separate paid go is given.**

## Topology

| Piece | Value |
| --- | --- |
| Module | `terraform/gcp-k3s` applied with `footprint_mode = true` (opt-in; the default `false` leaves the burst campaigns unchanged) |
| Region, zone | `us-central1`. One zone per apply for both VMs, starting in `us-central1-c`, rotated **c, then a, then f** on stockout and recorded per apply |
| Node (machine under test) | 1 × `e2-standard-2` (2 dedicated vCPU, 8 GiB). `e2-medium` is not used: it is shared-core, so CPU millicores would include steal noise |
| Driver | 1 × `e2-standard-2` in the same zone, k6 **v0.54.0**, running the fixed-response stub upstream and the loaded-stage k6 script |
| OS | Pinned Rocky Linux 9.8 boot image (supplied as a runtime variable, never committed), cgroup v2 |
| K3s | Single server at `v1.37.3+k3s1`, default install, installed by the stage controller only after the `bare-os` stage |
| Disk | 30 GiB `pd-balanced` boot disks on both VMs |
| Network | No load balancer and no database. One footprint-only firewall rule lets the node reach the stub upstream on the driver (TCP 18080). IAP SSH is the only ingress |

With `footprint_mode = true` the node boots the pinned OS without installing K3s, deploying the burst app or starting the burst sampler (`terraform/gcp-k3s/userdata/node-footprint.sh.tftpl`), so stage 1 is measured on the fresh OS.

## Stages

One `run` per fresh apply drives five stages in order. Each stage waits until ready, settles **300 s**, and is then sampled for **600 s at 1 Hz** by `footprint-k8s-wave1/node/footprint-sampler.py`. The adapter allows one run per fresh apply.

| Stage | Name | What is on the node |
| ---: | --- | --- |
| 1 | `bare-os` | Fresh Rocky Linux 9.8 VM before K3s is installed |
| 2 | `stock-k3s` | K3s `v1.37.3+k3s1` default install (`server --write-kubeconfig-mode=0644`), no workload: the k3s server plus the default bundled system pods (`coredns`, `traefik`, `metrics-server`, `local-path-provisioner`, `klipper-lb`, and the `klipper-helm` install Jobs) |
| 3 | `argo-cd` | Stage 2 plus Argo CD `v3.6.7` default `install.yaml` in namespace `argocd`; no Applications and no sync load |
| 4 | `litellm-idle` | Stage 3 plus LiteLLM `v1.115.1` (1 replica, no database, no resource requests or limits) in namespace `cwm-footprint`, routed to the stub upstream on the driver, with no requests |
| 5 | `litellm-loaded` | Stage 4 under k6 from the driver at **10 requests/s** (constant arrival rate) against LiteLLM `/v1/chat/completions` through Traefik, for a **60 s warm-up + 600 s measured window** |

**LiteLLM load and stub.** The stub upstream (`footprint-k8s-wave1/driver/stub-upstream.py`) is a fixed-response OpenAI-compatible server on the driver VM (TCP 18080) that returns the same fixed reply after a fixed **50 ms** delay. LiteLLM forwards every request to it. There are **no external LLM API calls and no provider keys**; the manifest uses a dummy key. The k6 script is `footprint-k8s-wave1/driver/litellm-loaded.js` with the fixed model `cwm-stub` and a fixed prompt.

**Recorded at every sample:** node memory (`/proc/meminfo`) and CPU (`/proc/stat` including steal), the `k3s.service` cgroup, every pod and container cgroup (`memory.current`, `memory.peak`, `memory.stat` `anon`/`file`/`inactive_file`, `cpu.stat` `usage_usec`), summed process Rss and Pss from `smaps_rollup`, and the pod list with images, image ids, readiness and restart counts. The driver records 1 Hz CPU samples, the k6 summary and exit code, and the stub request log.

## Frozen definitions

- **MiB** = bytes / 1,048,576 (KiB / 1024).
- **Node used MiB:** median over the window of `(MemTotal - MemAvailable) / 1024`.
- **Node CPU millicores:** busy jiffies / total jiffies over the window × CPU count × 1000, where busy = total − idle − iowait.
- **Image `memoryRssMiB`:** median over the window of the summed process Rss (`smaps_rollup`) of the container's processes / 1024. PSS, working set (`memory.current − inactive_file`) and cgroup `memory.current` are recorded beside it.
- **Image CPU millicores:** container cgroup `usage_usec` delta over the window / window seconds / 1000.

### Catalog quantities

| Catalog entry | Memory | CPU | Notes |
| --- | --- | --- | --- |
| `k3s` component, `excludesNodeReservation: true` | `stock-k3s` node used MiB − `bare-os` node used MiB, same apply | `stock-k3s` node CPU − `bare-os` node CPU, same apply | The bare OS is excluded. Per-component breakdown (k3s server, coredns, traefik, metrics-server, local-path-provisioner, klipper-lb, klipper-helm) is archived in the receipts |
| `argo-cd` component, `excludesNodeReservation: true` | `argo-cd` node used MiB − `stock-k3s` node used MiB, same apply | `argo-cd` node CPU − `stock-k3s` node CPU, same apply | Covers the default install including dex and redis. Per-pod breakdown is archived in the receipts |
| `litellm` image, `idle` | `memoryRssMiB` in the `litellm-idle` window | container cgroup CPU in the `litellm-idle` window | cgroup `memory.current`, PSS and working set archived alongside |
| `litellm` image, `loaded` | `memoryRssMiB` in the `litellm-loaded` window | container cgroup CPU in the `litellm-loaded` window | Requires `loaded.memoryRssMiB >= idle.memoryRssMiB` |

### Aggregation and receipt readiness

- **Catalog value = median of the 3 valid reps**, computed per quantity. Report min, max and spread (max − min).
- A quantity is **receipt-ready** when all 3 reps are valid and its spread is at most **10% of the median**, or at most **16 MiB** (memory) / **20 millicores** (CPU) for small values.
- A quantity that is not receipt-ready is still published as measured, and no entry is proposed for it. If the LiteLLM medians violate `loaded.memoryRssMiB >= idle.memoryRssMiB`, no LiteLLM entry is proposed.
- Proposed receipt ids: `k8s-footprint-wave1-<target>-<YYYYMMDD>` (`<target>` = `k3s`, `argo-cd` or `litellm`). The public results record the measurement pin, campaign, versions, digests, OS and kernel beside each proposed entry.
- Aggregation and receipt readiness are computed offline from the returned collects and raw archive, never by the runner.

## Replicates, apply IDs and validation gate

- **Replicates:** 3 fresh valid applies (`r1`, `r2`, `r3`), one node each, giving 3 collects.
- **Apply ID format:** `k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD`, where `YYYYMMDD` is the UTC date on which that apply starts. Each rep starts suffix-free; `a`, `b` and `c` mark whole-apply replacements of that rep, counted only within this campaign. Adapter `1.17.0` rejects any other id on this key (`TEST_ID_MISMATCH`).
- **Apply order:** `r1-std2`, `r2-std2`, `r3-std2`, one apply at a time, with destroy and verified cleanup before the next apply starts.
- **One-time verification gate on `r1`:** there is no separate validation apply. `r1` runs the full protocol (300 s settle + 600 s window per stage). After `r1`'s collect, a one-time check verifies that the bare-OS stage ran before K3s was installed, that all five stages were collected in order with the configured settle and window, that the collect is complete, and that containerd's recorded LiteLLM image id (`covariates.litellmImageId`) contains the pinned index digest or the pinned amd64 digest. If `r1` passes and is valid, it counts as rep `r1`, and `r2` and `r3` continue unattended. If the gate fails, it is a measurement-code failure, not a runner fault: the apply is not replaced, and the campaign pauses and reports.

## Validity

An apply is valid only when its collect has `validity.valid === true`. The pinned reducer and adapter check:

- all five stages collected, in order;
- sampler coverage at least 95% of each window, and window lengths as configured;
- no pod restarts, and all running pods Ready, in every window;
- cgroup v2;
- no kernel OOM line;
- pinned versions and digests match (`pinsMatch`: K3s version, Argo CD manifest sha256, LiteLLM image digest);
- driver CPU below 70% over the `litellm-loaded` window;
- k6 exit 0.

## Runner faults, replacements and stop rules

- **Runner-side faults are invalid reps**, never scored or aggregated. They include a terraform apply error, a gcloud or SSH failure, a lost VM, `FOOTPRINT_READY_TIMEOUT`, `FOOTPRINT_BARE_OS_INVALID`, `FOOTPRINT_STUB_FAILED`, `FOOTPRINT_START_FAILED`, `FOOTPRINT_STAGE_FAILED`, `FOOTPRINT_RUN_TIMEOUT`, `FOOTPRINT_LOAD_NOT_STARTED`, `FOOTPRINT_REMOTE_OUTPUT_INVALID`, `FOOTPRINT_RAW_MISSING`, `FOOTPRINT_REDUCE_FAILED`, and a collect with `validity.valid` false.
- A runner fault replaces the **whole apply** with a fresh apply (`a`, then `b`, then `c`). Never re-run a stage on the same apply, and never pool stages across applies. At most 3 replacement applies per rep; a fourth fault for the same rep pauses and asks.
- **Deterministic stop rule:** stop immediately and report after two consecutive applies fail with the same deterministic error code and message (quota, API disabled, permission, validator, or `GCP_SSH_FAILED` with the same stderr), whatever earlier applies did. Do not start a third attempt with that error. Stockouts and API 5xx responses are transient.
- **Pause only for:** a measurement-code change, a failed suite, spend over the cap, a cleanup failure, two consecutive identical deterministic errors, a failed one-time verification gate on `r1`, or a prereg violation. Otherwise the runner does the obvious next step and logs it.
- **Runner rules:** no GitHub integration, writes, pull requests or comments; anonymous read-only HTTPS clone of the public repository only; unlimited CPU-credit (bursting) mode; the runner returns the redacted collect JSONs and raw archive without scoring, aggregation or commentary.

## Redaction

Before publishing, replace the GCP project id and project number, service-account and other account emails, billing account id and billing table name, VM IP addresses, SSH keys, numeric instance ids and numeric network ids with `REDACTED`, including inside gzip files. Redact only inside JSON string values so every JSON file stays valid JSON; never replace a numeric value. The original unredacted archive is kept privately as evidence.

## Spend

Estimated compute is about 10–11.5 VM-hours for the 3 reps, about $0.70–$0.80, and about $1.00–$1.30 including replacements (list-price based). Soft cap **$25** of billed cost for this campaign, **pause and ask**, never auto-stop.

## Cleanup

Cleanup is destroy-only with the same Terraform variables used to apply, followed by `scripts/gcp-cleanup-sweep.sh`. Zero cwm-bench instances and zero k3s networks, disks, firewall rules (including the footprint-only stub rule) and addresses must remain before the next apply and after the campaign. The sweep runs again 24 hours after the final cleanup.

## Measurement pin

The measurement pin is `2f9d23611fc4ce40334bb94ccc79f86b432be957` (the merge commit of pull request #112, adapter **1.17.0**), recorded in `PIN.md`. This pull request adds only the `k8s-footprint-wave1.2` preregistration and pin, plus a supersession note on `typical/k8s-footprint-wave1.1/README.md`; it makes no adapter or measurement-code change.

## Code changes

Any change to measurement code, the manifests, the stub, the load script, the adapter or Terraform after the pin requires a **new campaign version** (`k8s-footprint-wave1.3`) with a new pin. Measurements from different pins are never pooled.
