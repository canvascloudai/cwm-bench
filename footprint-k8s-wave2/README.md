# k8s-footprint-wave2 harness

Measures idle and loaded memory and CPU for six container images on single-node K3s `v1.37.3+k3s1` (`e2-standard-2`, `us-central1`), on the same `terraform/gcp-k3s` `footprint_mode` stack as `footprint-k8s-wave1`.

Adapter 1.18.0, scenario `k8s-footprint-wave2`, apply ids `k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD`. For `wait-ready`, set `CWM_HARNESS=gcp-k3s`, `CWM_FOOTPRINT_MODE=true` and `CWM_SCENARIO=k8s-footprint-wave2`.

## Images

Each tag was the newest stable release (the one `latest` pointed to) on 2026-12-29, resolved anonymously from Docker Hub. Images run by index digest.

| Image | Repository | Tag | Index digest | amd64 digest |
| --- | --- | --- | --- | --- |
| postgres | `docker.io/library/postgres` | `19.0` | `sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8` | `sha256:d455254c50c665d80688ad9e17f061fcb1ce9c317a213ef8a3816022f10efd81` |
| redis | `docker.io/library/redis` | `8.12.2` | `sha256:1a83f8503a70bf0197c8a1dbf96a12ade5954714e9170955cc6e9159431b7a71` | `sha256:2b35f3c18edf60c6c7ba74d3f1515c2bd975b1b7b67222d6f248f63bb123da7a` |
| mongo | `docker.io/library/mongo` | `9.0.9` | `sha256:798193aa1672bb8afd04afd2d1cca5db88e9f2f4a269215e984fbb9ecebcdee5` | `sha256:d1abe5d5fdd87e8f4b69dc66cc7f969d56dc723de91cb17bb5a56ab428f06dd8` |
| prometheus | `docker.io/prom/prometheus` | `v3.17.0` | `sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c` | `sha256:d186bac2228c7c13e8e5f882c19239eaea083061282dc8e9586450fcea049bc9` |
| grafana | `docker.io/grafana/grafana` | `13.4.1` | `sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7` | `sha256:4c61e02df419420fefa6ce4ca229ac90fd3b41eb07ecd80b7607bdd50bdc11c1` |
| ollama | `docker.io/ollama/ollama` | `0.40.26` | `sha256:668c3d617fb5909328accbb74eb435e2fde5573a6b8227636c6d90fa0abf52b5` | `sha256:e9bc8a42cd42adeb2b53c7d8d0da89044b8f70e4a77980a6cf8093d0f61a96d0` |

Ollama model: `qwen2.5:0.5b` (494M parameters, Q4_K_M, 398 MB), manifest `sha256:a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67`, weights `sha256:c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515`. The manifest is committed in `manifests/`; the controller downloads every blob by digest and verifies it before Ollama starts.

## Sequence

`bare-os` → `stock-k3s` → for each image in the order above, one at a time:

1. Pull the image, apply `manifests/<image>.yaml` with `kubectl apply --server-side --force-conflicts`, poll until the Deployment exists and is ready.
2. The driver seeds the dataset (databases) or probes the endpoint over NodePort 30080, so a broken path fails before any window.
3. `<image>-idle`: 300 s settle, 600 s window at 1 Hz.
4. The driver starts the fixed load. `<image>-loaded`: 60 s warm-up, 600 s window. Load runs 30 s past the window.
5. Wait for the load to exit, delete the namespace, wait until the namespace and the pod cgroup are gone, remove the image.
6. Wait up to 120 s for node memory to return within 512 MiB of the `stock-k3s` baseline. The outcome is recorded; a miss does not fail the run, because image values come from the container and not from node deltas.

Every image runs as one replica with no resource requests or limits and TCP or HTTP readiness probes only.

## Load

| Image | Generator | Load |
| --- | --- | --- |
| postgres | `driver/db-load.py` | pgbench-shaped schema at scale 1 (100,000 accounts) and the pgbench default TPC-B-like transaction (3 UPDATE, 1 SELECT, 1 INSERT in one transaction) at 100 transactions/s over 4 connections, SCRAM-SHA-256 auth. |
| redis | `driver/db-load.py` | 100,000 seeded keys with 256-byte values; 1000 operations/s over 4 connections, 60% GET of seeded keys and 40% SET into a second key space capped at 100,000 keys. |
| mongo | `driver/db-load.py` | 10,000 seeded documents with a 256-byte payload and one secondary index; 250 operations/s over 4 connections, 60% find by _id and 40% insert of 2 KiB unique-payload documents into a second collection capped at 50,000 documents, SCRAM-SHA-256 auth. |
| prometheus | k6 `driver/http-load.js` | 20 synthetic targets on the driver exporter, 500 series each (10,000 series), scraped every 15 s, plus 5 PromQL queries/s from k6. |
| grafana | k6 `driver/http-load.js` | 10 requests/s from k6 as an anonymous viewer, rotating over dashboard fetch, dashboard search and the dashboard HTML page. |
| ollama | k6 `driver/http-load.js` | One /api/generate request every 10 s with a fixed prompt, num_predict 16, temperature 0, seed 42, num_ctx 2048, num_thread 1, CPU only. |

## Configuration choices

- Postgres and MongoDB use a fixed benchmark-only login with SCRAM-SHA-256. Grafana has a fixed benchmark-only admin login. The servers are throwaway and reachable only from the driver.
- Redis runs without auth (image default) and with background RDB snapshots off, so a save does not land at random in one window.
- Prometheus keeps the image's self-scrape. The 20 extra jobs scrape `driver/metrics-exporter.py` on the driver (TCP 18080), which serves one gauge per target while idle and 500 series per target under load.
- Grafana load uses anonymous viewer access, so per-request password hashing does not dominate. Telemetry, update checks, news and plugin downloads are off.
- Ollama idle is the server with the model on disk and not loaded, which is its state after the default 5-minute keep-alive. The first request in the warm-up loads it. `num_thread` is fixed at 1 so one vCPU stays free, and one fixed prompt keeps the prompt cache from growing.

## Measurement

The wave 1 sampler, controller helpers and reducer functions are imported unchanged from `footprint-k8s-wave1/`.

- Memory: median over the window of the summed process Rss of the container, as in wave 1.
- Exception, Postgres: summed process Pss. Its 8–12 processes share one `shared_buffers` mapping, and summed Rss counts it once per process (about 3x Pss under load in a local check). Both are recorded for every image, with cgroup `memory.current`, `anon` and working set.
- CPU: container cgroup `usage_usec` delta over the window.
- k3s baseline: `stock-k3s` node values and the `stock-k3s` minus `bare-os` delta.

Validity: all 14 stages, ≥95% coverage, window lengths, the image container sampled, one image at a time, every image removed, no restarts inside a window, pods ready, cgroup v2, no kernel OOM, driver CPU <70% in every loaded window, load delivered (exit 0, ≤1% failures, ≥95% of scheduled operations, all 20 Prometheus targets scraped), and pins match. `loadedMemoryAtLeastIdle` is reported and does not affect validity.

## Runtime and cost

Fixed timing is 186 minutes per rep (2 × 15 + 6 × 26). With pulls, handshakes, teardown, provisioning and cleanup, expect about 3.6–4 hours and about $0.50–$0.60 per rep, or about 11–12 hours and $1.50–$1.80 for three reps.

## Files

- `images.json`: pins and load profiles.
- `node/wave2-controller.py`, `node/wave2-sampler.py`, `node/wave2-reduce.py`, `node/wave1.py`.
- `driver/db-load.py` (standard-library Postgres, Redis and MongoDB clients), `driver/http-load.js`, `driver/metrics-exporter.py`. Driver CPU uses the wave 1 sampler.
- `manifests/`.

Offline smoke test: `python3 node/wave2-controller.py --out /tmp/w2 --driver-ip 10.0.0.3 --settle 0 --window 2 --warmup 0 --fast --auto-handshake`.
