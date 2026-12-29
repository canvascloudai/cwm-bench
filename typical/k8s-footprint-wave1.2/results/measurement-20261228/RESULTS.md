# k8s-footprint-wave1.2 results (measurement): runtime footprint of stock K3s, Argo CD and LiteLLM on GCP e2-standard-2, 2026-12-28

**These are measurement / fit results, not a holdout.** `k8s-footprint-wave1.2` measures the runtime footprint of three catalog targets on a single-node GCP `e2-standard-2` K3s node: the `k3s` component, the `argo-cd` component and the `litellm` image (idle and loaded), preregistered in [`../../PREREGISTRATION.md`](../../PREREGISTRATION.md). There are no frozen predictions, nothing is scored against a prediction, and cost is not scored. Whether any proposed entry is added to a catalog is decided separately.

**Outcome: all 3 reps are valid, and all 8 catalog quantities are receipt-ready** under the preregistered rule ([`../../PREREGISTRATION.md`](../../PREREGISTRATION.md), "Aggregation and receipt readiness"). No apply was replaced. The LiteLLM constraint `loaded.memoryRssMiB >= idle.memoryRssMiB` holds for the medians and in each rep.

| Gate | Required | Result |
| --- | --- | --- |
| Valid reps | 3 of 3 valid | 3 of 3, no replacements |
| Spread, 8 quantities | each spread <= 10% of its median, or <= 16 MiB (memory) / 20 millicores (CPU) | 8 of 8 receipt-ready |
| LiteLLM constraint | loaded RSS median >= idle RSS median | 902.434 >= 878.637 MiB, holds |

- Measurement pin: `2f9d23611fc4ce40334bb94ccc79f86b432be957` (PR #112 merge commit, adapter **1.17.0**, scenario key `k8s-footprint-wave1`), run from checkout `dd3547d88d1053712e72ece6bbd1b64281fed9bb` (PR #113 merge commit, which adds this preregistration and `PIN.md`). Every collect records `measurementSha` `2f9d2361...`, `adapterVersion` `1.17.0` and `campaign` `k8s-footprint-wave1`. Preregistration SHA-256 `8863561e524e3c82b1b34014c827d3450ac0d4d7df01fecfdb85710b4dd4e2bc`.
- Versions: K3s `v1.37.3+k3s1`; Argo CD `v3.6.7` (manifest SHA-256 `d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04`); LiteLLM `v1.115.1`, image `docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110` (index digest `sha256:77a58296...3110`, amd64 manifest digest `sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9`). containerd recorded the index digest as the LiteLLM image id in all 3 reps. `pinsMatch` is true in all 3 collects. OS Rocky Linux 9.8, kernel `5.14.0-687.59.1.el9_8.x86_64`, k6 `v0.54.0`, cgroup v2.
- Applies: 3 of 3 valid, all `e2-standard-2` in `us-central1-c`: `k8s-footprint-wave1-r1-std2-20261229`, `k8s-footprint-wave1-r2-std2-20261228`, `k8s-footprint-wave1-r3-std2-20261228`. Each ran the five stages `bare-os`, `stock-k3s`, `argo-cd`, `litellm-idle`, `litellm-loaded` in order, with a 300 s settle and a 600 s window at 1 Hz per stage (the loaded window starts after a 60 s warm-up). The campaign ran from 2026-12-28 13:32 ET (18:32:16Z) to 20:23 ET (2026-12-29 01:23:06Z).
- Earlier attempts: `k8s-footprint-wave1` (pin `03045fa3`) and `k8s-footprint-wave1.1` (pin `07781939`) paused with 0 valid collects, and one unscored short-timing rehearsal followed; all three are described in [`../../PREREGISTRATION.md`](../../PREREGISTRATION.md). Nothing from them is pooled here, and replacement counts restarted at 0.
- Scoring: offline, from the redacted collects, with `score.py` in this directory, which is not part of the pinned measurement code. It computes the medians and spread checks and cross-checks each collect against the pinned reducer's output in `raw/<apply id>/<run id>/reduced/apply.json`. `scores.json` is its output.
- Redacted bundle returned by the runner: `archives/k8s-footprint-wave1-2-full-redacted.tar.gz`, SHA-256 `ded2912894352300715a6b57a59a37a175569cd068cb23004e612a049fb5aed3`; the 3 redacted collects were also returned separately, `archives/k8s-footprint-wave1-2-collects.tar.gz`, SHA-256 `f64373fc7d5f9263e01f03f781011db670297e526c0c363d741358000aa4c485`. Both match the SHA-256 values the runner reported. The private unredacted archive is kept as evidence and is not published.

## Stage values

Node used MiB (median over the window of `MemTotal - MemAvailable`) / node CPU millicores:

| Stage | r1 `std2-20261229` | r2 `std2-20261228` | r3 `std2-20261228` |
| --- | --- | --- | --- |
| `bare-os` | 771.355 / 16.339 | 789.811 / 17.577 | 774.477 / 17.427 |
| `stock-k3s` | 1685.449 / 214.386 | 1695.014 / 216.328 | 1699.843 / 224.033 |
| `argo-cd` | 2374.309 / 294.764 | 2359.864 / 303.560 | 2394.523 / 309.088 |
| `litellm-idle` | 3352.351 / 330.614 | 3326.738 / 329.849 | 3372.711 / 332.369 |
| `litellm-loaded` | 3352.860 / 690.718 | 3332.743 / 675.581 | 3365.234 / 702.978 |

## Catalog quantities, medians and spread

`k3s` = `stock-k3s` minus `bare-os`; `argo-cd` = `argo-cd` minus `stock-k3s`; LiteLLM values are the LiteLLM container's process RSS and CPU in the `litellm-idle` and `litellm-loaded` windows. Spread = max - min.

| Quantity | r1 | r2 | r3 | Median | Min | Max | Spread | Spread % of median | Receipt-ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| k3s memoryMiB | 914.094 | 905.203 | 925.366 | **914.094** | 905.203 | 925.366 | 20.163 | 2.21% | yes (by %) |
| k3s cpuMillicores | 198.047 | 198.751 | 206.606 | **198.751** | 198.047 | 206.606 | 8.559 | 4.31% | yes (by % and by <= 20) |
| argo-cd memoryMiB | 688.860 | 664.850 | 694.680 | **688.860** | 664.850 | 694.680 | 29.830 | 4.33% | yes (by %) |
| argo-cd cpuMillicores | 80.378 | 87.232 | 85.055 | **85.055** | 80.378 | 87.232 | 6.854 | 8.06% | yes (by % and by <= 20) |
| litellm idle memoryRssMiB | 878.270 | 879.023 | 878.637 | **878.637** | 878.270 | 879.023 | 0.753 | 0.09% | yes |
| litellm idle cpuMillicores | 2.065 | 1.998 | 2.020 | **2.020** | 1.998 | 2.065 | 0.067 | 3.32% | yes (by <= 20) |
| litellm loaded memoryRssMiB | 902.434 | 902.992 | 902.371 | **902.434** | 902.371 | 902.992 | 0.621 | 0.07% | yes |
| litellm loaded cpuMillicores | 322.022 | 318.735 | 332.954 | **322.022** | 318.735 | 332.954 | 14.219 | 4.42% | yes (by % and by <= 20) |

The closest call is argo-cd CPU: spread 6.854 against 8.506 (10% of the median). Values are kept at the reducer's 3-decimal precision, because the preregistration states no rounding rule.

## Validity

| Check | r1 | r2 | r3 |
| --- | --- | --- | --- |
| `validity.valid` / problems | true / none | true / none | true / none |
| replacement | none | none | none |
| stages collected in order | 5 of 5 | 5 of 5 | 5 of 5 |
| sample coverage | >= 1.0 | >= 1.0 | >= 1.0 |
| pod restarts inside any window | 0 | 0 | 0 |
| `preWindowMaxRestartCount`, all stages | 0 | 0 | 0 |
| max `restartCount` in any `pods.jsonl` poll | 0 | 0 | 0 |
| pods not Ready | none | none | none |
| kernel OOM lines | none | none | none |
| k6 exit / requests / failed rate | 0 / 6600 / 0 | 0 / 6600 / 0 | 0 / 6601 / 0 |
| driver CPU over the loaded window (gate < 70%) | 2.091% | 1.857% | 2.002% |

Unlike the rehearsal, the paid reps show no `argocd-dex-server` restarts at all, not even before a window.

## Cross-check

- The pinned `footprint-reduce.py` (SHA-256 `b7803dce9962658de825bebe232920ce96b7150bc4ae5144e653415905135c25`) was rerun offline on each rep's redacted raw directory. All 15 stage files are identical to the archived `reduced/` files. `apply.json` differs only in the recorded hashes of the 4 redacted log/manifest files and in `300` vs `300.0` formatting.
- The recomputed components, LiteLLM values, stage node values and validity match the collects for all 3 reps (`recomputedReducerAgrees` true in `scores.json`).
- An independent calculation from `samples.jsonl` reproduced every node used-MiB and node CPU value to within 0.001 (rounding), every LiteLLM RSS and CPU value exactly, and the driver CPU percentages exactly.

## Proposed catalog entries

Proposed from the medians above. The receipt date is left as a placeholder (see "Notes"). Adding entries to a catalog is a separate decision; this PR changes no catalog.

```json
{
  "kind": "component",
  "component": "k3s",
  "covers": "Stock single-node K3s v1.37.3+k3s1 server with its default bundled system pods, excluding the bare OS",
  "excludesNodeReservation": true,
  "cpuMillicores": 198.751,
  "memoryMiB": 914.094,
  "receiptId": "k8s-footprint-wave1-k3s-<YYYYMMDD>",
  "measuredVersion": "v1.37.3+k3s1",
  "measuredAt": "<YYYY-MM-DD>"
}
```

```json
{
  "kind": "component",
  "component": "argo-cd",
  "covers": "Default Argo CD v3.6.7 install (including dex and redis), excluding K3s and the bare OS",
  "excludesNodeReservation": true,
  "cpuMillicores": 85.055,
  "memoryMiB": 688.86,
  "receiptId": "k8s-footprint-wave1-argo-cd-<YYYYMMDD>",
  "measuredVersion": "v3.6.7",
  "measuredAt": "<YYYY-MM-DD>"
}
```

```json
{
  "kind": "image",
  "repository": "docker.io/litellm/litellm",
  "measuredDigest": "sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9",
  "idle": { "memoryRssMiB": 878.637, "cpuMillicores": 2.02 },
  "loaded": { "memoryRssMiB": 902.434, "cpuMillicores": 322.022 },
  "receiptId": "k8s-footprint-wave1-litellm-<YYYYMMDD>",
  "measuredVersion": "v1.115.1",
  "measuredAt": "<YYYY-MM-DD>"
}
```

## Deviations and notes

1. **Apply order and one-time verification gate.** The applies ran in the order r2, r3, then r1, and the one-time verification gate ran on **r2** (2026-12-28 14:54 ET, 19:54:05Z; passed: collect, stages, timing, bareOsFirst, files and image all true), not on r1. The preregistration lists the order `r1-std2`, `r2-std2`, `r3-std2` and puts the gate on `r1`. The change was made because apply ids carry the UTC date and every `r1-std2[a-c]-20261228` id had already been used by the earlier attempts, while `r2` and `r3` ids for 2026-12-28 were unused; r1 then ran after 00:00 UTC on 2026-12-29 with a fresh id. `runner/DECISIONS.log` records this. Each apply is a fresh VM running the same protocol, so the measurements do not depend on run order, but this is a literal departure from the preregistration text.
2. **r1 page cache in Argo CD pods (informational).** In r1, `argocd-repo-server` cgroup `memory.current` was about 172 MiB against a working set of about 26 MiB, and `argocd-dex-server` about 165 MiB against about 123 MiB; in r2 and r3 these were about 26-30 MiB and about 125 MiB. Process RSS was similar across reps. The catalog uses node used memory (`MemTotal - MemAvailable`), which does not count reclaimable cache, and the argo-cd deltas stayed within spread.
3. **LiteLLM idle vs loaded.** Loaded RSS is about 24 MiB above idle in every rep. Loaded CPU is about 322 millicores against about 2 at idle, at 10 requests/s.
4. **Receipt date (open).** The preregistration gives receipt ids `k8s-footprint-wave1-<target>-<YYYYMMDD>` without defining the date: r2 and r3 ran on 2026-12-28 UTC and r1 on 2026-12-29 UTC; the campaign completed at 2026-12-29 01:23 UTC (2026-12-28 20:23 ET). The `covers` wording is drafted from the preregistration's stage descriptions.
5. **LiteLLM digest (open).** The proposed LiteLLM entry records the amd64 manifest digest as `measuredDigest`, while containerd recorded the index digest `sha256:77a58296...3110` in all 3 reps.
6. The topology records `"campaign": "plan-review"`. This is a Terraform label and has no measurement effect.
7. Cost is not scored. The runner's estimate for this campaign is about $0.63 (8.26 VM hours), against the $25 soft cap; the billed amount was not checked.

## Redaction

- The privacy scan (`redaction_scan.sh`, which also searches gzip and tar.gz contents) finds no GCP project id, service-account or other email, IPv4 address, key, billing account id or billing table name. `projects/REDACTED` appears throughout; the only unredacted `projects/` path is `projects/rocky-linux-cloud`, the public Rocky Linux image project. The only 12+ digit numbers are kernel `max_idle_ns` values. `numeric_id` and `selfLinkWithId` fields in the runner logs carry `REDACTED`.
- Every JSON and JSONL file parses, including the gzip-compressed JSONL files.
- 12 raw files differ from the `rawFiles.sha256` recorded in the collects: `controller.log`, `kernel.log`, `litellm.rendered.yaml` and `stub.log` for each rep. These are exactly the files that contain `REDACTED`. The measurement files (`samples.jsonl`, `pods.jsonl`, `driver-cpu.csv`, the k6 files, `stub-requests.jsonl`) match their recorded hashes. The unredacted originals are kept privately as evidence.
- `samples.jsonl`, `pods.jsonl` and `stub-requests.jsonl` are committed gzip-compressed (`gzip -n`) to keep the repository small; their decompressed bytes are identical to the redacted archive.

## Files

- `RESULTS.md`: this report.
- `scores.json`: scorer output, with per-rep values, the 8 quantities with spread checks, and the proposed entries.
- `measured.csv`: stage values, deltas, medians and spreads.
- `score.py`: the offline scorer.
- `collects/`: the 3 redacted collect JSONs, as returned.
- `raw/`: the redacted raw files of the 3 applies (controller and kernel logs, 1 Hz `samples.jsonl.gz`, `pods.jsonl.gz`, `stub-requests.jsonl.gz`, driver CPU, k6 output, rendered LiteLLM manifest, stage timings, and the reducer's `reduced/` outputs), laid out as `<apply id>/<apply id>-k8s-footprint-wave1/`.
- `adapter-state/`: the redacted adapter state (`driverIp` is `REDACTED`).
- `runner/`: the runner's decision log, pre-checks, per-apply apply/destroy/cleanup logs, the verification gate on r2, cleanup checks, recorded raw hashes and the runner's redaction scan, as extracted from the redacted bundle.
- `archives/`: the two redacted bundles as returned by the runner, byte-identical (SHA-256 above).
- `redaction_scan.sh`: privacy and JSON-parse scan of this directory.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k8s-footprint-wave1.2/results/measurement-20261228
python3 $R/score.py /tmp/k8s-footprint-wave1-2-scores.json /tmp/k8s-footprint-wave1-2-measured.csv
cmp /tmp/k8s-footprint-wave1-2-scores.json $R/scores.json
cmp /tmp/k8s-footprint-wave1-2-measured.csv $R/measured.csv

bash $R/redaction_scan.sh $R
(cd $R && sha256sum -c SHA256SUMS)
```

## Cleanup

All 3 applies were destroyed, each with verified cleanup. The final cleanup check found no instances, networks, disks or firewall rules; it lists only 14 older reserved internal address ranges from the November `gcp-fit-v1` and `gcp-holdout-v1` campaigns, which are not K3s resources and were left untouched. The 24-hour read-only sweep is due 2026-12-29 20:23 ET (2026-12-30 01:23:50Z).

This PR does not edit `PIN.md`, `PREREGISTRATION.md` or any measurement code.
