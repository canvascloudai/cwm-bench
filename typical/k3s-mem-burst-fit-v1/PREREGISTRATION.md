# k3s-mem-burst-fit-v1

This directory is **fit / calibration** data for a new workload class: **node-headroom memory exhaustion (OOM / kubelet eviction) on a single-node K3s control plane under queued-job memory bursts** on GCP e2 machines. It is not a holdout. Do not score it as a holdout, and do not pool it with any other campaign, cloud or machine family. The reserved holdout that will test the resulting fit is `../k3s-mem-burst-holdout-v1/` on a disjoint burst ladder.

**Why this campaign exists.** The prior `k3s-burst` campaigns (`k3s-burst-fit-v1` through `k3s-burst-holdout-v3`) calibrated K3s + OS host memory overhead (~1.65–1.72 GiB), probe p50 latency, and liveness-probe restarts caused by main-thread CPU/event-loop starvation—with zero OOM kills and flat pre-restart memory on both `e2-medium` and `e2-standard-2`. That left an open gap: predicting **memory climbing with concurrent in-flight work until a smaller node hits OOM/eviction while a larger node survives at the same burst size**. This campaign isolates that regime on owned hardware so the engine can be calibrated on owned measurements. **Cost is not scored.** VM list price is already modelled.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin**. A branch name is not a pin. **No apply is allowed on this pull request's merge commit until `PIN.md` records the pinned measurement SHA.**

## Frozen workload values

All workload values are frozen in `app-k3s-mem-burst/workload.json` (`"status": "frozen"`) on design grounds before any cloud run. Before freezing, a local Node correctness check verified that the `app-k3s-mem-burst/src/server.js` implementation commits physical RSS linearly with `N`, keeps `/healthz` responsive (< 150 ms max latency against the 1 s liveness timeout) during simultaneous bursts, and releases freed buffers cleanly after jobs drain. No cloud runs were performed before freezing, and no constant was tuned to any external measurement.

## Topology

| Piece | Value |
| --- | --- |
| Module | `terraform/gcp-k3s` (reused unchanged in resources and cleanup addresses; `locals.tf` selects `app-k3s-mem-burst/` automatically for `k3s-mem-burst-*` apply IDs) |
| Region, zone | `us-central1`. One zone per apply for **both** VMs, rotated **c, then a, then f** on stockout and recorded per rep |
| Machine under test, arm `med` | 1 × `e2-medium` (shared-core, 2 vCPU, 4 GiB; ~3.65 GiB `MemTotal`, ~1.65 GiB K3s+OS idle overhead → ~2.0 GiB free node headroom) |
| Machine under test, arm `std2` | 1 × `e2-standard-2` (2 vCPU, 8 GiB; ~7.68 GiB `MemTotal`, ~1.69 GiB K3s+OS idle overhead → ~6.0 GiB free node headroom) |
| K3s | Single server at pinned release `v1.37.3+k3s1` (`var.k3s_version`), default Traefik **enabled**, default flannel, no agents. K3s system pods stay at defaults |
| Workload | `app-k3s-mem-burst/`: 1 Deployment (`cwm-k3s-burst/k3s-burst`), **1 replica**, 1 container (digest-pinned `node:20.20.2-bookworm-slim`, launched with `node --expose-gc`), behind Traefik on port 80 |
| Driver and probe | 1 × `e2-standard-2` in the same zone, k6 **v0.54.0** running `load/k3s-mem-burst.js`. Driver CPU above 70% in a scored window invalidates the rung |
| Network | No load balancer and no database. The driver reaches Traefik on the node's internal address. IAP SSH and driver HTTP are the only ingress |
| Disk | 30 GiB `pd-balanced` boot disks on both VMs |
| Image | One pinned boot image supplied as a runtime variable (never committed) |

The two arms differ **only** in machine type. Pod spec, K3s version, images, workload, ladder and timings are identical.

## Workload design (node-headroom OOM)

Each accepted `POST /jobs` runs one deterministic memory-holding job:

| Parameter | Frozen value | Rationale |
| --- | --- | --- |
| `JOB_MEM_MIB` | `64` | Each job allocates 64 MiB via `Buffer.allocUnsafeSlow` and touches 1 byte per 4 KiB page so Linux commits real physical RAM (not lazy zero pages) |
| `JOB_CPU_ROUNDS` | `0` | Zero main-thread hashing work; decouples memory exhaustion from CPU/event-loop starvation |
| `JOB_WAIT_S` | `15` | Holds the 64 MiB resident buffer via async `setTimeout` for 15 s so all `N` concurrent jobs overlap in memory |
| `JOB_APPLY_MEM_MIB` | `0` | Single clean allocation step per job |
| `JOB_APPLY_CPU_ROUNDS` | `0` | Zero post-wait CPU hashing |
| `JOB_CONCURRENCY` | `64` | Exceeds every fit and reserved holdout `N`, so all `N` jobs execute concurrently (`concurrency_ge_n` regime) |
| `QUEUE_LIMIT` | `256` | Accepts every burst without queue-full 503s |
| `PLAN_NODES` | `256` | Small retained plan graph per job |
| `pod.memoryRequestMiB` | `512` | Schedules cleanly on both `e2-medium` and `e2-standard-2` |
| `pod.memoryLimitMiB` | `6144` | **Node-headroom OOM design:** 6 GiB exceeds `e2-medium`'s 4 GiB total VM RAM so `e2-medium` hits node-level OOM / kubelet eviction rather than a pod cgroup cap, while `e2-standard-2` (8 GiB) stays below both node RAM and pod limit at every rung and keeps `podMemPeakPct` well-defined |
| `pod.cpuRequestMilli` / `cpuLimitMilli` | `250` / `0` | No CPU limit |
| `readiness` / `liveness` | `periodS=10, timeoutS=1, failureThreshold=3` | Unchanged from `k3s-burst`; job starts yield via `setTimeout(..., 0)` so `/healthz` remains responsive |
| `probe.intervalS` / `timeoutS` | `10` / `5` | Status probe every 10 s with 5 s client timeout |

After all in-flight jobs finish and the queue drains, the server schedules post-drain garbage collection (`node --expose-gc`) so freed backing stores return to Linux cleanly before the next rung's baseline gate.

## Ladder and reserved holdout

- **Fit ladder (`k3s-mem-burst-fit-v1`, ascending, prefix-enforced):** `N = 10 -> 25 -> 45`
  - `k3s-mem-burst-fit-10` (~640 MiB added RSS): safe on both `e2-medium` (~64% node mem) and `e2-standard-2` (~31% node mem).
  - `k3s-mem-burst-fit-25` (~1600 MiB added RSS): near node-headroom cliff on `e2-medium` (~90% node mem) and comfortable on `e2-standard-2` (~44% node mem).
  - `k3s-mem-burst-fit-45` (~2880 MiB added RSS): exceeds `e2-medium` node headroom (expected OOM / eviction) while `e2-standard-2` survives cleanly (~60% node mem).
- **Reserved holdout ladder (`k3s-mem-burst-holdout-v1`, disjoint, not run in this campaign):** `N = 20 -> 35 -> 55` (testing interpolation at `20, 35` and extrapolation at `55`).

## Replicates, apply IDs and budget

- **Replicates:** 3 independent applies per arm (`r1`, `r2`, `r3` × `med`, `std2` = 6 applies, 18 rungs total).
- **Apply ID format:** `k3s-mem-burst-fit-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD`
- **Rung timing:** `120 s` probe-only baseline, burst at `t0`, `600 s` scored window, `600 s` recovery window (22 min per rung, ~70–80 min per apply including boot and baseline gates).
- **Expected compute spend:** ~$2–5 total across all 6 applies.
- **Soft budget cap:** **$25** (pause-and-ask before exceeding; never silently continue past cap).
- **Replacements:** Up to 3 whole-apply replacements (`a`, `b`, `c`) for runner or infrastructure faults (K3s-ready timeout, baseline-gate failure twice, driver CPU > 70%, missing raw files). Stop after 2 consecutive identical deterministic errors.

## Measurements (no scoring in fit-v1)

The adapter collects raw artifacts (`k6.json.gz`, `samples.csv`, `pods.jsonl`, `jobs.json`, `metrics-end.txt`, `kernel-oom.log`, `events.json`, `driver-cpu.csv`, `meta.json`) and derives `run-k3s/1` collects without scoring (`scoring: null`):

- **`oomOrRestart` & cause breakdown:** `oom.oomOrRestart` alongside `oom.oomKilledCount`, `oom.evictedCount`, `oom.livenessOrErrorRestartCount`, `oom.nodeLevelOomLines`, and `oom.restartCause` (`none` | `oom_killed` | `evicted` | `node_oom` | `liveness_or_error` | `mixed`) so true OOM / eviction kills are explicitly separated from liveness `Error` kills.
- **Memory:** `node.memory.peakUsedPct`, `node.memory.peakUsedMiB`, `node.memory.hostOverheadIdleMiB`, `node.pod.peakPctOfLimit` (of 6144 MiB), `node.pod.peakMiB`.
- **Probe latency & failures:** `probe.scored.okP50Ms` (primary latency metric for future holdout scoring), `probe.scored.okP95Ms` (informational only, unscored), `probe.scored.failureRatePct`, and failure split into `probe.scored.timeouts` vs `probe.scored.non2xx` and `probe.scored.non2xxByStatus` (e.g., 502s vs timeouts).

## Measurement pin

See `PIN.md`. No paid apply may start until this preregistration PR is merged and `PIN.md` records the pinned measurement commit SHA.
