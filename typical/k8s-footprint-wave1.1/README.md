# k8s-footprint-wave1.1

Preregistration for the `k8s-footprint-wave1.1` runtime footprint **measurement / fit** campaign on single-node GCP `e2-standard-2` K3s. It is the new campaign version of `k8s-footprint-wave1` after the measurement-code fix in pull request #110, and it supersedes `k8s-footprint-wave1`. It is not a blind holdout and has no frozen predictions.

- [`PREREGISTRATION.md`](PREREGISTRATION.md): why `k8s-footprint-wave1.1` exists (the `k8s-footprint-wave1` pause after two deterministic `install_k3s` failures, 0 valid collects, replacement counts reset to 0), topology, the five stages (`bare-os`, `stock-k3s`, `argo-cd`, `litellm-idle`, `litellm-loaded`), frozen definitions, catalog quantities, the 3-rep median and spread rule, apply ids, the one-time verification gate on `r1`, validity, replacement and stop rules, redaction, spend and cleanup.
- [`PIN.md`](PIN.md): the measurement pin `077819390091169cd603cd73e52fc80498f30785` (pull request #110 merge commit), adapter `1.17.0`, scenario key `k8s-footprint-wave1` (unchanged), and the pinned artifact SHA-256s and image digests.

The measurement harness is in [`../../footprint-k8s-wave1/`](../../footprint-k8s-wave1/README.md) and runs on `terraform/gcp-k3s` with `footprint_mode = true`. Results are added under `results/` after the campaign.
