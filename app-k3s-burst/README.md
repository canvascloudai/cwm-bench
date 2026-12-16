# app-k3s-burst

Queued-job stand-in API for the `k3s-burst-fit-v1` and `k3s-burst-holdout-v1` campaigns. Node 20, standard library only, one process. It runs as a single-replica Deployment on K3s behind Traefik (`terraform/gcp-k3s`).

The workload is defined only by what each job does. See the routes, the four job phases and the constants in `typical/k3s-burst-fit-v1/PREREGISTRATION.md` ("Workload").

- `workload.json` holds every constant: job constants, pod spec, probe interval and timeout, and the digest-pinned container image. Values are chosen before any measurement. They were frozen in a follow-up pull request after the preregistration merged and before the measurement pin. While its `status` is `pending` or any value is `null`, `deploy/render_manifest.py` and the server refuse to run. The server has no built-in defaults.
- `src/server.js` is mounted from a ConfigMap; the container runs `node /app/src/server.js`.
- `GET /jobs/log` returns every accepted job's queued, started and completed (or failed) wall-clock milliseconds. The harness reads it once, after the rung, from the driver. It is not part of a job's work.
- `npm run check` is a syntax and `workload.json` shape check only. It never runs or measures the workload.

Do not look at local CPU, memory or latency before the campaign. Local runs check correctness only.
