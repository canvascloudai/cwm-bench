# k3s-burst-holdout-v3 measurement pin

The measurement pin is the **merge commit of pull request #97** on `canvascloudai/cwm-bench` main, adapter **1.13.0**.

**Pin SHA: `34faed58c799d580bbd162f69202bbd07d49eb79`.**

What the pin contains for this campaign:

- the k3s-burst harness in the adapter (`scripts/lib/adapter/k3s-burst.mjs`, `scripts/lib/adapter/k3s-catalog.mjs`, `scripts/lib/adapter/scenarios.mjs`) registering `k3s-burst-holdout-15` and `k3s-burst-holdout-35` (ascending warm-up rungs, published unscored) and `k3s-burst-holdout-55` (scored rung), enforcing the ascending ladder 15 -> 35 -> 55, and validating apply ids (`k3s-burst-holdout-v3-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD`, rejecting fit-v1, holdout-v1 and holdout-v2 ids on the v3 keys and v3 ids on the earlier keys with `TEST_ID_MISMATCH`);
- `schema/run-k3s.schema.json`, which admits the `k3s-burst-holdout-v3` campaign, its apply ids and its keys;
- `scripts/lib/adapter/k3s_metrics.py`, `scripts/lib/adapter/k3s_remote.py`, `app-k3s-burst/`, `load/k3s-burst.js` and `terraform/gcp-k3s`, byte-identical to the k3s-burst-fit-v1 / k3s-burst-holdout-v1 measurement pin `9bcda16aedea87c13aa8079b2036adcd242ef8c6` and the k3s-burst-holdout-v2 measurement pin `4a4370d695c828d8dc92db3e86ec0bb3ca5c221e`;
- the scorer `scripts/k3s_burst_score.py`, which scores only rung 3 (N = 55) of k3s-burst-holdout-v3 on node memory peak %, pod memory peak % and probe p50 (`probeP50Ms`), reports probe p95 as informational only, and reports rungs 1 and 2 under `unscoredCells` (run by Grok Bot, never by the runner).

Zero files under `scripts/`, `app-k3s-burst/`, `load/`, `terraform/` or `schema/` changed between `34faed58c799d580bbd162f69202bbd07d49eb79` and `main` when this file was written.

After-fit holdout predictions of the v3 fit for the scored rung N = 55 on both arms (`e2-medium` and `e2-standard-2`), fitted on the 48 valid reps of `k3s-burst-fit-v1/fit-20261217`, `k3s-burst-holdout-v1/holdout-20261218` and `k3s-burst-holdout-v2/holdout-20261219` (method `k3s-burst-fit-v3/liveness-restart-host-overhead-v3`, engine `1.2.94`, engine commit `8f7a9a611d56`), are frozen in `freeze/predictions.json` with their create inputs in `freeze/create-{med,std2}-55.json`. The v3 predictions for the unscored warm-up rungs N = 15 and N = 35 are recorded in the same file under `unscoredPredictions`, with their create inputs in `freeze/create-{med,std2}-{15,35}.json`, for information only.

The runner **must not apply** until this `PIN.md` and the frozen after-fit predictions are merged on `main` and Kevin gives the separate paid go.

Any change to measurement code after this pin requires a new campaign version (`k3s-burst-holdout-v3.1`) with a new pin and fresh frozen predictions. Never pool measurements from different pins.
