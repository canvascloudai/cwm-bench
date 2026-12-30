# k8s-footprint version refresh

Standing preregistration for re-measuring a runtime footprint catalog target at a newer stable release, changing only that target's image.

- [`PROTOCOL.md`](PROTOCOL.md): fixed protocol (the `k8s-footprint-wave1.2` protocol), the only variable (LiteLLM tag and digest), validity, aggregation, receipt readiness, the version-range rule, how each refresh is recorded, runner faults, redaction, spend and cleanup.
- [`litellm/v1.116.0/PIN.md`](litellm/v1.116.0/PIN.md): the first refresh record, LiteLLM `v1.116.0`.

The harness is in [`../../footprint-k8s-litellm-refresh/`](../../footprint-k8s-litellm-refresh/README.md) (scenario key `k8s-footprint-litellm-refresh`, adapter 1.19.0). The baseline is [`../k8s-footprint-wave1.2/`](../k8s-footprint-wave1.2/README.md).
