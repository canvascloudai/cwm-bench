# oci-holdout-v2 results (r1 2026-11-27, r2 2026-11-28): oci-fit-v1 not verified

These are the official scores for the oci-holdout-v2 campaign preregistered in `../../PREREGISTRATION.md`. Two valid applies in `us-ashburn-1` AD-1 each ran the full 10 → 100 → 500 → 1000 RPS ladder (300 s warmup + 900 s steady per rung) against predictions frozen from engine **1.2.89** (`oci-fit-v1`). Every scored rung finished with **zero total request loss and zero hard errors** in its steady window.

- Measurement pin: `9141f808bf545481f0a3621739cc4b93c6908074` (adapter **1.9.7**). `PREREGISTRATION.md`, `freeze/`, load scripts, Terraform and the scoring rule were not edited after the first valid apply.
- Frozen predictions: `../../freeze/predictions.json`, transcribed from the engine 1.2.89 fixture (revision `2f51870c2bdb`, fixture SHA-256 `6a735c8d9669e0fa1967fa4df3a3e4526ae7f55925c3fe31466d9fdcb697df03`). They were not refit against this campaign.
- Valid applies: `oci-holdout-v2-r1-ad1c-20261127` and `oci-holdout-v2-r2-ad1a-20261128`. An earlier r2 attempt (`oci-holdout-v2-r2-ad1-20261127`) is **invalid** (`MONITORING_COVERAGE`: 13 of the required 14 app-CPU points on one node) and is not scored or pooled.
- Redacted archives are recorded by SHA-256 in `ARCHIVE-PARTS.sha256`. The parts themselves are not committed, following the oci-holdout-v1 results convention. The r2 archive (nine parts, 213,923,063 bytes) was reassembled and verified at `bc284ddaa17ae5fcea781d0f798b4f81fa644c33766ce8f68d3319ff44a69a04`. The r1 archive checksums are recorded from the r1 delivery; those part bytes were not re-hashed for this PR.
- The eight collect JSONs in this directory are the scored documents. Cost is `null` on every rung, so every composite is reported **without cost**, with the other five weights renormalized by 1/0.9.

## Verdict

**oci-fit-v1 not verified: 7 of 8 rungs pass; r2 500 RPS fails on app CPU (2.93 vs 4.27, 1.34 pp vs 1 pp tolerance).**

The preregistered rule is that a rung passes when its v2 composite is ≥ 95, and `oci-fit-v1` is verified only if **every rung of both reps** passes. A partial pass is reported per rung and is not a verification.

- r1 passes all four rungs (composite 100 on each).
- r2 passes 10, 100 and 1000 RPS (composites 100, 100 and 97.05) and **fails 500 RPS** (composite **89.84**). At 500 RPS the measured app CPU was 2.932% against a predicted 4.272%, a 1.340 pp gap, 0.340 pp outside the 1 pp tolerance. That component scores 54.30 under the v1 fallback and pulls the composite below 95. Latency, throughput and loss on that rung stay inside their bands.
- r2 1000 RPS P95 is 0.511 ms off, just outside the 0.5 ms band, so P95 falls back to `rel` (89.40). The composite is still 97.05 and the rung passes.
- No rung is `saturated`. Secondary P95 bands all `pass` (3.5–10.6% off).
- The `CWM_ENABLE_OCI_FIT_V1` flag stays **default off**. Live OCI predictions remain the generic model. This campaign is not a reason to raise that flag, and it is not a reason to retune the frozen predictions.

## Measured values (steady window)

| rep | RPS | P50 ms | P95 ms | P99 ms | throughput RPS | total loss % | hard errors % | app CPU % (node 0 / node 1 / mean) | DB CPU % | DB conns avg / max | cost $/hr |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---|---|
| r1 | 10 | 2.812 | 5.557 | 6.451 | 10.000 | 0.00 | 0.00 | 0.721 / 0.293 / 0.507 | 25.94 | 5.0 / 5 | null |
| r1 | 100 | 2.313 | 5.023 | 7.226 | 99.993 | 0.00 | 0.00 | 0.668 / 0.861 / 0.765 | 32.92 | 8.8 / 9 | null |
| r1 | 500 | 2.040 | 4.522 | 6.629 | 499.889 | 0.00 | 0.00 | 3.467 / 5.299 / 4.383 | 34.46 | 18.7 / 19 | null |
| r1 | 1000 | 1.990 | 4.499 | 7.491 | 999.594 | 0.00 | 0.00 | 4.870 / 4.807 / 4.838 | 37.89 | 23.8 / 27 | null |
| r2 | 10 | 3.238 | 6.024 | 7.507 | 10.000 | 0.00 | 0.00 | 1.559 / 0.237 / 0.898 | 29.18 | 5.0 / 5 | null |
| r2 | 100 | 2.373 | 4.933 | 6.054 | 99.992 | 0.00 | 0.00 | 0.790 / 1.479 / 1.135 | 26.88 | 7.0 / 7 | null |
| r2 | 500 | 2.395 | 4.760 | 7.259 | 499.872 | 0.00 | 0.00 | 2.598 / 3.266 / 2.932 | 34.51 | 14.9 / 15 | null |
| r2 | 1000 | 2.395 | 4.816 | 8.316 | 999.552 | 0.00 | 0.00 | 4.438 / 4.667 / 4.552 | 39.94 | 31.0 / 35 | null |

Frozen predictions (P50 / P95 / P99 ms, app CPU %, throughput, loss %, DB CPU %, DB conns):

| RPS | P50 | P95 | P99 | app CPU | throughput | loss | DB CPU | DB conns |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 3.177 | 5.816 | 9.381 | 0.538 | 10 | 0 | 27.805 | 5.000 |
| 100 | 2.440 | 4.591 | 5.775 | 1.415 | 100 | 0 | 28.815 | 8.335 |
| 500 | 2.275 | 4.306 | 6.388 | 4.272 | 500 | 0 | 33.390 | 15.580 |
| 1000 | 2.240 | 4.306 | 7.443 | 4.789 | 1000 | 0 | 38.860 | 27.015 |

These were measured as follows:

- **Latency:** nearest-rank over raw k6 `http_req_duration` points tagged `phase=steady` in the 900 s steady window (the method recorded on each collect).
- **Throughput:** steady completions divided by 900 s.
- **Loss:** non-2xx responses plus dropped iterations, as a share of requests plus dropped iterations.
- **CPU and DB connections:** OCI Monitoring 1-minute series in each collect JSON, steady window, using the pinned 14-point rule (`t ≥ start` and `t + 60 s ≤ end`). Every scored rung has exactly 14 counted points on each app-CPU metric.

The steady windows contain 9,000, 89,994 / 89,993, 449,900 / 449,885 and 899,635 / 899,597 requests (r1 / r2 where they differ). The only HTTP statuses are 200 and 201. There are no dropped iterations.

`recompute.py` reproduces every published composite and measured value in `scores.json` / `measured.json` from the eight collect JSONs.

The r1-versus-r2 app-CPU gap at 500 RPS is 1.45 pp (4.38 vs 2.93). That is day-to-day measurement variance on two healthy applies, and it is larger than the 1 pp tolerance. It is reported here as context for the failed rung; it does not change the frozen predictions or the v2 verdict.

## v2 rule (the verdict rule)

A component scores 100 when the prediction is inside its absolute tolerance; otherwise the v1 `rel` formula applies. Margin is `tolerance − |pred − meas|` (negative means outside the band).

| rep | RPS | P50 (margin ms) | P95 (margin ms) | CPU (margin pp) | throughput (margin RPS) | loss (margin pp) | composite (no cost) | rung | P95 err | P95 band |
|---|---:|---|---|---|---|---|---:|---|---:|---|
| r1 | 10 | 100 (+0.135) | 100 (+0.241) | 100 (+0.969) | 100 (+0.050) | 100 (+0.050) | **100.00** | pass | 4.7% | pass |
| r1 | 100 | 100 (+0.373) | 100 (+0.068) | 100 (+0.350) | 100 (+0.493) | 100 (+0.050) | **100.00** | pass | 8.6% | pass |
| r1 | 500 | 100 (+0.265) | 100 (+0.284) | 100 (+0.888) | 100 (+2.388) | 100 (+0.050) | **100.00** | pass | 4.8% | pass |
| r1 | 1000 | 100 (+0.250) | 100 (+0.306) | 100 (+0.950) | 100 (+4.592) | 100 (+0.050) | **100.00** | pass | 4.3% | pass |
| r2 | 10 | 100 (+0.439) | 100 (+0.291) | 100 (+0.639) | 100 (+0.050) | 100 (+0.050) | **100.00** | pass | 3.5% | pass |
| r2 | 100 | 100 (+0.433) | 100 (+0.157) | 100 (+0.720) | 100 (+0.492) | 100 (+0.050) | **100.00** | pass | 6.9% | pass |
| r2 | 500 | 100 (+0.380) | 100 (+0.046) | **54.30 (−0.340)** | 100 (+2.372) | 100 (+0.050) | **89.84** | **fail** | 9.5% | pass |
| r2 | 1000 | 100 (+0.345) | **89.40 (−0.011)** | 100 (+0.764) | 100 (+4.550) | 100 (+0.050) | **97.05** | pass | 10.6% | pass |

Tightest in-band margins: r2 500 P95 is only 0.046 ms inside the 0.5 ms band; r1 100 P95 is 0.068 ms inside. The two misses are r2 500 CPU (0.340 pp outside) and r2 1000 P95 (0.011 ms outside).

## v1 rule (reported, not the verdict)

The unchanged relative rule, with no absolute tolerances. Cost is still null, so composites are without cost.

| rep | RPS | P50 | P95 | CPU | throughput | error | composite (no cost) | would pass ≥ 95? |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| r1 | 10 | 87.01 | 95.35 | 93.95 | 100.00 | 100.00 | 94.48 | no |
| r1 | 100 | 94.50 | 91.39 | 14.99 | 99.99 | 100.00 | 77.50 | no |
| r1 | 500 | 88.49 | 95.21 | 97.45 | 99.98 | 100.00 | 95.54 | yes |
| r1 | 1000 | 87.45 | 95.69 | 98.97 | 99.96 | 100.00 | 95.78 | yes |
| r2 | 10 | 98.11 | 96.54 | 59.85 | 100.00 | 100.00 | 89.70 | no |
| r2 | 100 | 97.16 | 93.05 | 75.34 | 99.99 | 100.00 | 91.96 | no |
| r2 | 500 | 95.01 | 90.46 | 54.30 | 99.97 | 100.00 | 86.08 | no |
| r2 | 1000 | 93.52 | 89.40 | 94.81 | 99.96 | 100.00 | 94.45 | no |

Under the v1 rule, only r1 500 and r1 1000 would reach 95. That matches the preregistration's expectation that 10 and 100 RPS would fail on app-CPU noise under the relative rule.

## Report-only extras (not in the composite)

P99 scores 100 under the v2 extra rule when `|pred − meas| ≤ 0.5 ms`; DB CPU when within 2.0 pp; DB connections when within 5. Hard errors were 0 predicted and 0 measured on every rung.

| rep | RPS | P99 ms pred / meas (Δ, v2) | DB CPU % pred / meas (Δ, v2) | DB conns pred / meas avg (Δ, v2) |
|---|---:|---|---|---|
| r1 | 10 | 9.381 / 6.451 (2.931, 54.56) | 27.805 / 25.937 (1.868, 100) | 5.000 / 5.000 (0.000, 100) |
| r1 | 100 | 5.775 / 7.226 (1.451, 79.93) | 28.815 / 32.921 (4.106, 87.53) | 8.335 / 8.786 (0.451, 100) |
| r1 | 500 | 6.388 / 6.629 (0.241, 100) | 33.390 / 34.465 (1.075, 100) | 15.580 / 18.714 (3.134, 100) |
| r1 | 1000 | 7.443 / 7.491 (0.048, 100) | 38.860 / 37.892 (0.968, 100) | 27.015 / 23.762 (3.253, 100) |
| r2 | 10 | 9.381 / 7.507 (1.874, 75.04) | 27.805 / 29.176 (1.371, 100) | 5.000 / 5.000 (0.000, 100) |
| r2 | 100 | 5.775 / 6.054 (0.279, 100) | 28.815 / 26.879 (1.936, 100) | 8.335 / 7.000 (1.335, 100) |
| r2 | 500 | 6.388 / 7.259 (0.871, 88.00) | 33.390 / 34.513 (1.123, 100) | 15.580 / 14.929 (0.651, 100) |
| r2 | 1000 | 7.443 / 8.316 (0.873, 89.50) | 38.860 / 39.938 (1.078, 100) | 27.015 / 31.036 (4.021, 100) |

- **P99** is inside 0.5 ms only on r1 500, r1 1000 and r2 100. The other five rungs miss the extra band by 0.87–2.93 ms.
- **DB CPU** is inside 2 pp on seven rungs. r1 100 is 4.11 pp high (extra score 87.53).
- **DB connections** are inside 5 on every rung. The largest gap is 4.02 at r2 1000.

## Scoring rule as applied

The rule is the one in `PREREGISTRATION.md` (Composite), applied by `freeze/insample_check.py`:

- **v1:** `rel(sim, ref) = max(0, 100 − |sim − ref| / |ref| × 100)` against the measured value. Error % scores 100 if `|sim − ref| ≤ 0.01` percentage points, else `max(100 × 0.01 / |sim − ref|, rel)`.
- **v2 (verdict):** the v1 rule, except a component scores 100 when the prediction is inside its absolute tolerance. Outside the tolerance, the v1 formula for that component applies unchanged.
- Tolerances: P50 / P95 0.5 ms; app CPU 1.0 pp; throughput 0.5% of measured; total loss 0.05 pp. Cost has no tolerance.
- Weights: P50 0.20, P95 0.25, CPU 0.20, throughput 0.15, error 0.10, cost 0.10. With cost null, the composite is the sum of the first five weighted scores divided by 0.9.
- A rung passes at ≥ 95. `oci-fit-v1` is verified only if every rung of both reps passes. No rung is dropped.
- P95 bands on `|pred − meas| / meas`: pass ≤ 20%, marginal ≤ 35%, fail > 35%.
- A measured loss of 0 follows the oci-holdout-v1 convention (the `rel` part is 0). Every measured loss here is 0 and every prediction is 0, so the error score is 100.

A failed scored rung on a healthy apply is a **result**, not an invalid rep. The r2 500 RPS CPU miss does not authorize a replacement.

## Evidence checks

| check | result |
|---|---|
| r2 nine part SHA-256s vs `ARCHIVE-PARTS.sha256`, and combined SHA-256 `bc284dda…9a04` | pass (verified in this checkout) |
| r1 three part SHA-256s vs `ARCHIVE-PARTS.sha256` (full `3e3cd198…ee46`) | recorded from the r1 delivery; part bytes not re-hashed here |
| Eight collect JSONs present and leak-scanned | pass |
| `recompute.py` vs `scores.json` / `measured.json` (all 8 rungs) | pass, 0 mismatches |
| Pin `9141f808…8074` on `main`, adapter 1.9.7; every collect's `measurementSha` and `adapterVersion` | pass |
| Engine identity on the frozen predictions: 1.2.89, revision `2f51870c2bdb`, fixture SHA-256 `6a735c8d…df03` | pass |
| r1 vs r2 dependency manifests: frozen measurement files, SDK locks, adapter and pin identical; only runner admission / stop-rule files differ | pass |
| Ladder, 300 s + 900 s per rung, exit code 0, exactly 14 app-CPU points per metric | pass on all 8 scored rungs |
| Invalid r2 `oci-holdout-v2-r2-ad1-20261127` excluded | pass (not scored, not pooled) |
| r1 destroy, empty state, later zero-resource sweep; 24-hour sweep 2026-11-28 21:06Z | pass (0 owned, 0 backups) |
| r2 destroy, empty state; first sweep not clean (10 owned entries); retry 21:24:28Z and independent checker | pass (0 owned, 0 backups) |
| r2 24-hour read-only sweep | scheduled for 2026-11-29 19:19:13Z; not yet due |
| Privacy scan of this directory (`redaction_scan.sh`) | pass |
| Privacy scan of the r2 redacted archive (k6 payloads included) | pass. Collects replace account identifiers with `REDACTED` placeholders. No OCIDs, tenancy name, emails, key fingerprints, private or public keys, IPv4 addresses, controller /32 addresses, SSH host-key files, Terraform state files or cloud-init payloads were found. |

## Notes

1. Cost is `null` for every rung: no cost report covered the run windows. It is never zero and never estimated. All composites are labeled without cost. A conservative campaign total of **$77.90**, including carried spend, the invalid r2 and cleanup reserve, was reported by the runner; that figure is not an invoice and is not used in scoring.
2. The executed r1 controller SHA-256 is `4473e05ea1ad1d07b851f26ce1da28ffb3f36f7521684ce7e9e7fde92e74a5b3` (manifest `494bd1abbcc3…ac8f`). The executed r2 controller SHA-256 is `5adeaa5b994a55259aae323bf8475eef5c722c873b04c0a4c318a62ddff35dfb` (manifest `cf702787a8f7…7f60`). The standalone controller files are not in this directory.
3. Operational date-fence and continuation amendments were declared before the valid applies and are recorded in a separate documentation pull request. They do not change topology, the load ladder, measurement, the 14-point rule, scoring, gates or bands.
4. This PR does not edit `PIN.md`, the preregistration, `freeze/` or measurement code, and it does not enable `CWM_ENABLE_OCI_FIT_V1`.
