# k3s-burst-holdout-v1

This directory is the **holdout** for `k3s-burst-fit-v1`: a single-node K3s control plane under queued-job bursts on GCP e2 machines. It tests the fit at **burst sizes the fit never saw**. Nothing here is fit data, and nothing here is used to refit. Do not pool it with the fit or with any other campaign, cloud or machine family.

The goal is the same as the fit's: predict **operational failure** (when the box falls over under a burst), not cost. Cost is not scored.

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin**. A branch name is not a pin. **No apply is allowed on this pull request's merge commit, and this campaign does not start until the fit campaign has run, the fit has been committed, the after-fit predictions below are frozen, and this file's PIN.md is merged.**

## What is shared with the fit

These are **identical** to `../k3s-burst-fit-v1/PREREGISTRATION.md` and are not restated, so they cannot drift:

- **Topology** (`terraform/gcp-k3s`, us-central1, one zone for both VMs with c → a → f stockout rotation, arms `e2-medium` and `e2-standard-2`, driver `e2-standard-2`, pinned K3s, Traefik in the path, no load balancer, no database).
- **Workload**: `app-k3s-burst/` and the frozen `workload.json` (job constants, pod spec, probe interval and timeout), byte-identical to the fit's pin.
- **Burst and status probe** (`load/k3s-burst.js`), **rung timing** (120 s baseline, 600 s scored window, 600 s fixed recovery), the **baseline gate** between rungs, and the **metrics**.
- **Scoring**: the section "Scoring (fixed here for both k3s-burst campaigns)", including 3 reps per rung scored against the **mean of the 3 reps**, per-rep scores and spread as secondary, absolute tolerances, the OOM/restart hit rule, and **no composite score in this campaign** (a choice for these two campaigns only, not a general rule).
- **Who scores**: the runner returns raw collects and archives without scoring; Grok Bot runs the committed scorer `scripts/k3s_burst_score.py` and `redaction_scan.sh`.
- **Replacement, stockouts, control connection, cleanup, engine-change rules, rules and privacy.**

If the workload, load script, Terraform, adapter or scorer differs between the fit pin and this campaign's pin in any way other than this campaign's own catalog entries, this campaign must become a new version.

## Ladder

One fresh apply per **rep and arm**: three reps (`r1`, `r2`, `r3`) × two arms = **6 applies**. On each apply the ladder is **N = 30, then 50**, ascending, enforced by the adapter.

| Rung | Burst size N | Label |
| --- | ---: | --- |
| `k3s-burst-holdout-30` | 30 | **interpolation** (between fitted 20 and 40) |
| `k3s-burst-holdout-50` | 50 | **extrapolation** (1.25 × the largest fitted N) |

Interpolation and extrapolation results are reported separately and never combined. N was fixed before any measurement and was not chosen by looking at where e2-medium fails. If neither arm shows stress at N = 50, that is a result and is published.

Apply id: `k3s-burst-holdout-v1-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD` (same rules as the fit). The adapter rejects a fit id on a holdout key and the reverse (`TEST_ID_MISMATCH`).

## Frozen predictions

The **after-fit** predictions for N = 30 and 50 on both arms are frozen in `freeze/` after the fit is committed and **before any holdout apply**, in the pull request that adds `PIN.md`. They record the create inputs, the engine version and revision the predictions were frozen on, the fit's measurement id, and, with a UTC timestamp, the production state of `CWM_ENABLE_GCP_FIT_V1` (ON), `CWM_RAMP_GAP_NOT_ERRORS` and `CWM_ENABLE_OCI_FIT_V1`. Predictions are not edited after the first apply. A later engine change does not rewrite them. Any new K3s-burst output stays behind a server-side flag that defaults off until this holdout passes under this rule.

## Spend

Soft cap **$25** of billed cost for this campaign, **pause and ask**, never auto-stop. Estimated compute is about $1.05 (fewer rungs than the fit; list-price based, not verified against Google's price list).

## Measurement pin

The preregistration pull request's merge commit (adapter **1.10.0**) registered `k3s-burst-holdout-30` and `k3s-burst-holdout-50` and refused their run and collect with `K3S_HARNESS_NOT_PINNED`. Adapter **1.11.0** (the K3s harness pull request) can run and collect them with the same harness as the fit. That is not permission to apply.

The measurement pin is recorded in this directory's `PIN.md` by a follow-up pull request, after the K3s harness is merged, the fit has run and been committed, and the after-fit predictions are frozen. The runner **must not apply** until that `PIN.md` is merged and Kevin gives the separate paid go.

## Code changes

Any change to measurement code, the load script, the adapter, Terraform or the scorer after the pin requires a **new version** (`k3s-burst-holdout-v1.1`, new pin) and fresh frozen predictions. Results from different pins or versions are never pooled.
