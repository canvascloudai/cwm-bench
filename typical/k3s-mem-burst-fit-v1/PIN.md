# k3s-mem-burst-fit-v1 measurement pin

Status: **pinned (PR #100 merged)**

- Pinned measurement commit SHA: `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8`
- Adapter version: `1.14.0`
- Workload file: `app-k3s-mem-burst/workload.json` (`status: frozen`, SHA-256 `2170db0b40f9cce58437972647530c1737daf7d2a6f36310e1a22d035194fa0f`)
- Load script: `load/k3s-mem-burst.js` (SHA-256 `bbd0e25e513be2e957c19041c8e8bf880609866d4c3436b725c6601dc662ccf1`)
- Terraform module: `terraform/gcp-k3s`

Any change to measurement code after this pin is a new campaign version with a new pin.

No paid apply is allowed until this merge commit SHA is recorded here (or passed as `CWM_MEASUREMENT_SHA` / `var.app_source_git_ref` from the merged commit).
