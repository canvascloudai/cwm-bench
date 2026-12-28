# k8s-footprint-wave1

Preregistration for the `k8s-footprint-wave1` runtime footprint **measurement / fit** campaign on single-node GCP `e2-standard-2` K3s. It is not a blind holdout and has no frozen predictions.

- [`PREREGISTRATION.md`](PREREGISTRATION.md): topology, the five stages (`bare-os`, `stock-k3s`, `argo-cd`, `litellm-idle`, `litellm-loaded`), frozen definitions, catalog quantities, the 3-rep median and spread rule, apply ids, the one-time verification gate on `r1`, validity, replacement and stop rules, redaction, spend and cleanup.
- [`PIN.md`](PIN.md): the measurement pin `03045fa33b778162096186f1c726b7bf57a3a0b6` (pull request #108 merge commit), adapter `1.17.0`, scenario key `k8s-footprint-wave1`, and the pinned artifact SHA-256s and image digests.

The measurement harness is in [`../../footprint-k8s-wave1/`](../../footprint-k8s-wave1/README.md) and runs on `terraform/gcp-k3s` with `footprint_mode = true`. Results are added under `results/` after the campaign.

## Superseded by k8s-footprint-wave1.1

`k8s-footprint-wave1` ran under measurement pin `03045fa33b778162096186f1c726b7bf57a3a0b6` and paused after two consecutive deterministic `install_k3s` failures (`r1-std2`, `r1-std2a`: `nodes "cwm-k3s-node" not found`), with 0 valid collects. Both applies were destroyed and cleanup was verified clean; estimated spend was about $0.11. Pull request #110 fixed the readiness race. The new campaign version [`k8s-footprint-wave1.1`](../k8s-footprint-wave1.1/README.md) is pinned at `077819390091169cd603cd73e52fc80498f30785` (pull request #110 merge commit) and starts fresh with replacement counts reset to 0. This directory stays on record unchanged apart from this note.
