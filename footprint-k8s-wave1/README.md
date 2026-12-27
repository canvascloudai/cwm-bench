# k8s-footprint-wave1 measurement harness

Measurement code for the `k8s-footprint-wave1` runtime footprint campaign on the
`terraform/gcp-k3s` stack applied with `footprint_mode = true`. The adapter key is
`k8s-footprint-wave1` (adapter 1.17.0). The preregistration is added separately.

## Topology

One fresh `e2-standard-2` node (Rocky Linux 9.8, cgroup v2) and one
`e2-standard-2` driver VM in one us-central1 zone. With `footprint_mode = true`
the node boots without K3s, without the burst app and without the burst sampler,
and one extra firewall rule lets the node reach the stub upstream on the driver
(TCP 18080). With the default `footprint_mode = false` the stack is unchanged.

Apply ids: `k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD`.

## Stages

One run per apply drives five stages in order:

| Stage | What is on the node |
| --- | --- |
| `bare-os` | fresh OS, before K3s is installed |
| `stock-k3s` | K3s `v1.37.3+k3s1`, default install, no workload |
| `argo-cd` | Argo CD `v3.6.7` default `install.yaml` in namespace `argocd` |
| `litellm-idle` | LiteLLM `v1.115.1` pinned by digest, routed to the driver stub, no requests |
| `litellm-loaded` | k6 from the driver at 10 requests/s against LiteLLM `/v1/chat/completions` |

Each stage waits until ready, settles 300 s and is sampled for 600 s at 1 Hz.
The loaded stage has a 60 s warm-up before its window.

## Files

| File | Purpose |
| --- | --- |
| `node/footprint-sampler.py` | 1 Hz sampler: node memory and CPU, `k3s.service` cgroup, every pod and container cgroup (`memory.current`, `memory.peak`, `memory.stat` anon/file/inactive_file, `cpu.stat` usage_usec), summed process Rss/Pss (`smaps_rollup`), pod list with images, readiness and restarts, `kubectl top` |
| `node/footprint-controller.py` | stage controller on the node; `--settle`, `--window`, `--warmup`; `--fast` for local smoke tests only |
| `node/footprint-reduce.py` | stage summaries, component deltas and validity from the raw files |
| `driver/stub-upstream.py` | fixed-response OpenAI-compatible stub, 50 ms delay, fixed 512-token reply |
| `driver/litellm-loaded.js` | k6 constant-arrival-rate load |
| `driver/driver-cpu-sampler.py` | 1 Hz driver CPU sampler |
| `manifests/argocd-v3.6.7-install.yaml` | upstream Argo CD `v3.6.7` `manifests/install.yaml`, sha256 `d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04` |
| `manifests/litellm.yaml.tftpl` | LiteLLM namespace, config, Deployment, Service and Ingress; `DRIVER_IP` is replaced by the controller |

LiteLLM image: `docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110`
(amd64 manifest `sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9`).

## Definitions

- Node used MiB: median over the window of `(MemTotal - MemAvailable) / 1024`.
- Node CPU millicores: busy jiffies / total jiffies over the window x CPU count x 1000, busy = total - idle - iowait.
- Image `memoryRssMiB`: median over the window of the summed process Rss of the container's processes / 1024. PSS, working set (`memory.current - inactive_file`) and `memory.current` are recorded beside it.
- Image CPU millicores: container cgroup `usage_usec` delta over the window / window seconds / 1000.
- `k3s` component: `stock-k3s` minus `bare-os`, same apply (node used MiB and node CPU millicores), so the bare OS is excluded.
- `argo-cd` component: `argo-cd` minus `stock-k3s`, same apply.
- LiteLLM idle and loaded: the `litellm-idle` and `litellm-loaded` windows.

## Validity recorded per apply

All five stages collected; sampler coverage at least 95% of each window; window
lengths as configured; no pod restarts and all running pods Ready in every
window; cgroup v2; no kernel OOM line; pinned versions and digests match; driver
CPU below 70% in the loaded window; k6 exit 0.

## Local checks (no cloud)

```bash
python3 -m unittest tests/test_k8s_footprint_wave1.py
node --test tests/adapter/k8s-footprint-wave1.test.mjs
python3 footprint-k8s-wave1/node/footprint-sampler.py --once
```
