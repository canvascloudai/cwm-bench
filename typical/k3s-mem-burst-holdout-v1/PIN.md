# k3s-mem-burst-holdout-v1 measurement pin

Status: **pinned (PR #103 merged)**

- Pinned measurement commit SHA: `2cad7c0f1c5d72362d08c13191f104784f41df8f` (the merge commit of pull request #103 on `canvascloudai/cwm-bench` main)
- Adapter version: `1.15.0`
- Workload file: `app-k3s-mem-burst/workload.json` (`status: frozen`, SHA-256 `2170db0b40f9cce58437972647530c1737daf7d2a6f36310e1a22d035194fa0f`)
- Load script: `load/k3s-mem-burst.js` (SHA-256 `bbd0e25e513be2e957c19041c8e8bf880609866d4c3436b725c6601dc662ccf1`)
- Terraform module: `terraform/gcp-k3s`
- Preregistration: `typical/k3s-mem-burst-holdout-v1/PREREGISTRATION.md` (SHA-256 `1b8663eab25490d89cee2813118ca8ba4aa1723871168fb45498acec6adf6342`)
- Frozen blind predictions: `typical/k3s-mem-burst-holdout-v1/freeze/predictions.json` (SHA-256 `2ffed0d852339ac355e22f4801be535bd52d8b29c50feb7ed3380680954f76d5`), frozen on engine `1.2.94`, engine commit `b90f0580689e` (evaluator fingerprint `sha256:1a5a063fc4858ad33c8c5153b312ca81fb6bdf71f7182ebd44cf5ed2c90035b4`), method `k3s-mem-burst-fit-v1/node-headroom-oom-linear-memory-v1`, with create inputs in `freeze/create-{med,std2}-{20,35,55}.json`
- Disjoint holdout ladder: **N = 20, 35, 55** (scenario keys `k3s-mem-burst-holdout-20`, `k3s-mem-burst-holdout-35`, `k3s-mem-burst-holdout-55`), ascending, 3 reps x 2 arms (`e2-medium`, `e2-standard-2`) = 6 applies, 18 rung collects; all three rungs are scored

The measurement harness (`app-k3s-mem-burst/`, `load/k3s-mem-burst.js`, `terraform/gcp-k3s/`, `scripts/lib/adapter/k3s-burst.mjs`, `scripts/lib/adapter/k3s_metrics.py`, `scripts/lib/adapter/k3s_remote.py` and `scripts/lib/adapter/exec.mjs`) is byte-identical to the k3s-mem-burst-fit-v1 measurement pin `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8`. Adapter `1.15.0` differs from adapter `1.14.0` only in registering the holdout keys and campaign `k3s-mem-burst-holdout-v1` (in `scripts/lib/adapter/k3s-catalog.mjs`, `scripts/lib/adapter/scenarios.mjs` and `schema/run-k3s.schema.json`), the version number, tests and documentation. The VMs fetch the pinned commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA` = `2cad7c0f1c5d72362d08c13191f104784f41df8f`.

The runner **must not apply** until this `PIN.md` is merged on `main` and Kevin gives the separate paid go.

Any change to measurement code after this pin requires a new campaign version (`k3s-mem-burst-holdout-v1.1`) with a new pin and fresh frozen predictions. Never pool measurements from different pins.
