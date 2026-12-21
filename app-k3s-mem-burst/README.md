# app-k3s-mem-burst

Stand-in API for `k3s-mem-burst-fit-v1` and `k3s-mem-burst-holdout-v1`.

This workload isolates **node-headroom memory exhaustion (OOM / kubelet eviction)** from CPU/event-loop liveness starvation:

- Each accepted `POST /jobs` allocates `JOB_MEM_MIB` (64 MiB) via `Buffer.allocUnsafeSlow`, touches one byte per 4 KiB page so Linux commits real physical RAM, and holds it for `JOB_WAIT_S` (15 s) with zero CPU hashing rounds (`JOB_CPU_ROUNDS = 0`).
- Job starts yield to the event loop (`setTimeout(..., 0)`) between jobs so `/healthz` and `/status` stay responsive during simultaneous bursts.
- `pod.memoryLimitMiB` is set to `6144` (6 GiB), above `e2-medium`'s 4 GiB total RAM, so `e2-medium` hits node-headroom OOM/eviction while `e2-standard-2` (8 GiB) survives at the same burst size `N`.
- Launched with `node --expose-gc` so freed job buffers return cleanly to Linux after a burst drains.

See `typical/k3s-mem-burst-fit-v1/PREREGISTRATION.md` for the frozen constants, ladder, and measurement protocol.
