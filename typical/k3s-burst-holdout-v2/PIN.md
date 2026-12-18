# k3s-burst-holdout-v2 measurement pin

The measurement pin is the **merge commit of pull request #94** on `canvascloudai/cwm-bench` main, adapter **1.12.0**.

**Pin SHA: `4a4370d695c828d8dc92db3e86ec0bb3ca5c221e`.**

What the pin contains for this campaign:

- the k3s-burst harness in the adapter (`scripts/lib/adapter/k3s-burst.mjs`, `scripts/lib/adapter/k3s-catalog.mjs`, `scripts/lib/adapter/scenarios.mjs`) registering `k3s-burst-holdout-25` and `k3s-burst-holdout-45` (ascending warm-up rungs, published unscored) and `k3s-burst-holdout-60` (scored rung), enforcing the ascending ladder 25 -> 45 -> 60, and validating apply ids (`k3s-burst-holdout-v2-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD`, rejecting fit-v1 and holdout-v1 ids on the v2 keys and v2 ids on the earlier keys with `TEST_ID_MISMATCH`);
- `schema/run-k3s.schema.json`, which admits the `k3s-burst-holdout-v2` campaign, its apply ids and its keys;
- `scripts/lib/adapter/k3s_metrics.py`, `scripts/lib/adapter/k3s_remote.py`, `app-k3s-burst/`, `load/k3s-burst.js` and `terraform/gcp-k3s`, byte-identical to the k3s-burst-fit-v1 / k3s-burst-holdout-v1 measurement pin `9bcda16aedea87c13aa8079b2036adcd242ef8c6`;
- the scorer `scripts/k3s_burst_score.py`, which scores only rung 3 (N = 60) of k3s-burst-holdout-v2 and reports rungs 1 and 2 under `unscoredCells` (run by Grok Bot, never by the runner).

Zero files under `scripts/`, `app-k3s-burst/`, `load/`, `terraform/` or `schema/` changed between `4a4370d695c828d8dc92db3e86ec0bb3ca5c221e` and `main` when this file was written.

After-fit holdout predictions of the v2 fit for the scored rung N = 60 on both arms (`e2-medium` and `e2-standard-2`), fitted on the 30 valid reps of `k3s-burst-fit-v1/fit-20261217` and `k3s-burst-holdout-v1/holdout-20261218` (method `k3s-burst-fit-v2/liveness-restart-host-overhead-v2`, engine `1.2.94`, engine commit `6fb6e08fe126`), are frozen in `freeze/predictions.json` with their create inputs in `freeze/create-{med,std2}-60.json`. The v2 predictions for the unscored warm-up rungs N = 25 and N = 45 are recorded in the same file under `unscoredPredictions`, with their create inputs in `freeze/create-{med,std2}-{25,45}.json`, for information only.

The runner **must not apply** until this `PIN.md` and the frozen after-fit predictions are merged on `main` and Kevin gives the separate paid go.

Any change to measurement code after this pin requires a new campaign version (`k3s-burst-holdout-v2.1`) with a new pin and fresh frozen predictions. Never pool measurements from different pins.
