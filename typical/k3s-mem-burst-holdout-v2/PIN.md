# k3s-mem-burst-holdout-v2 measurement pin

Status: **pinned (PR #105 merged)**

- Pinned measurement commit SHA: `f473debd9523d1680decfdd6f8678c6005d841d0` (the merge commit of pull request #105 on `canvascloudai/cwm-bench` main)
- Adapter version: `1.16.0`
- Workload file: `app-k3s-mem-burst/workload.json` (`status: frozen`, SHA-256 `2170db0b40f9cce58437972647530c1737daf7d2a6f36310e1a22d035194fa0f`)
- Load script: `load/k3s-mem-burst.js` (SHA-256 `bbd0e25e513be2e957c19041c8e8bf880609866d4c3436b725c6601dc662ccf1`)
- Terraform module: `terraform/gcp-k3s`
- Preregistration: `typical/k3s-mem-burst-holdout-v2/PREREGISTRATION.md` (SHA-256 `4a04990107a67af8fe6f090f7f49f11a3562caa0d87d8855e5f33f0eac50e05e`)
- Frozen blind predictions: `typical/k3s-mem-burst-holdout-v2/freeze/predictions.json` (SHA-256 `2d95a00be7d7d914e3c0a40d45a727d17e18a2a5c5d1de2779e30f43094ff5b3`), frozen on engine `1.2.97`, engine commit `07d16a19303e` (evaluator fingerprint `sha256:03c4bdc5835c3e1e33c6c24ab55b5ab687a41376241b2afa0a7f13deadb12b3f`), method `k3s-mem-burst-fit-v1/node-headroom-oom-pod-ceiling-v2`, with create inputs in `freeze/create-{med,std2}-{15,30,55}.json`
- Disjoint holdout ladder: **N = 15, 30, 55** (scenario keys `k3s-mem-burst-holdout-v2-15`, `k3s-mem-burst-holdout-v2-30`, `k3s-mem-burst-holdout-v2-55`), ascending, 3 reps x 2 arms (`e2-medium`, `e2-standard-2`) = 6 applies, 18 rung collects; all three rungs are scored

The workload, load script, Terraform module, and collectors (`app-k3s-mem-burst/`, `load/k3s-mem-burst.js`, `terraform/gcp-k3s/`, `scripts/lib/adapter/k3s_metrics.py`, `scripts/lib/adapter/k3s_remote.py` and `scripts/lib/adapter/exec.mjs`) are byte-identical to the k3s-mem-burst-fit-v1 measurement pin `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8`. Adapter `1.16.0` makes the between-rung baseline-gate memory check one-sided (`nodeUsedMiB <= postBootUsedMiB + 128 MiB`), preserves gate attempt details on failure, and registers the `k3s-mem-burst-holdout-v2-{15,30,55}` keys and campaign `k3s-mem-burst-holdout-v2`. The VMs fetch the pinned commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA` = `f473debd9523d1680decfdd6f8678c6005d841d0`.

The runner **must not apply** until this `PIN.md` and preregistration are merged on `main` and Kevin gives the separate paid go.

Any change to measurement code after this pin requires a new campaign version (`k3s-mem-burst-holdout-v2.1`) with a new pin and fresh frozen predictions. Never pool measurements from different pins.
