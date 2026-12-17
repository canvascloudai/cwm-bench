# k3s-burst-holdout-v1 measurement pin

The measurement pin is the **merge commit of pull request #89** on `canvascloudai/cwm-bench` main, adapter **1.11.1**.

**Pin SHA: `9bcda16aedea87c13aa8079b2036adcd242ef8c6`.**

This is the **same measurement pin** as `../k3s-burst-fit-v1/PIN.md`. Zero files under `scripts/`, `app-k3s-burst/`, `load/`, `terraform/` or `schema/` changed between `9bcda16aedea87c13aa8079b2036adcd242ef8c6` and `main`.

What the pin contains for this campaign:

- the k3s-burst harness in the adapter (`scripts/lib/adapter/k3s-burst.mjs`, `scripts/lib/adapter/k3s-catalog.mjs`, `scripts/lib/adapter/scenarios.mjs`) supporting `k3s-burst-holdout-30` (interpolation) and `k3s-burst-holdout-50` (extrapolation), ascending ladder enforcement, and apply-id validation (`k3s-burst-holdout-v1-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD`, rejecting fit ids with `TEST_ID_MISMATCH`);
- `scripts/lib/adapter/k3s_metrics.py` and `scripts/lib/adapter/k3s_remote.py`;
- `app-k3s-burst/workload.json`, `app-k3s-burst/src/server.js`, `load/k3s-burst.js`, `terraform/gcp-k3s`, and `schema/run-k3s.schema.json`, byte-identical to the fit pin;
- the scorer `scripts/k3s_burst_score.py` (run by Grok Bot, never by the runner).

After-fit holdout predictions for N = 30 and N = 50 on both arms (`e2-medium` and `e2-standard-2`), fitted on `k3s-burst-fit-v1/fit-20261217` (engine `1.2.94`, engine commit `dde69db3bbdc`), are frozen in `freeze/predictions.json` with their create inputs in `freeze/create-{med,std2}-{30,50}.json`. `freeze/before-predictions.json` is preserved untouched as the pre-fit baseline record.

The runner **must not apply** until this `PIN.md` and the frozen after-fit predictions are merged on `main` and Kevin gives the separate paid go.

Any change to measurement code after this pin requires a new campaign version (`k3s-burst-holdout-v1.1`) with a new pin and fresh frozen predictions. Never pool measurements from different pins.
