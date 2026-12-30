# k8s-footprint-wave2 results (measurement): runtime footprint of Postgres, Redis, MongoDB, Prometheus, Grafana and Ollama on GCP e2-standard-2, 2026-12-29 to 2026-12-30

**These are measurement / fit results, not a holdout.** `k8s-footprint-wave2` measures the idle and loaded runtime footprint (memory and CPU) of six container images, one image at a time, on a single-node GCP `e2-standard-2` K3s node, preregistered in [`../../PREREGISTRATION.md`](../../PREREGISTRATION.md). There are no frozen predictions, nothing is scored against a prediction, and cost is not scored. Whether any proposed entry is added to a catalog is decided separately.

**Outcome: all 3 valid reps pass every preregistered validity check, and 23 of the 24 catalog quantities are receipt-ready** under the preregistered rule ([`../../PREREGISTRATION.md`](../../PREREGISTRATION.md), "Aggregation and receipt readiness"). The exception is **grafana loaded CPU**: spread 28.209 millicores, which is 13.85% of its median 203.733 and above the 20-millicore allowance. By the per-image independence rule, **no entry is proposed for grafana**; entries are proposed for postgres, redis, mongo, prometheus and ollama. The constraint `loaded.memoryRssMiB >= idle.memoryRssMiB` holds for the medians and in each rep for all six images. One apply, `k8s-footprint-wave2-r3-std2-20261230`, was cut off by a runner workspace restart, recorded as invalid (runner fault) and replaced by `k8s-footprint-wave2-r3-std2a-20261230`; nothing from the cut-off apply is scored or pooled (see "Deviations and notes").

| Gate | Required | Result |
| --- | --- | --- |
| Valid reps | 3 valid collects | 3: r1, r2, r3a (r3 invalid, runner fault, replaced once) |
| Spread, 24 quantities | each spread <= 10% of its median, or <= 16 MiB (memory) / 20 millicores (CPU) | 23 of 24 receipt-ready; grafana loaded CPU not receipt-ready |
| Loaded memory >= idle memory | per image, on the medians | holds for all 6 images |
| Proposed entries | per image, all 4 quantities receipt-ready and the memory constraint | 5 proposed (postgres, redis, mongo, prometheus, ollama); grafana not proposed |

- Measurement pin: `24dcbc8a9718792fa92b846704cf3bdac8cae4c8` (PR #115 merge commit, adapter **1.18.0**, scenario key `k8s-footprint-wave2`). The preregistration was merged as `f069ef9ad6abfa37217083e160d31f7261108da7` (PR #116). Every collect records `measurementSha` `24dcbc8a...`, `adapterVersion` `1.18.0` and `campaign` `k8s-footprint-wave2`. Every apply's topology records `app_source_git_ref` `24dcbc8a...`. Preregistration SHA-256 `3da6b1fa2ca20973fff00ad8b13076a6d542fb2ecc95a7d125ff41de06c0558f`, `PIN.md` SHA-256 `012a472f80eb3ef01886efbb13326af5e239b2f42c1736f710c76e44925a507f`. The runner's recorded file hashes (`runner/k8s-footprint-wave2-01-hashes.txt`) match the pin for all 26 measurement, manifest, adapter and Terraform files.
- Versions: K3s `v1.37.3+k3s1`; OS Rocky Linux 9.8, kernel `5.14.0-687.59.1.el9_8.x86_64`; k6 `v0.54.0`; cgroup v2. All 8 pin checks are true in all 3 collects. containerd recorded the index digest as the image id of every image in all 3 reps.

| Image | Repository and tag | Index digest | amd64 manifest digest |
| --- | --- | --- | --- |
| postgres | `docker.io/library/postgres:19.0` | `sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8` | `sha256:d455254c50c665d80688ad9e17f061fcb1ce9c317a213ef8a3816022f10efd81` |
| redis | `docker.io/library/redis:8.12.2` | `sha256:1a83f8503a70bf0197c8a1dbf96a12ade5954714e9170955cc6e9159431b7a71` | `sha256:2b35f3c18edf60c6c7ba74d3f1515c2bd975b1b7b67222d6f248f63bb123da7a` |
| mongo | `docker.io/library/mongo:9.0.9` | `sha256:798193aa1672bb8afd04afd2d1cca5db88e9f2f4a269215e984fbb9ecebcdee5` | `sha256:d1abe5d5fdd87e8f4b69dc66cc7f969d56dc723de91cb17bb5a56ab428f06dd8` |
| prometheus | `docker.io/prom/prometheus:v3.17.0` | `sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c` | `sha256:d186bac2228c7c13e8e5f882c19239eaea083061282dc8e9586450fcea049bc9` |
| grafana | `docker.io/grafana/grafana:13.4.1` | `sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7` | `sha256:4c61e02df419420fefa6ce4ca229ac90fd3b41eb07ecd80b7607bdd50bdc11c1` |
| ollama | `docker.io/ollama/ollama:0.40.26` | `sha256:668c3d617fb5909328accbb74eb435e2fde5573a6b8227636c6d90fa0abf52b5` | `sha256:e9bc8a42cd42adeb2b53c7d8d0da89044b8f70e4a77980a6cf8093d0f61a96d0` |

Ollama model `qwen2.5:0.5b`: manifest digest `sha256:a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67` (recorded as `covariates.ollamaModelDigest` in all 3 collects), weights digest `sha256:c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515`.

- Applies, in order, all `e2-standard-2` node and driver in `us-central1-c`:

| Apply | Started (UTC) | Outcome |
| --- | --- | --- |
| `k8s-footprint-wave2-r1-std2-20261229` | 2026-12-29 19:20:54Z (14:20 ET) | valid; one-time verification gate passed |
| `k8s-footprint-wave2-r2-std2-20261229` | 2026-12-29 22:49:16Z (17:49 ET) | valid |
| `k8s-footprint-wave2-r3-std2-20261230` | 2026-12-30 02:18:03Z (2026-12-29 21:18 ET) | invalid: runner workspace restart cut off the controller during `prometheus-idle`; runner fault, not scored |
| `k8s-footprint-wave2-r3-std2a-20261230` | 2026-12-30 13:47:32Z (08:47 ET) | valid replacement for r3 |

  Each valid apply ran the 14 stages `bare-os`, `stock-k3s` and idle/loaded for postgres, redis, mongo, prometheus, grafana and ollama, in order, with a 300 s settle, a 600 s window at 1 Hz, and a 60 s warm-up before each loaded window. The campaign completed at 2026-12-30 17:17:18Z (12:17 ET).
- The unscored short-timing rehearsal `k8s-footprint-wave2-r3-std2c-20261229` is described in the preregistration. Nothing from it is pooled here.
- Scoring: offline, from the redacted collects, with `score.py` in this directory, which is not part of the pinned measurement code. It computes the medians and spread checks and cross-checks each collect against the pinned reducer's output in `raw/<apply id>/<run id>/reduced/apply.json`. `scores.json` is its output.
- Archives returned by the runner: the 3 redacted collects, `archives/k8s-footprint-wave2-collects-redacted.tar.gz`, SHA-256 `ca784f4bb2f04f0d2421bb731823d9c6edc221907c35ba746a44ee02783b1389`, committed byte-identical; and the full redacted bundle, SHA-256 `a8f56f8cd6c4962887d20d30561eb78a5107c2b60948a4a27f004ed06b438e69`. Both match the SHA-256 values the runner reported. The full bundle is committed as a sanitized copy, `archives/k8s-footprint-wave2-paid-redacted-sanitized.tar.gz`, SHA-256 `466c50cf3491ee4ec2d7dd962bcf7d8accefb95eb4283b7ab3d71ab2f3bc6f8e` (see "Redaction"). The private unredacted archive is kept as evidence and is not published.

## Stage values

Node used MiB (median over the window of `MemTotal - MemAvailable`) / node CPU millicores. These are context; the catalog quantities are the image container values below.

| Stage | r1 `std2-20261229` | r2 `std2-20261229` | r3a `std2a-20261230` |
| --- | --- | --- | --- |
| `bare-os` | 799.387 / 20.733 | 792.023 / 21.402 | 807.432 / 21.756 |
| `stock-k3s` | 1712.213 / 202.289 | 1715.127 / 221.55 | 1714.635 / 206.376 |
| `postgres-idle` | 1809.875 / 217.53 | 1810.031 / 241 | 1827.986 / 220.571 |
| `postgres-loaded` | 1809.078 / 325.654 | 1809.646 / 385.538 | 1822.934 / 362.899 |
| `redis-idle` | 1807.242 / 224.763 | 1790.798 / 235.792 | 1798.164 / 215.551 |
| `redis-loaded` | 1840.725 / 299.582 | 1812.318 / 358.421 | 1820.769 / 623.363 |
| `mongo-idle` | 1909.125 / 225.933 | 1876.412 / 243.643 | 1903.25 / 229.039 |
| `mongo-loaded` | 1977.577 / 454.95 | 1972.16 / 462.551 | 1966.834 / 280.146 |
| `prometheus-idle` | 1820.233 / 229.788 | 1804.66 / 244.189 | 1815.898 / 222.153 |
| `prometheus-loaded` | 1849.66 / 371.307 | 1844.897 / 380.921 | 1865.521 / 368.81 |
| `grafana-idle` | 2071.611 / 254.7 | 2079.113 / 262.163 | 2071.266 / 255.951 |
| `grafana-loaded` | 2118.082 / 476.32 | 2082.973 / 467.739 | 2091.361 / 442.924 |
| `ollama-idle` | 1894.731 / 233.492 | 1910.195 / 243.847 | 1885.481 / 227.302 |
| `ollama-loaded` | 2370.266 / 371.832 | 2378.043 / 377.686 | 2360.156 / 373.472 |

K3s baseline (`stock-k3s` minus `bare-os`, context only): memory 912.826 / 923.104 / 907.203 MiB, CPU 181.556 / 200.148 / 184.62 millicores (r1 / r2 / r3a).

## Catalog quantities, medians and spread

Memory is the image container's summed process Rss, except postgres, which uses summed process **Pss** (reported in the same `memoryRssMiB` field, `memoryMetric` "summed process Pss"). CPU is the container cgroup CPU. Spread = max - min.

| Quantity | r1 | r2 | r3a | Median | Min | Max | Spread | Spread % of median | Receipt-ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| postgres.idle.memoryRssMiB | 61.672 | 61.383 | 61.267 | **61.383** | 61.267 | 61.672 | 0.405 | 0.66% | yes |
| postgres.idle.cpuMillicores | 0.888 | 1.002 | 0.969 | **0.969** | 0.888 | 1.002 | 0.114 | 11.765% | yes (by <= 20) |
| postgres.loaded.memoryRssMiB | 72.765 | 72.779 | 72.644 | **72.765** | 72.644 | 72.779 | 0.135 | 0.186% | yes |
| postgres.loaded.cpuMillicores | 74.714 | 82.839 | 76.15 | **76.15** | 74.714 | 82.839 | 8.125 | 10.67% | yes (by <= 20) |
| redis.idle.memoryRssMiB | 64.266 | 64.477 | 64.82 | **64.477** | 64.266 | 64.82 | 0.554 | 0.859% | yes |
| redis.idle.cpuMillicores | 2.336 | 2.625 | 2.503 | **2.503** | 2.336 | 2.625 | 0.289 | 11.546% | yes (by <= 20) |
| redis.loaded.memoryRssMiB | 99.301 | 99.5 | 99.781 | **99.5** | 99.301 | 99.781 | 0.48 | 0.482% | yes |
| redis.loaded.cpuMillicores | 41.868 | 52.811 | 45.449 | **45.449** | 41.868 | 52.811 | 10.943 | 24.078% | yes (by <= 20) |
| mongo.idle.memoryRssMiB | 216.898 | 214.867 | 216.859 | **216.859** | 214.867 | 216.898 | 2.031 | 0.937% | yes |
| mongo.idle.cpuMillicores | 9.409 | 10.112 | 9.736 | **9.736** | 9.409 | 10.112 | 0.703 | 7.221% | yes |
| mongo.loaded.memoryRssMiB | 301.422 | 301.402 | 291.383 | **301.402** | 291.383 | 301.422 | 10.039 | 3.331% | yes |
| mongo.loaded.cpuMillicores | 87.079 | 91.525 | 83.641 | **87.079** | 83.641 | 91.525 | 7.884 | 9.054% | yes |
| prometheus.idle.memoryRssMiB | 110.66 | 110.871 | 109.566 | **110.66** | 109.566 | 110.871 | 1.305 | 1.179% | yes |
| prometheus.idle.cpuMillicores | 4.932 | 5.491 | 4.594 | **4.932** | 4.594 | 5.491 | 0.897 | 18.187% | yes (by <= 20) |
| prometheus.loaded.memoryRssMiB | 153.352 | 154.123 | 164.121 | **154.123** | 153.352 | 164.121 | 10.769 | 6.987% | yes |
| prometheus.loaded.cpuMillicores | 138.209 | 138.603 | 135.273 | **138.209** | 135.273 | 138.603 | 3.33 | 2.409% | yes |
| grafana.idle.memoryRssMiB | 781.941 | 798.074 | 777.984 | **781.941** | 777.984 | 798.074 | 20.09 | 2.569% | yes (by %) |
| grafana.idle.cpuMillicores | 12.612 | 13.725 | 12.367 | **12.612** | 12.367 | 13.725 | 1.358 | 10.768% | yes (by <= 20) |
| grafana.loaded.memoryRssMiB | 849.621 | 835.316 | 837.182 | **837.182** | 835.316 | 849.621 | 14.305 | 1.709% | yes |
| grafana.loaded.cpuMillicores | 217.471 | 203.733 | 189.262 | **203.733** | 189.262 | 217.471 | 28.209 | 13.846% | **no** |
| ollama.idle.memoryRssMiB | 256.859 | 260.473 | 260.043 | **260.043** | 256.859 | 260.473 | 3.614 | 1.39% | yes |
| ollama.idle.cpuMillicores | 0.13 | 0.137 | 0.127 | **0.13** | 0.127 | 0.137 | 0.01 | 7.692% | yes |
| ollama.loaded.memoryRssMiB | 744.068 | 761.535 | 744.355 | **744.355** | 744.068 | 761.535 | 17.467 | 2.347% | yes (by %) |
| ollama.loaded.cpuMillicores | 125.014 | 128.094 | 122.89 | **125.014** | 122.89 | 128.094 | 5.204 | 4.163% | yes |

Grafana loaded CPU fails both parts of the rule: spread 28.209 against 20.373 (10% of the median) and against 20 millicores. The values fall steadily across reps (217.471, 203.733, 189.262). Values are kept at the reducer's 3-decimal precision, because the preregistration states no rounding rule.

## Validity

| Check | r1 | r2 | r3a |
| --- | --- | --- | --- |
| `validity.valid` / problems | true / none | true / none | true / none |
| replacement | none | none | `a` (replacement of r3) |
| stages collected in order | 14 of 14 | 14 of 14 | 14 of 14 |
| timing (settle / window / warm-up / interval) | 300 / 600 / 60 / 1 s | same | same |
| window lengths | 600.005-600.101 s | 600.005-600.100 s | 600.007-600.097 s |
| sample coverage | >= 1.0 | >= 1.0 | >= 1.0 |
| all 14 validity checks true | yes | yes | yes |
| all 8 pin checks true | yes | yes | yes |
| pod restarts inside any window | 0 | 0 | 0 |
| image pod `restartCount` in any `pods-*.jsonl` poll | 0 | 0 | 0 |
| pods not Ready | none | none | none |
| kernel OOM lines | none | none | none |
| load exit codes / failed operations or requests | 0 / 0, all 6 images | 0 / 0, all 6 images | 0 / 0, all 6 images |
| Prometheus active scrape targets | 20 | 20 | 20 |
| max driver CPU over loaded windows (gate < 70%) | 5.42% | 30.574% | 14.657% |
| teardown: namespace and pod cgroup gone / memory returned | 6 of 6 / 6 of 6 | 6 of 6 / 6 of 6 | 6 of 6 / 6 of 6 |

The only non-zero restart counts in the pod polls are the completed `kube-system/helm-install-traefik-*` Jobs (phase `Succeeded`, restart count 2 in r1 and 1 in r2 and r3a), which the pinned reducer excludes as completed install Jobs. Every `cwm-fp-*` image pod was Running, Ready and at restart count 0 in every poll.

## Cross-check

- The pinned `wave2-reduce.py` (SHA-256 `faad814b6a0a26cbbd6f00841f727644007777143e75e222bc853669c8b24148`) was rerun offline on each valid rep's redacted raw directory. All 42 stage files are identical to the archived `reduced/` files. Each `apply.json` differs only in the recorded hashes of 3 redacted files (`controller.log`, `kernel.log`, `prometheus.rendered.yaml`).
- The recomputed image values, stage node values and validity match the collects for all 3 reps (`recomputedReducerAgrees` true in `scores.json`).
- The 3 collects returned separately are byte-identical to the copies in the full bundle and in each apply's runner folder.

## Proposed catalog entries

Proposed from the medians above. The receipt date is left as a placeholder. Adding entries to a catalog is a separate decision; this change adds no catalog entry. `measuredDigest` is the amd64 manifest digest, as in the k8s-footprint-wave1.2 results; the index digest is listed in the versions table above. Postgres memory is summed process Pss.

```json
{
  "kind": "image",
  "repository": "docker.io/library/postgres",
  "measuredDigest": "sha256:d455254c50c665d80688ad9e17f061fcb1ce9c317a213ef8a3816022f10efd81",
  "idle": { "memoryRssMiB": 61.383, "cpuMillicores": 0.969 },
  "loaded": { "memoryRssMiB": 72.765, "cpuMillicores": 76.15 },
  "memoryMetric": "summed process Pss",
  "receiptId": "k8s-footprint-wave2-postgres-<YYYYMMDD>",
  "measuredVersion": "19.0",
  "measuredAt": "<YYYY-MM-DD>"
}
```

```json
{
  "kind": "image",
  "repository": "docker.io/library/redis",
  "measuredDigest": "sha256:2b35f3c18edf60c6c7ba74d3f1515c2bd975b1b7b67222d6f248f63bb123da7a",
  "idle": { "memoryRssMiB": 64.477, "cpuMillicores": 2.503 },
  "loaded": { "memoryRssMiB": 99.5, "cpuMillicores": 45.449 },
  "receiptId": "k8s-footprint-wave2-redis-<YYYYMMDD>",
  "measuredVersion": "8.12.2",
  "measuredAt": "<YYYY-MM-DD>"
}
```

```json
{
  "kind": "image",
  "repository": "docker.io/library/mongo",
  "measuredDigest": "sha256:d1abe5d5fdd87e8f4b69dc66cc7f969d56dc723de91cb17bb5a56ab428f06dd8",
  "idle": { "memoryRssMiB": 216.859, "cpuMillicores": 9.736 },
  "loaded": { "memoryRssMiB": 301.402, "cpuMillicores": 87.079 },
  "receiptId": "k8s-footprint-wave2-mongo-<YYYYMMDD>",
  "measuredVersion": "9.0.9",
  "measuredAt": "<YYYY-MM-DD>"
}
```

```json
{
  "kind": "image",
  "repository": "docker.io/prom/prometheus",
  "measuredDigest": "sha256:d186bac2228c7c13e8e5f882c19239eaea083061282dc8e9586450fcea049bc9",
  "idle": { "memoryRssMiB": 110.66, "cpuMillicores": 4.932 },
  "loaded": { "memoryRssMiB": 154.123, "cpuMillicores": 138.209 },
  "receiptId": "k8s-footprint-wave2-prometheus-<YYYYMMDD>",
  "measuredVersion": "v3.17.0",
  "measuredAt": "<YYYY-MM-DD>"
}
```

```json
{
  "kind": "image",
  "repository": "docker.io/ollama/ollama",
  "measuredDigest": "sha256:e9bc8a42cd42adeb2b53c7d8d0da89044b8f70e4a77980a6cf8093d0f61a96d0",
  "model": "qwen2.5:0.5b",
  "modelManifestDigest": "sha256:a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67",
  "idle": { "memoryRssMiB": 260.043, "cpuMillicores": 0.13 },
  "loaded": { "memoryRssMiB": 744.355, "cpuMillicores": 125.014 },
  "receiptId": "k8s-footprint-wave2-ollama-<YYYYMMDD>",
  "measuredVersion": "0.40.26",
  "measuredAt": "<YYYY-MM-DD>"
}
```

Ollama idle is the server with the model on disk and not loaded; the loaded value includes the loaded model. Grafana is not proposed: its measured medians are idle 781.941 MiB / 12.612 millicores and loaded 837.182 MiB / 203.733 millicores, published here as measured.

## Deviations and notes

1. **r3 cut off and replaced by r3a.** `k8s-footprint-wave2-r3-std2-20261230` started at 2026-12-30 02:18:03Z (2026-12-29 21:18 ET). A runner workspace restart cut off the controller between 04:17:31Z and 04:18:33Z (2026-12-29 23:17 ET), during the `prometheus-idle` settle; the cause of the restart is unknown. The node later failed with "load-started-prometheus marker was not created before the wait deadline" (04:57:35Z), because the controller that creates that marker was gone. The runner paused, and the VMs stayed up until the destroy was approved; they were destroyed and cleanup verified at 13:47Z (08:47 ET). The apply is recorded as invalid because of a runner fault and is not scored. The preregistration treats runner-side faults as invalid reps and replaces the whole apply, so the replacement `k8s-footprint-wave2-r3-std2a-20261230` (suffix `a`, the first replacement of r3) started at 13:47:32Z and is valid. No stage was re-run on the cut-off apply and no stage is pooled across applies. The cut-off apply's logs and partial raw data are kept under `runner/applies/k8s-footprint-wave2-r3-std2-20261230/`.
2. **Order and gate.** The applies ran r1, r2, r3, r3a, as preregistered, with destroy and verified cleanup between applies. The one-time verification gate ran on r1 and passed (`runner/applies/k8s-footprint-wave2-r1-std2-20261229/verification-gate.txt`: collect, stages, timing, bareOsFirst, files, images and model all true).
3. **Postgres memory metric.** Postgres memory is summed process Pss, as preregistered, because its processes share `shared_buffers`. For comparison, summed Rss was about 117-119 MiB idle and 288-289 MiB loaded, against Pss of about 61 MiB idle and 73 MiB loaded.
4. **Node CPU in r3a (informational).** In r3a the node CPU in `redis-loaded` was 623.363 millicores (r1 299.582, r2 358.421) and in `mongo-loaded` 280.146 millicores (r1 454.95, r2 462.551). The image container CPU values for those windows are within the spread rules, and node values are not catalog quantities.
5. **Receipt date (open).** The preregistration gives receipt ids `k8s-footprint-wave2-<image>-<YYYYMMDD>` without defining the date: r1 and r2 started on 2026-12-29 UTC and r3a on 2026-12-30 UTC; the campaign completed at 2026-12-30 17:17Z (12:17 ET).
6. The topology records `"campaign": "plan-review"`. This is a Terraform label and has no measurement effect.
7. **Spend.** Cost is not scored. The runner's estimate for the four applies is about $3.33 (43.9 VM-hours), against the $25 soft cap. The billing export is partial (usage through 2026-12-30 08:00Z): r1 $0.46, r2 $0.46, r3 $0.49, r3a not yet exported.

## Redaction

- The privacy scan (`redaction_scan.sh`, which also searches gzip and tar.gz contents) finds no GCP project id, service-account or other email, IPv4 address, SSH key, billing account id or billing table name. `projects/REDACTED` appears throughout; the only unredacted `projects/` path is `projects/rocky-linux-cloud`, the public Rocky Linux image project. The only 12+ digit numbers are kernel `max_idle_ns` values. Every JSON and JSONL file parses, including the gzip-compressed JSONL files.
- The full bundle as returned by the runner contained the runner's git remote host name, which names where the runner workspace is hosted, in `out/k8s-footprint-wave2-01-pin.txt` (2 lines), and a truncated host name after `runner@` on the SSH key fingerprint lines of two cut-off r3 logs. In the committed copy those host names are replaced: the remote URL now reads `https://github.com/canvascloudai/cwm-bench.git`, and the `runner@` host name is `REDACTED`. The committed full bundle is therefore the sanitized copy named above, not byte-identical to the runner's bundle; apart from those lines its contents and file listing are identical. The extracted `runner/` files carry the same replacements.
- 9 raw files differ from the `rawFiles.sha256` recorded in the collects: `controller.log`, `kernel.log` and `prometheus.rendered.yaml` for each valid rep. These are exactly the files that contain `REDACTED`. The measurement files (`samples-*.jsonl`, `pods-*.jsonl`, driver CPU, load files) match their recorded hashes. The unredacted originals are kept privately as evidence.
- `samples-*.jsonl` and `pods-*.jsonl` under `raw/` are committed gzip-compressed (`gzip -n`) to keep the repository small; their decompressed bytes are identical to the redacted archive. The partial r3 files under `runner/` are committed uncompressed.

## Files

- `RESULTS.md`: this report.
- `scores.json`: scorer output, with per-rep values, the 24 quantities with spread checks, and the proposed entries.
- `measured.csv`: stage values, image values, medians and spreads.
- `score.py`: the offline scorer.
- `collects/`: the 3 redacted collect JSONs of the valid reps, as returned.
- `raw/`: the redacted raw files of the 3 valid applies (controller and kernel logs, 1 Hz samples and pod polls, driver CPU, load output, rendered manifests, stage timings, and the reducer's `reduced/` outputs), laid out as `<apply id>/<apply id>-k8s-footprint-wave2/`.
- `adapter-state/`: the redacted adapter state (`driverIp` is `REDACTED`).
- `runner/`: the runner's decision log, report, pre-checks, per-apply apply/destroy/cleanup logs, the verification gate on r1, the cut-off r3 evidence, cleanup checks, recorded raw hashes and the runner's redaction scan, as extracted from the redacted bundle (with the host-name replacements above).
- `archives/`: the redacted collects bundle as returned, byte-identical, and the sanitized copy of the full redacted bundle (SHA-256 values above).
- `redaction_scan.sh`: privacy and JSON-parse scan of this directory.
- `SHA256SUMS`: SHA-256 of every other file in this directory.

Reproduce:

```bash
R=typical/k8s-footprint-wave2/results/measurement-20261230
python3 $R/score.py /tmp/k8s-footprint-wave2-scores.json /tmp/k8s-footprint-wave2-measured.csv
cmp /tmp/k8s-footprint-wave2-scores.json $R/scores.json
cmp /tmp/k8s-footprint-wave2-measured.csv $R/measured.csv

bash $R/redaction_scan.sh $R
(cd $R && sha256sum -c SHA256SUMS)
```

## Cleanup

All 4 applies were destroyed, each with verified cleanup. The final cleanup check found no instances, networks, disks or firewall rules; it lists only 14 older reserved internal address ranges from the November `gcp-fit-v1` and `gcp-holdout-v1` campaigns, which are not K3s resources and were left untouched. The 24-hour read-only sweep is due 2026-12-31 12:18 ET (17:17:46Z).

This change does not edit `PIN.md`, `PREREGISTRATION.md` or any measurement code.
