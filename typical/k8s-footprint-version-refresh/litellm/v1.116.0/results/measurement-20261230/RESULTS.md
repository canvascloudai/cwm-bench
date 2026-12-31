# LiteLLM v1.116.0 version refresh results (measurement), 2026-12-30

**These are measurement / calibration results, not a holdout.** This refresh re-measures the LiteLLM runtime footprint at `v1.116.0` with the `k8s-footprint-wave1.2` protocol, changing only the LiteLLM image, under the standing preregistration [`../../../../PROTOCOL.md`](../../../../PROTOCOL.md) and the refresh record [`../../PIN.md`](../../PIN.md). There are no frozen predictions, nothing is scored against a prediction, and cost is not scored. Whether any entry or range is added to a catalog is decided separately.

**Outcome: all 3 reps are valid, but the refresh is not receipt-ready, and v1.115.1 and v1.116.0 are not range-compatible.** Three of the four LiteLLM quantities are receipt-ready. **LiteLLM loaded CPU is not**: its spread is 42.628 millicores, 13.173% of its median 323.597, which is above both 10% of the median (32.360) and the 20-millicore allowance. By the protocol ("A quantity that is not receipt-ready is published as measured, and no entry is proposed for it"), **no LiteLLM v1.116.0 entry is proposed**.

All four drift comparisons against the wave 1.2 baseline (LiteLLM `v1.115.1`) are within tolerance. The range rule still fails, because its first condition requires all four quantities to be receipt-ready at both endpoints. Verdict, in the protocol's words: **"not range-compatible: each measured release keeps its own entry, and no range is proposed between them."**

| Gate | Required | Result |
| --- | --- | --- |
| Valid reps | 3 valid collects | 3: r1, r2, r3; no replacements |
| One-time verification gate on r1 | pass | passed, all 8 checks true |
| Spread, 4 LiteLLM quantities | each spread <= 10% of its median, or <= 16 MiB (memory) / 20 millicores (CPU) | 3 of 4 receipt-ready; loaded CPU not receipt-ready |
| Loaded memory >= idle memory | on the medians | holds (918.145 >= 891.492), and in each rep |
| Proposed entry | all 4 quantities receipt-ready and the memory constraint | none proposed |
| Range rule condition 1 | both endpoints 3 of 3 valid, all 4 quantities receipt-ready at both | **fails**: v1.116.0 loaded CPU not receipt-ready (baseline v1.115.1: all 4 receipt-ready) |
| Range rule condition 2 | same protocol pin, or one endpoint is the wave 1.2 baseline | holds: the baseline is wave 1.2 |
| Range rule condition 3 | each of the 4 drifts within tolerance | holds for all 4 |

- Measurement pin: `a03dffe295419ef8909428201fa6145dacb5e367` (PR #117 merge commit, adapter **1.19.0**, scenario key `k8s-footprint-litellm-refresh`). The runner checked out `7914983e5db8e807c202a6abd226445cd7bb2118` (PR #119 merge commit). Every collect records `measurementSha` `a03dffe2...`, `adapterVersion` `1.19.0` and `scenario` `k8s-footprint-litellm-refresh`. Every apply's topology records `app_source_git_ref` `a03dffe2...`. `PROTOCOL.md` SHA-256 `b24b73b09e25f6884dfa149b93a0148b72020704ed22b16672ea0127a1bd1369`, `PIN.md` SHA-256 `053bf9752f752cc9b055d87b16a73bba09a7b55c94d08c5fcfd9eaf9aa8432ec`. All 18 pinned artifacts in `PIN.md` match at the pin and on `main`, and the runner's recorded hashes (`runner/k8s-litellm-refresh-01-hashes.txt`) match them.
- Image: `docker.io/litellm/litellm:v1.116.0`, index digest `sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31`, linux/amd64 manifest digest `sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3`. Every collect records this input, and all 8 `litellmInputChecks` are true in all 3 collects. containerd recorded the index digest as the LiteLLM pod image id in every poll of all 3 reps. The rendered LiteLLM template (`litellm.template.rendered.yaml`, SHA-256 `87934f51...`) differs from the wave 1.2 template only in the image line.
- Fixed versions: K3s `v1.37.3+k3s1`; Argo CD `v3.6.7`; OS Rocky Linux 9.8, kernel `5.14.0-687.59.1.el9_8.x86_64`; k6 `v0.54.0`; cgroup v2; CPU `Intel(R) Xeon(R) CPU @ 2.20GHz` (family 6, model 79) in all 3 reps, the same model as the wave 1.2 baseline.
- Applies, in order, all `e2-standard-2` node and driver in `us-central1-c`:

| Apply | Started (UTC) | Outcome |
| --- | --- | --- |
| `k8s-litellm-refresh-r1-std2-20261230` | 2026-12-30 18:21:52Z (13:21 ET) | valid; one-time verification gate passed |
| `k8s-litellm-refresh-r2-std2-20261230` | 2026-12-30 19:46:29Z (14:46 ET) | valid |
| `k8s-litellm-refresh-r3-std2-20261230` | 2026-12-30 21:07:16Z (16:07 ET) | valid |

  Each apply ran the 5 stages `bare-os`, `stock-k3s`, `argo-cd`, `litellm-idle` and `litellm-loaded` in order, with a 300 s settle, a 600 s window at 1 Hz, and a 60 s warm-up before the loaded window. The campaign completed at 2026-12-30 22:29:02Z (17:29 ET).
- Scoring: offline, from the redacted collects, with `score.py` in this directory, which is not part of the pinned measurement code. It computes the medians, spread checks, drift and range decision, and cross-checks each collect against the reducer's output in `raw/<apply id>/<run id>/reduced/apply.json`. `scores.json` is its output.
- Archives returned by the runner, both committed byte-identical: the 3 redacted collects, `archives/k8s-litellm-refresh-v1.116.0-collects-redacted.tar.gz`, SHA-256 `d193404d34e23df382ded5f72093ee802be7ac04affecd4a34415f10f84262df`; and the full redacted bundle, `archives/k8s-litellm-refresh-v1.116.0-paid-redacted.tar.gz`, SHA-256 `3b490362c6927d104f4daa57ff0235183e5d55f7720202a126438b5d721b11bd`. Both match the SHA-256 values the runner reported. The private unredacted archive is kept as evidence and is not published.

## Stage values

Node used MiB (median over the window of `MemTotal - MemAvailable`) / node CPU millicores. These are context; the catalog quantities are the LiteLLM container values below.

| Stage | r1 | r2 | r3 |
| --- | --- | --- | --- |
| `bare-os` | 762.672 / 15.656 | 761.643 / 16.889 | 771.305 / 16.815 |
| `stock-k3s` | 1691.895 / 222.623 | 1684.301 / 199.192 | 1700.03 / 224.129 |
| `argo-cd` | 2321.514 / 345.638 | 2374.89 / 258.181 | 2425.373 / 314.77 |
| `litellm-idle` | 3362.965 / 359.526 | 3346.102 / 280.791 | 3330.287 / 344.304 |
| `litellm-loaded` | 3337.318 / 696.438 | 3429.789 / 610.376 | 3350.42 / 722.618 |

## LiteLLM quantities, medians and spread

Memory is the LiteLLM container's summed process Rss; CPU is the container cgroup CPU. Spread = max - min.

| Quantity | r1 | r2 | r3 | Median | Min | Max | Spread | Spread % of median | Receipt-ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| litellm.idle.memoryRssMiB | 894.555 | 891.492 | 889.98 | **891.492** | 889.98 | 894.555 | 4.575 | 0.513% | yes |
| litellm.idle.cpuMillicores | 2.226 | 1.821 | 2.076 | **2.076** | 1.821 | 2.226 | 0.405 | 19.509% | yes (by <= 20) |
| litellm.loaded.memoryRssMiB | 918.84 | 918.145 | 911.34 | **918.145** | 911.34 | 918.84 | 7.5 | 0.817% | yes |
| litellm.loaded.cpuMillicores | 323.597 | 294.791 | 337.419 | **323.597** | 294.791 | 337.419 | 42.628 | 13.173% | **no** |

Loaded CPU fails both parts of the rule: spread 42.628 against 32.360 (10% of the median) and against 20 millicores. The per-minute loaded CPU within each rep is steady (r1 292.5-356.9, r2 276.4-318.0, r3 313.3-355.0 millicores), so the spread is between reps, not a short spike inside one window. Values are kept at the reducer's 3-decimal precision, because the protocol states no rounding rule.

## Drift from the baseline and range decision

Baseline: LiteLLM `v1.115.1`, `k8s-footprint-wave1.2`, measurement pin `2f9d23611fc4ce40334bb94ccc79f86b432be957`, 3 of 3 valid reps, all 4 quantities receipt-ready.

| Quantity | v1.115.1 median | v1.116.0 median | Drift | Drift % of larger | 10% of larger | Allowance | Within tolerance |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| idle memory RSS (MiB) | 878.637 | 891.492 | +12.855 (+1.463%) | 1.442% | 89.149 | 16 MiB | yes |
| idle CPU (millicores) | 2.020 | 2.076 | +0.056 (+2.772%) | 2.697% | 0.208 | 20 | yes |
| loaded memory RSS (MiB) | 902.434 | 918.145 | +15.711 (+1.741%) | 1.711% | 91.815 | 16 MiB | yes |
| loaded CPU (millicores) | 322.022 | 323.597 | +1.575 (+0.489%) | 0.487% | 32.360 | 20 | yes |

Loaded memory passes only by the absolute allowance: 15.711 MiB against 16 MiB.

Range decision: condition 1 fails because v1.116.0 loaded CPU is not receipt-ready; conditions 2 and 3 hold. **v1.115.1 and v1.116.0 are not range-compatible: each measured release keeps its own entry, and no range is proposed between them.** The v1.115.1 entry from wave 1.2 is unaffected. A range decision is a catalog proposal only and changes no catalog by itself.

## K3s and Argo CD repeats

Reported beside the wave 1.2 values; they do not replace them and are not used for any range decision.

| Quantity | r1 | r2 | r3 | Median | Spread | Spread % of median | Receipt-ready | Wave 1.2 median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| k3s.memoryMiB | 929.223 | 922.658 | 928.725 | 928.725 | 6.565 | 0.707% | yes | 914.094 |
| k3s.cpuMillicores | 206.967 | 182.303 | 207.314 | 206.967 | 25.011 | 12.085% | no | 198.751 |
| argo-cd.memoryMiB | 629.619 | 690.589 | 725.343 | 690.589 | 95.724 | 13.861% | no | 688.86 |
| argo-cd.cpuMillicores | 123.015 | 58.989 | 90.641 | 90.641 | 64.026 | 70.637% | no | 85.055 |

## Validity

| Check | r1 | r2 | r3 |
| --- | --- | --- | --- |
| `validity.valid` / problems | true / none | true / none | true / none |
| replacement | none | none | none |
| stages collected in order | 5 of 5 | 5 of 5 | 5 of 5 |
| timing (settle / window / warm-up / interval) | 300 / 600 / 60 / 1 s | same | same |
| window lengths | 600.092-600.100 s | 600.019-600.100 s | 600.005-600.094 s |
| sample coverage | >= 1.0 | >= 1.0 | >= 1.0 |
| all validity checks true | yes | yes | yes |
| `pinsMatch` and all 8 `litellmInputChecks` true | yes | yes | yes |
| pod restarts inside any window | 0 | 0 | 0 |
| pods not Ready | none | none | none |
| kernel OOM lines | none | none | none |
| k6 exit code / failed request rate | 0 / 0 | 0 / 0 | 0 / 0 |
| k6 requests / requests per second | 6591 / 9.985 | 6600 / 10.000 | 6599 / 9.998 |
| driver CPU over the loaded window (gate < 70%) | 2.184% | 2.203% | 2.154% |

The only non-zero restart counts in the pod polls are the completed `kube-system/helm-install-traefik-*` Jobs, which the pinned reducer excludes as completed install Jobs.

## Cross-check

- The pinned `footprint-reduce.py` (SHA-256 `b7803dce...`) was rerun offline on each rep's redacted raw directory. All 15 stage files are identical to the archived `reduced/` files. Each `apply.json` differs only in the recorded hashes of 4 redacted files (`controller.log`, `kernel.log`, `litellm.rendered.yaml`, `stub.log`) and in writing `300`/`600` instead of `300.0`/`600.0` for the settle and window.
- The reducer's LiteLLM values, component values, stage node values and validity match the collects for all 3 reps (`recomputedReducerAgrees` true in `scores.json`).
- The 3 collects returned separately are byte-identical to the copies in the full bundle and in each apply's runner folder.
- 12 raw files differ from the `rawFiles.sha256` recorded in the collects: `controller.log`, `kernel.log`, `litellm.rendered.yaml` and `stub.log` for each rep. These are exactly the files that contain `REDACTED`. The measurement files (`samples.jsonl`, `pods.jsonl`, `stub-requests.jsonl`, driver CPU, k6 files) match their recorded hashes.

## Deviations and notes

1. **Loaded CPU spread.** LiteLLM loaded CPU varied by 42.628 millicores across reps (294.791, 323.597, 337.419), more than in wave 1.2 (spread 14.219, 4.416%). All 3 reps ran on the same CPU model. The cause of the larger spread is not determined from the data.
2. **Order and gate.** The applies ran r1, r2, r3, as preregistered, with destroy and verified cleanup between applies. The one-time verification gate ran on r1 and passed (`runner/applies/k8s-litellm-refresh-r1-std2-20261230/verification-gate.txt`: collect, stages, timing, bareOsFirst, files, input, refresh and image all true).
3. **Loaded memory drift margin.** The loaded memory drift, 15.711 MiB, is within the 16 MiB allowance by 0.289 MiB.
4. The topology records `"campaign": "plan-review"`. This is a Terraform label, because the footprint label rule names only the wave 1 and wave 2 apply ids; it has no measurement effect.
5. **Receipt date (open).** The protocol gives receipt ids `k8s-footprint-litellm-refresh-<tag>-<YYYYMMDD>` without defining the date. No entry is proposed here.
6. **Spend.** Cost is not scored. The runner's estimate is about $0.63 (8.24 VM-hours), against the $25 soft cap. The billing export had no rows for these applies when the runner checked.

## Redaction

- The privacy scan (`redaction_scan.sh`, which also searches gzip and tar.gz contents) finds no GCP project id, service-account or other email, IPv4 address, SSH key, billing account id or billing table name, and no hosting strings. `projects/REDACTED` appears throughout; the only unredacted `projects/` path is `projects/rocky-linux-cloud`, the public Rocky Linux image project. The only 12+ digit numbers are kernel `max_idle_ns` values and the last group of Kubernetes pod UIDs. Every JSON and JSONL file parses, including the gzip-compressed JSONL files.
- Both archives are committed as returned by the runner, byte-identical; no sanitizing change was needed.
- `samples.jsonl`, `pods.jsonl` and `stub-requests.jsonl` under `raw/`, and the runner's own `runner/redaction-scan.txt` (47 MB as returned, a dump of matched lines), are committed gzip-compressed (`gzip -n`); their decompressed bytes are identical to the redacted archive.

## Files

- `RESULTS.md`: this report.
- `scores.json`: scorer output, with per-rep values, the quantities with spread checks, the drift and the range decision.
- `measured.csv`: stage values, quantities, medians and spreads.
- `score.py`: the offline scorer.
- `collects/`: the 3 redacted collect JSONs, as returned.
- `raw/`: the redacted raw files of the 3 applies (controller and kernel logs, 1 Hz samples and pod polls, driver CPU, k6 and stub output, rendered manifests, stage timings, and the reducer's `reduced/` outputs), laid out as `<apply id>/<apply id>-k8s-footprint-litellm-refresh/`.
- `adapter-state/`: the redacted adapter state (`driverIp` is `REDACTED`).
- `runner/`: the runner's decision log, report, pre-checks, per-apply apply/destroy/cleanup logs, the verification gate on r1, cleanup checks, recorded raw hashes and the runner's redaction scan, as extracted from the redacted bundle.
- `archives/`: the two redacted bundles as returned, byte-identical.
- `redaction_scan.sh`: privacy and JSON-parse scan of this directory.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k8s-footprint-version-refresh/litellm/v1.116.0/results/measurement-20261230
python3 $R/score.py /tmp/litellm-refresh-scores.json /tmp/litellm-refresh-measured.csv
cmp /tmp/litellm-refresh-scores.json $R/scores.json
cmp /tmp/litellm-refresh-measured.csv $R/measured.csv

bash $R/redaction_scan.sh $R
(cd $R && sha256sum -c SHA256SUMS)
```

## Cleanup

All 3 applies were destroyed, each with verified cleanup. The final cleanup check found no instances, networks, disks or firewall rules; it lists only 14 older reserved internal address ranges from the November `gcp-fit-v1` and `gcp-holdout-v1` campaigns, which are not K3s resources and were left untouched. The 24-hour read-only sweep is due 2026-12-31 22:29:37Z (5:29 PM ET).

This change does not edit `PIN.md`, `PROTOCOL.md` or any measurement code.
