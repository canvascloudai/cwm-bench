# k8s-footprint-wave2

Preregistration for the `k8s-footprint-wave2` runtime footprint **measurement / fit** campaign on single-node GCP `e2-standard-2` K3s. It measures idle and loaded memory and CPU for six container images (postgres 19.0, redis 8.12.2, mongo 9.0.9, prometheus v3.17.0, grafana 13.4.1, ollama 0.40.26 with `qwen2.5:0.5b`), one image at a time. It is a new campaign and does not supersede the `k8s-footprint-wave1` campaigns. It is not a blind holdout and has no frozen predictions.

- [`PREREGISTRATION.md`](PREREGISTRATION.md): topology, the 14 stages (`bare-os`, `stock-k3s`, then idle and loaded for each of the six images), image configuration, load profiles, frozen definitions (summed process Rss; summed process Pss for postgres), catalog quantities, the 3-rep median and spread rule with per-image independence, apply ids, the one-time verification gate on `r1`, validity, replacement and stop rules, redaction, spend and cleanup, and the disclosure of one unscored short-timing rehearsal that is not pooled.
- [`PIN.md`](PIN.md): the measurement pin `24dcbc8a9718792fa92b846704cf3bdac8cae4c8` (pull request #115 merge commit), adapter `1.18.0`, scenario key `k8s-footprint-wave2`, and the pinned artifact SHA-256s, image digests and Ollama model digests.

The measurement harness is in [`../../footprint-k8s-wave2/`](../../footprint-k8s-wave2/README.md) and runs on `terraform/gcp-k3s` with `footprint_mode = true`.
