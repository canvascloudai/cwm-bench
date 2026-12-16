# k3s-burst-fit-v1 measurement pin

The measurement pin is the **merge commit of the K3s harness pull request** on `canvascloudai/cwm-bench` main, adapter **1.11.0**.

**Pin SHA: `809f931f1fb3f206bfc561b98996ca697450467c`.** A one-line follow-up pull request writes the merge commit here after the harness pull request merges. The runner **must not apply** until this file names that commit, the before-predictions are frozen in `freeze/`, and Kevin gives the separate paid go.

What the pin contains for this campaign:

- the k3s-burst harness in the adapter (`scripts/lib/adapter/k3s-burst.mjs`): `wait-ready` with `CWM_HARNESS=gcp-k3s`, the K3s-ready gate, the baseline gate between rungs, one rung of 120 s baseline + 600 s scored + 600 s recovery, and retrieval of the raw k6 output, the 1 s guest samples, pod state, kernel OOM lines, Kubernetes events, `GET /metrics` and the per-job log;
- `scripts/lib/adapter/k3s_metrics.py`, which reduces one rung's raw files to the `run-k3s/1` collect, and `scripts/lib/adapter/k3s_remote.py`, the read-only helper the adapter runs on the VMs;
- `schema/run-k3s.schema.json` and its EXAMPLE fixture;
- `GET /jobs/log` in `app-k3s-burst/src/server.js` (per-job queued, started and completed timestamps; the job's work is unchanged);
- the additive `k3s-node` and `driver` roles in the GCP VM CPU selector, and the read-only e2 scheduler-wait check in `scripts/gcp-preflight.mjs --k3s-burst`;
- the scorer `scripts/k3s_burst_score.py` (run by Grok Bot, never by the runner).

The workload constants (`app-k3s-burst/workload.json`), the load script, `terraform/gcp-k3s` and the guest sampler are unchanged from the pre-pin merges. Existing AWS, GCP and OCI keys, collectors, timings and scoring are unchanged.

Any change to measurement code after this pin is a new campaign version with a new pin. Never pool measurements from different pins.

`k3s-burst-holdout-v1` gets its own `PIN.md` later, after the fit has run and the after-fit predictions are frozen.
