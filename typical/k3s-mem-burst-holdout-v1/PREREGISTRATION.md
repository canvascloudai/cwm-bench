# k3s-mem-burst-holdout-v1

This directory is the **blind holdout** for the `k3s-mem-burst` workload class: **node-headroom memory exhaustion (kernel OOM kill / kubelet eviction) on a single-node K3s control plane under queued-job memory bursts** on GCP e2 machines. It tests the `k3s-mem-burst-fit-v1` calibration on a **disjoint burst ladder** (**N = 20, 35 and 55**) that has never been measured on this workload.

The goal is predicting **operational failure** (whether and when a smaller node exhausts memory and hits a kernel OOM kill while a larger node survives the same burst) and the accompanying pod and node memory climb—not cost. **Cost is not scored.**

Authority for the runner is this file, run from the pinned merged commit given in **Measurement pin**. A branch name is not a pin. **No paid apply is allowed on this pull request's merge commit until `PIN.md` records the pinned measurement SHA and a separate paid go is given.**

## Provenance and fit data

- **Fit data:** the 18 valid collects (3 reps × 2 arms × N = 10, 25, 45) of `../k3s-mem-burst-fit-v1/results/fit-20261222/` (measurement pin `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8`, adapter `1.14.0`).
- **Frozen fit method:** `k3s-mem-burst-fit-v1/node-headroom-oom-linear-memory-v1`, frozen in `freeze/predictions.json` on **engine 1.2.94, engine commit `b90f0580689e`** (evaluator fingerprint `sha256:1a5a063fc4858ad33c8c5153b312ca81fb6bdf71f7182ebd44cf5ed2c90035b4`).
- **Test data:** only the 18 valid collects of this holdout campaign at **N = 20, 35 and 55** on `e2-medium` and `e2-standard-2`. N = 20 and N = 35 are interpolations between the fit points (10, 25, 45); N = 55 is an extrapolation above N = 45 (still below the workload's job concurrency of 64). Nothing measured in this campaign is used to refit.
- **Release gate:** `CWM_ENABLE_K3S_MEM_BURST_FIT_V1` is **OFF** and stays OFF until this holdout passes under the rule below. This workload is not added to the accuracy page before then.

### What fit-v1 showed (disclosed before any holdout run)

1. **Short host-side memory spikes inflate raw collected `node.memory.peakUsedPct` on some rungs.** As documented in `../k3s-mem-burst-fit-v1/results/fit-20261222/RESULTS.md` (caveat 1), 1 s guest samples showed node used memory jumping by ~0.6–4.1 GiB for a few seconds while the workload pod sat idle at ~10–12 MiB (e.g. all 3 reps of `e2-standard-2` N = 10 peaked at 74.4%–76.6% raw vs 31.2%–31.8% burst plateau; `r2-std2` N = 25 peaked at 90.4% raw vs 43.7% burst plateau). The engine models the **burst-plateau** node memory peak. Therefore, **declared before any holdout run**, node memory peak % is scored on the **burst-plateau peak** computed deterministically from each rung's `samples.csv`, while raw collected `node.memory.peakUsedPct` is kept unchanged and published alongside it.
2. **Kernel OOM probe failure rates span a wide range under memory thrashing.** On `e2-medium` N = 45, all 3 reps hit a kernel global OOM kill of the workload process, with kill latency from 181 s to 1109 s after t0 and scored probe failure rates of 30.0%, 56.67% and 98.33%. On all 15 non-OOM collects, probe failure rate was exactly 0%. During severe thrashing, a rep can have only 1–2 successful probes in the 600 s scored window (e.g. `r3-medb` N = 45 had 59/60 timeouts and a single 15.75 ms success). Therefore, **declared before any holdout run**, probe failure rate on OOM-predicted cells is scored on **elevated failure separation (`>= 10%`)** rather than a tight point tolerance around 56.67%, and `probeP50Ms` is scored on the 4 non-OOM cells and published as informational/unscored on the 2 OOM cells.
3. **Probe p95** is published as measured, informational and unscored on all 6 cells, matching the fit limitations and prior `k3s-burst` holdouts.

## What is shared with k3s-mem-burst-fit-v1 (unchanged harness)

Everything in the measurement harness is **byte-identical** to `../k3s-mem-burst-fit-v1/PREREGISTRATION.md` at measurement pin `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8`:

- **Topology:** `terraform/gcp-k3s` (`us-central1`, one zone per apply for both VMs with `c -> a -> f` stockout rotation, arms `med` = `e2-medium` and `std2` = `e2-standard-2`, driver `e2-standard-2`, single-node K3s `v1.37.3+k3s1`, Traefik enabled, no load balancer, no database). `locals.tf` already selects `app-k3s-mem-burst/` for `k3s-mem-burst-*` apply IDs.
- **Workload:** `app-k3s-mem-burst/` and frozen `app-k3s-mem-burst/workload.json` (SHA-256 `2170db0b40f9cce58437972647530c1737daf7d2a6f36310e1a22d035194fa0f`; 6144 MiB pod memory limit, 64 MiB per job held for 15 s, job concurrency 64, `node --expose-gc`).
- **Load script:** `load/k3s-mem-burst.js` (SHA-256 `bbd0e25e513be2e957c19041c8e8bf880609866d4c3436b725c6601dc662ccf1`, already accepts `^k3s-mem-burst-(fit|holdout)-<N>$`).
- **Collector & sampler:** `scripts/lib/adapter/k3s-burst.mjs`, `scripts/lib/adapter/k3s_metrics.py`, `scripts/lib/adapter/k3s_remote.py`.
- **Rung timing & gates:** 120 s probe-only baseline, burst at t0, 600 s scored window, 600 s fixed recovery window, K3s-ready gate before rung 1, and baseline gate between rungs (Deployment restart + 0 probe failures + node memory back to baseline).
- **Runner rules:** no GitHub integration/writes/PRs; anonymous read-only HTTPS downloads only; unlimited CPU-credit mode; runner returns redacted collect JSONs and raw archive without scoring or commentary; stop immediately and report after two consecutive attempts fail with the same deterministic error; runner-side faults are invalid reps, never scored results.

## Ladder and apply IDs

One fresh apply per **rep and arm**: 3 reps (`r1`, `r2`, `r3`) × 2 arms = **6 applies**, **18 rung collects**. On each apply the ladder is **N = 20 -> 35 -> 55**, ascending, enforced by adapter **1.15.0**.

| Rung | Burst size N | Scenario key | Role |
| --- | ---: | --- | --- |
| 1 | 20 | `k3s-mem-burst-holdout-20` | **scored** (interpolation; predicted NO OOM on both arms) |
| 2 | 35 | `k3s-mem-burst-holdout-35` | **scored** (interpolation; predicted OOM on `med`, NO OOM on `std2`) |
| 3 | 55 | `k3s-mem-burst-holdout-55` | **scored** (extrapolation; predicted OOM on `med`, NO OOM on `std2`) |

- **Apply ID format:** `k3s-mem-burst-holdout-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD`. Adapter `1.15.0` rejects `fit-v1` IDs on `holdout-v1` keys and `holdout-v1` IDs on `fit-v1` keys (`TEST_ID_MISMATCH`).
- **OOM follow-on rung handling (`med` N = 35 -> N = 55):** On `e2-medium`, rung 2 (N = 35) is predicted to trigger a kernel OOM kill. Rung 3 (N = 55) runs on the same apply only after rung 2's 600 s recovery window finishes and the standard between-rung baseline gate passes (Deployment restarted, Ready, 0 probe failures, node memory back within baseline). If a node remains wedged after N = 35 and cannot pass the baseline gate for N = 55, that rung/apply is recorded as a recovery-state harness fault (invalid rep, replaced up to the replacement cap), never scored as a pass or fail; two consecutive applies failing with the same deterministic baseline-gate error trigger an immediate stop-and-report.

## Frozen blind predictions

All 6 cells are frozen in `freeze/predictions.json` (with create inputs in `freeze/create-{med,std2}-{20,35,55}.json`) before any holdout apply and are never edited after the first apply.

| Arm | Machine type | N | Role | Predicted OOM | Probe fail % | Probe p50 ms | Pod mem peak MiB (%) | Node mem peak MiB (%) |
| --- | --- | ---: | --- | --- | ---: | ---: | ---: | ---: |
| `med` | `e2-medium` | 20 | interpolation | No (0) | 0.000% | 3.6425 | 1293.48 (21.05%) | 2911.96 (79.73%) |
| `med` | `e2-medium` | 35 | interpolation | **Yes (1)** | 56.667% | 3.6425* | 2383.20 (38.79%) | 3632.70 (99.46%) |
| `med` | `e2-medium` | 55 | extrapolation | **Yes (1)** | 56.667% | 3.6425* | 2383.20 (38.79%) | 3632.70 (99.46%) |
| `std2` | `e2-standard-2` | 20 | interpolation | No (0) | 0.000% | 3.4120 | 1294.48 (21.07%) | 3029.94 (39.46%) |
| `std2` | `e2-standard-2` | 35 | interpolation | No (0) | 0.000% | 3.4120 | 2257.84 (36.75%) | 3986.82 (51.92%) |
| `std2` | `e2-standard-2` | 55 | extrapolation | No (0) | 0.000% | 3.4120 | 3542.32 (57.65%) | 5262.66 (68.54%) |

\* Informational / unscored on OOM-predicted cells (see Scoring and pass rule).

## Scoring and pass rule

Scoring is performed offline from the redacted collects and raw `samples.csv` (never by the runner). For each of the 6 cells (2 arms × 3 rungs), the 3-rep mean across the 3 valid reps is compared against `freeze/predictions.json`:

1. **Binary OOM / no-OOM classification (6 cells — exact hit required on all 6):**
   - A rep has a node-headroom OOM event if `oom.oomKilledCount >= 1` or `oom.evictedCount >= 1`.
   - A cell's measured OOM classification is **Yes** if the 3-rep mean of that indicator is `>= 0.5` (at least 2 of 3 reps), else **No**.
   - On OOM-predicted cells (`med` N = 35, `med` N = 55), the failure must be node-headroom OOM/eviction (not pure liveness-probe starvation).
2. **Pod memory peak % of 6144 MiB limit (6 relative metric-cells):**
   - Metric: 3-rep mean of `pod.memory.peakPctOfLimit`.
   - Relative error vs frozen `podMemPeakPct`: **pass** `<= 15%`, **marginal** `> 15% and <= 25%`, **fail** `> 25%`.
3. **Node memory peak % — burst-plateau (6 relative metric-cells):**
   - Metric: 3-rep mean of `nodeMemPeakPctBurstPlateau`, computed deterministically from each rung's raw `samples.csv` using the exact `fit-v1` caveat-1 rule: highest node used memory in the scored window (`t >= t0` and `t < t0 + 600`) among samples where the workload pod holds burst memory (`pod_mem_mib > 100`, or pod memory unreadable while the node is thrashing), excluding isolated samples `> 300 MiB` above the median of those samples, divided by `memTotalMiB * 100`.
   - Raw collected `node.memory.peakUsedPct` is preserved unchanged and published beside the burst-plateau value.
   - Relative error vs frozen `nodeMemPeakPct`: **pass** `<= 15%`, **marginal** `> 15% and <= 25%`, **fail** `> 25%`.
4. **Probe p50 latency (4 scored relative metric-cells on non-OOM cells; informational on OOM cells):**
   - On the 4 non-OOM cells (`med` N = 20; `std2` N = 20, 35, 55): 3-rep mean of `probe.scored.okP50Ms` vs frozen `probeP50Ms`; **pass** `<= 15%`, **marginal** `> 15% and <= 25%`, **fail** `> 25%`.
   - On the 2 OOM cells (`med` N = 35, `med` N = 55): published as measured, informational and unscored.
5. **Probe failure rate separation (6 cells):**
   - On the 4 non-OOM cells: **pass** if 3-rep mean of `probe.scored.failPct` is within **5 pp** of 0% (`<= 5.0%`).
   - On the 2 OOM cells: **pass** if 3-rep mean of `probe.scored.failPct` is **elevated (`>= 10.0%`)**, demonstrating clear operational degradation relative to the 0% non-OOM regime (the point prediction `56.667%` and measured 3-rep mean are both reported transparently).
6. **Probe p95 latency:** published as measured, informational and unscored on all 6 cells.

**Overall holdout pass rule:** This holdout **PASSES** if and only if:
- all 6 cells have 3 valid reps (18/18 valid collects; an incomplete campaign cannot pass);
- **6 of 6** OOM/no-OOM binary classifications are exact hits;
- **all 16 scored relative metric-cells** (6 pod memory + 6 burst-plateau node memory + 4 non-OOM probe p50) are **pass or marginal with 0 fails**; and
- **all 6 probe failure rate checks** pass.

Results are published regardless of outcome.

## Spend

Soft cap **$25** of billed cost for this campaign, **pause and ask**, never auto-stop. Estimated compute is about $1.30–$2.00 (6 applies of 3 rungs each, list-price based).

## Measurement pin

This pull request registers `k3s-mem-burst-holdout-{20,35,55}` (adapter **1.15.0**) and freezes the blind holdout predictions in `freeze/`, while keeping `app-k3s-mem-burst/`, `load/k3s-mem-burst.js`, `terraform/gcp-k3s/`, `k3s_metrics.py` and `k3s_remote.py` byte-identical to `dbe4ad41a84a6c338f554cd0d5de9144d5fda2e8`. It is not permission to apply.

The measurement pin for this holdout is the **merge commit of this pull request**, recorded in `PIN.md` after merge. No paid apply is allowed until `PIN.md` is merged on `main` and a separate paid go is given.

## Code changes

Any change to measurement code, the load script, the adapter, Terraform or the scorer after the pin requires a **new version** (`k3s-mem-burst-holdout-v1.1`, new pin) and fresh frozen predictions. Results from different pins or versions are never pooled.
