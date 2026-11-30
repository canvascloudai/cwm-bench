# oci-holdout-v3 results (r1 and r2, 2026-11-30): oci-fit-v1 verified

These are the official scores for the oci-holdout-v3 campaign preregistered in `../../PREREGISTRATION.md`. Two valid applies in `us-ashburn-1` AD-1 each ran the full 10 → 100 → 500 → 1000 RPS ladder (300 s warmup + 900 s steady per rung) against predictions frozen from engine **1.2.89** (`oci-fit-v1`). Those predictions are a byte-identical copy of the oci-holdout-v2 freeze. They were not refit. No replacement applies were used.

- Measurement pin: `859a72866c552be89323d32142bbcd0ae48b00f7` (adapter **1.9.8**). `PREREGISTRATION.md`, `freeze/`, load scripts, Terraform and the scoring rule were not edited after the first valid apply.
- Frozen predictions: `../../freeze/predictions.json` (SHA-256 `01aa195cdc640f43cf0729e3a08adb4f6fbc6606dabdd23e630dd3deec3b15b2`), transcribed from the engine 1.2.89 fixture (revision `2f51870c2bdb`, fixture SHA-256 `6a735c8d9669e0fa1967fa4df3a3e4526ae7f55925c3fe31466d9fdcb697df03`).
- Valid applies: `oci-holdout-v3-r1-ad1-20261130` and `oci-holdout-v3-r2-ad1-20261130`.
- Redacted archives are recorded by SHA-256 in `ARCHIVE-PARTS.sha256` and in `r1-ARCHIVE-PARTS.json` / `r2-ARCHIVE-PARTS.json`. The parts themselves are not committed, following the oci-holdout-v1 and v2 results convention. Both archives were reassembled from the 18 downloaded parts and verified before this PR:
  - r1 `oci-holdout-v3-r1-20261130-REDACTED.tar.gz` (212,211,157 bytes) SHA-256 `a59d124df6e8589f180d6f37fd36be236256068f5e9f1eaa4b6217f14547d5ca`
  - r2 `oci-holdout-v3-r2-20261130-REDACTED.tar.gz` (212,641,014 bytes) SHA-256 `1864ef2bf5564c958ce1a5a91ee1095489e7a354cf9a8a64a5e42df40bbf6504`
- The eight collect JSONs in this directory are the scored documents. Cost is `null` on every rung, so every composite is reported **without cost**, with the other five weights renormalized by 1/0.9.
- A raw-archive recheck (`RAW-RECHECK.md`) recomputed steady P50, P95, P99, throughput and loss from the raw k6 points and app CPU from the raw monitoring series. Those values bit-match the collects (CPU to machine precision). The scored percentiles come from raw durations, not from the k6 aggregated summary.

## Verdict

**oci-fit-v1 verified: 8 of 8 rungs score 100 under the v3 rule (app-CPU tolerance 2.0 pp).** The same eight rungs also score 100 under the older 1 pp CPU rule. App CPU is only demonstrated to within 2 pp. The earlier oci-holdout-v2 holdout was 7 of 8 under the 1 pp CPU rule.

The preregistered v3 rule is that a component scores 100 when the prediction is inside its absolute tolerance; otherwise the v1 formula applies. A rung passes when its v3 composite is ≥ 95, and `oci-fit-v1` is verified only if **every rung of both reps** passes.

- r1 passes all four rungs (composite 100 on each).
- r2 passes all four rungs (composite 100 on each).
- No rung is `saturated`. Secondary P95 bands all `pass` (0.3–9.4% off).
- Tightest in-band margins: r2 10 RPS P95 is 0.002265 ms inside the 0.5 ms band; r2 1000 RPS app CPU is 0.998300 pp from the prediction (1.001700 pp inside the 2.0 pp band, and 0.001700 pp inside a 1 pp band); r1 500 RPS app CPU is 0.861818 pp from the prediction (1.138182 pp inside 2.0 pp).
- The v1 composite (report-only, no absolute tolerances) has a minimum of 78.25 (r1 at 100 RPS, driven by app-CPU noise under the relative rule). Only r2 500 RPS would reach 95 under that older composite.

## Measured values (steady window)

| rep | RPS | P50 ms | P95 ms | P99 ms | throughput RPS | total loss % | hard errors % | app CPU % (node 0 / node 1 / mean) | DB CPU % | DB conns avg / max | cost $/hr |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---|---|
| r1 | 10 | 2.852 | 5.509 | 6.354 | 10.000 | 0.00 | 0.00 | 0.228 / 0.914 / 0.571 | 26.42 | 5.0 / 5 | null |
| r1 | 100 | 2.484 | 4.899 | 5.890 | 99.992 | 0.00 | 0.00 | 0.847 / 0.656 / 0.752 | 28.50 | 7.0 / 7 | null |
| r1 | 500 | 2.331 | 4.592 | 6.102 | 499.884 | 0.00 | 0.00 | 3.770 / 3.050 / 3.410 | 31.24 | 13.8 / 14 | null |
| r1 | 1000 | 2.299 | 4.650 | 7.820 | 999.532 | 0.00011 | 0.00011 | 5.920 / 4.869 / 5.395 | 38.70 | 30.0 / 35 | null |
| r2 | 10 | 2.913 | 5.318 | 5.973 | 10.000 | 0.00 | 0.00 | 0.752 / 0.233 / 0.493 | 26.38 | 5.0 / 5 | null |
| r2 | 100 | 2.251 | 4.607 | 6.207 | 99.991 | 0.00 | 0.00 | 1.526 / 0.753 / 1.139 | 27.12 | 7.0 / 7 | null |
| r2 | 500 | 2.042 | 4.174 | 6.268 | 499.867 | 0.00 | 0.00 | 5.480 / 3.712 / 4.596 | 32.96 | 14.6 / 16 | null |
| r2 | 1000 | 2.024 | 4.293 | 8.637 | 999.516 | 0.00 | 0.00 | 5.653 / 5.921 / 5.787 | 39.82 | 26.2 / 35 | null |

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

The steady windows contain 9,000, 89,993 / 89,992, 449,896 / 449,880 and 899,579 / 899,564 requests (r1 / r2 where they differ). There are no dropped iterations. HTTP statuses are 200 and 201, except a single 502 at r1 1000 RPS, which is the 0.00011% total-loss and hard-error rate on that rung (inside the 0.05 pp band). Every other rung has zero loss and zero hard errors.

`recompute.py` reproduces every published composite and measured value in `scores.json` / `measured.json` from the eight collect JSONs.

## v3 rule (the verdict rule)

A component scores 100 when the prediction is inside its absolute tolerance; otherwise the v1 `rel` formula applies. Margin is `tolerance − |pred − meas|` (negative means outside the band). Throughput margin below is in RPS, from a 0.5% of measured tolerance.

| rep | RPS | P50 (margin ms) | P95 (margin ms) | CPU (margin pp) | throughput (margin RPS) | loss (margin pp) | composite (no cost) | rung | P95 err | P95 band |
|---|---:|---|---|---|---|---|---:|---|---:|---|
| r1 | 10 | 100 (+0.175 ms) | 100 (+0.194 ms) | 100 (+1.966 pp) | 100 (+0.050 RPS) | 100 (+0.050 pp) | **100.00** | pass | 5.6% | pass |
| r1 | 100 | 100 (+0.456 ms) | 100 (+0.191 ms) | 100 (+1.337 pp) | 100 (+0.492 RPS) | 100 (+0.050 pp) | **100.00** | pass | 6.3% | pass |
| r1 | 500 | 100 (+0.444 ms) | 100 (+0.214 ms) | 100 (+1.138 pp) | 100 (+2.384 RPS) | 100 (+0.050 pp) | **100.00** | pass | 6.2% | pass |
| r1 | 1000 | 100 (+0.441 ms) | 100 (+0.156 ms) | 100 (+1.394 pp) | 100 (+4.530 RPS) | 100 (+0.050 pp) | **100.00** | pass | 7.4% | pass |
| r2 | 10 | 100 (+0.236 ms) | 100 (+0.002 ms) | 100 (+1.955 pp) | 100 (+0.050 RPS) | 100 (+0.050 pp) | **100.00** | pass | 9.4% | pass |
| r2 | 100 | 100 (+0.311 ms) | 100 (+0.483 ms) | 100 (+1.725 pp) | 100 (+0.491 RPS) | 100 (+0.050 pp) | **100.00** | pass | 0.4% | pass |
| r2 | 500 | 100 (+0.267 ms) | 100 (+0.368 ms) | 100 (+1.676 pp) | 100 (+2.366 RPS) | 100 (+0.050 pp) | **100.00** | pass | 3.2% | pass |
| r2 | 1000 | 100 (+0.284 ms) | 100 (+0.488 ms) | 100 (+1.002 pp) | 100 (+4.513 RPS) | 100 (+0.050 pp) | **100.00** | pass | 0.3% | pass |

## v1 rule (reported, not the verdict)

The unchanged relative rule, with no absolute tolerances. Cost is still null, so composites are without cost.

| rep | RPS | P50 | P95 | CPU | throughput | error | composite (no cost) | would pass ≥ 95? |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| r1 | 10 | 88.61 | 94.44 | 94.10 | 100.00 | 100.00 | 94.61 | no |
| r1 | 100 | 98.23 | 93.70 | 11.80 | 99.99 | 100.00 | 78.25 | no |
| r1 | 500 | 97.60 | 93.78 | 74.72 | 99.98 | 100.00 | 92.12 | no |
| r1 | 1000 | 97.42 | 92.60 | 88.76 | 99.95 | 100.00 | 94.87 | no |
| r2 | 10 | 90.95 | 90.64 | 90.92 | 100.00 | 100.00 | 93.37 | no |
| r2 | 100 | 91.61 | 99.64 | 75.86 | 99.99 | 100.00 | 92.67 | no |
| r2 | 500 | 88.58 | 96.84 | 92.94 | 99.97 | 100.00 | 95.01 | yes |
| r2 | 1000 | 89.31 | 99.72 | 82.75 | 99.95 | 100.00 | 93.70 | no |

## Report-only extras (not in the composite)

P99 scores 100 under the extra rule when `|pred − meas| ≤ 0.5 ms`; DB CPU when within 2.0 pp; DB connections when within 5. Hard errors were 0 predicted on every rung.

| rep | RPS | P99 ms pred / meas (Δ, extra) | DB CPU % pred / meas (Δ, extra) | DB conns pred / meas avg (Δ, extra) |
|---|---:|---|---|---|
| r1 | 10 | 9.381 / 6.354 (3.027, 52.36) | 27.805 / 26.419 (1.386, 100.00) | 5.000 / 5.000 (0.000, 100.00) |
| r1 | 100 | 5.775 / 5.890 (0.115, 100.00) | 28.815 / 28.502 (0.313, 100.00) | 8.335 / 7.000 (1.335, 100.00) |
| r1 | 500 | 6.388 / 6.102 (0.286, 100.00) | 33.390 / 31.239 (2.151, 93.12) | 15.580 / 13.821 (1.759, 100.00) |
| r1 | 1000 | 7.443 / 7.820 (0.377, 100.00) | 38.860 / 38.699 (0.161, 100.00) | 27.015 / 30.024 (3.009, 100.00) |
| r2 | 10 | 9.381 / 5.973 (3.408, 42.94) | 27.805 / 26.385 (1.420, 100.00) | 5.000 / 5.000 (0.000, 100.00) |
| r2 | 100 | 5.775 / 6.207 (0.432, 100.00) | 28.815 / 27.118 (1.697, 100.00) | 8.335 / 6.964 (1.371, 100.00) |
| r2 | 500 | 6.388 / 6.268 (0.120, 100.00) | 33.390 / 32.957 (0.433, 100.00) | 15.580 / 14.583 (0.997, 100.00) |
| r2 | 1000 | 7.443 / 8.637 (1.194, 86.18) | 38.860 / 39.819 (0.959, 100.00) | 27.015 / 26.155 (0.860, 100.00) |

- **P99** is weak at 10 RPS on both reps (3.027 ms and 3.408 ms below the prediction; extra scores 52.36 and 42.94). It is also outside 0.5 ms on r2 1000 RPS (1.194 ms above; extra 86.18). The other five rungs are inside the extra band.
- **DB CPU** is inside 2 pp on seven rungs. r1 500 is 2.151 pp below the prediction (extra score 93.12).
- **DB connections** are inside 5 on every rung.

## Scoring rule as applied

The rule is the one in `PREREGISTRATION.md` (Composite), applied by `freeze/insample_check.py` (`APP_CPU_ABS_PP = 2.0`):

- **v1:** `rel(sim, ref) = max(0, 100 − |sim − ref| / |ref| × 100)` against the measured value. Error % scores 100 if `|sim − ref| ≤ 0.01` percentage points, else `max(100 × 0.01 / |sim − ref|, rel)`.
- **v3 (verdict):** the v1 rule, except a component scores 100 when the prediction is inside its absolute tolerance. Outside the tolerance, the v1 formula for that component applies unchanged.
- Tolerances: P50 / P95 0.5 ms; app CPU 2.0 pp; throughput 0.5% of measured; total loss 0.05 pp. Cost has no tolerance.
- Weights: P50 0.20, P95 0.25, CPU 0.20, throughput 0.15, error 0.10, cost 0.10. With cost null, the composite is the sum of the first five weighted scores divided by 0.9.
- A rung passes at ≥ 95. `oci-fit-v1` is verified only if every rung of both reps passes. No rung is dropped.
- P95 bands on `|pred − meas| / meas`: pass ≤ 20%, marginal ≤ 35%, fail > 35%.

## Cleanup, post-run check, spend, and evidence

| Check | Result |
|---|---|
| Ladder, 300 s + 900 s per rung, exit code 0, exactly 14 app-CPU points per metric | pass on all 8 scored rungs |
| r1 first destroy left 9 owned resources; second destroy and sweep | pass (0 remaining, empty state) at 2026-11-30 06:14:04Z |
| r2 first destroy left 10 owned resources; second destroy and sweep | pass (0 remaining, empty state) at 2026-11-30 10:09:10Z |
| 24-hour read-only sweeps | scheduled, not yet due: 2026-12-01 04:08:20Z (r1) and 2026-12-01 08:03:03Z (r2) |
| Original post-run child | started without the campaign profile, defaulted to the v2 checker, returned `WRONG_MEASUREMENT_PIN`; producer exit 1. The measurement pin itself remained the approved v3 pin. This failure is retained. |
| Read-only recheck with `CWM_OCI_CAMPAIGN=oci-holdout-v3` | pass (`live-observer-check` and `live-check` exit 0; no load replay, no cloud writes, no scoring) |
| Privacy scan of this directory (`redaction_scan.sh`) | pass. Collects replace account identifiers with `REDACTED` placeholders. |
| Privacy scan of both redacted archives (k6 payloads included) | pass. No unredacted cloud identifiers, key material, fingerprints, emails or IPv4 addresses were found. |
| Controller SHA-256 | declared only (see Notes) |
| Raw k6 recompute vs collect | pass; see `RAW-RECHECK.md` |

## Notes

1. Cost is `null` for every rung: billed coverage was not complete for the run windows. It is never zero and never estimated. All composites are labeled without cost. A conservative campaign spend upper bound of **$20.12**, including reserve, was reported by the runner at 2026-11-30 10:08:48Z; that figure is not an invoice and is not used in scoring.
2. The executed controller SHA-256 is declared as `f6f8d1f10963de21e2a4e819c292ebda972f0c046e352a39596302c1f06a43f9` (dependency manifest `78a22b54ba5b752764f0a0b579fab7b9e7180343d0c702d701d7016f5333cabb`) in the receipts and in each archive manifest. The standalone `controller.py` file is not in the redacted archives or in this directory, so that digest was not recomputed from archive bytes.
3. This PR does not edit `PIN.md`, the preregistration, `freeze/` or measurement code.

Receipts used above are in `receipts/`.
