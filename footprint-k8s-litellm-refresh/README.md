# footprint-k8s-litellm-refresh

Measurement harness for the standing **k8s-footprint version refresh** protocol
(`typical/k8s-footprint-version-refresh/`), first used for LiteLLM. It runs the
unchanged `k8s-footprint-wave1` protocol (five stages `bare-os`, `stock-k3s`,
`argo-cd`, `litellm-idle`, `litellm-loaded`; 300 s settle, 600 s window at
1 Hz, 60 s loaded warm-up; the same 10 requests/s k6 load against the driver
stub) with the LiteLLM image supplied as an input.

| File | Role |
| --- | --- |
| `node/refresh-controller.py` | Loads `footprint-k8s-wave1/node/footprint-controller.py` by path, validates the LiteLLM input, writes `litellm.template.rendered.yaml` (the wave 1 LiteLLM template with only the image reference replaced by `docker.io/litellm/litellm:<version>@<index digest>`) and points the wave 1 controller at it and at the input pins. The wave 1 digest pin check then accepts the pod image id only if it contains the input index digest or the input amd64 digest. Records the input under `litellmRefresh` in `stages.json`. |

Adapter key: `k8s-footprint-litellm-refresh` (adapter 1.19.0,
`scripts/lib/adapter/footprint-refresh.mjs` and
`scripts/lib/adapter/footprint_refresh_remote.py`).

Inputs (environment of `run` and `collect`):

- `CWM_LITELLM_VERSION`: a stable LiteLLM tag: `vX.Y.Z`, `X.Y.Z`, or the older
  `vX.Y.Z-stable`, `vX.Y.Z-stable.N`, `vX.Y.Z-stable.patch.N`. Pre-releases
  (`-rc.N`, `-dev.N`), `nightly`, `latest` and `main-*` aliases are refused
  (`LITELLM_INPUT_INVALID`).
- `CWM_LITELLM_INDEX_DIGEST`: `sha256:` index digest of that tag.
- `CWM_LITELLM_AMD64_DIGEST`: `sha256:` linux/amd64 manifest digest of that tag
  (containerd may record either digest as the pod image id).

Apply ids: `k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD`. The longer
`k8s-footprint-litellm-refresh-...` form is 46 characters and exceeds the
44-character `test_id` limit of `terraform/gcp-k3s`.

Reused unchanged from `footprint-k8s-wave1/`: the stage controller, sampler,
reducer, LiteLLM manifest template, driver stub, k6 script and driver CPU
sampler. Reused unchanged from `scripts/lib/adapter/`: `footprint.mjs` and
`footprint_remote.py` (the wave 1 key `k8s-footprint-wave1` keeps its
hard-coded LiteLLM `v1.115.1` pins). `terraform/gcp-k3s` is unchanged; a
refresh apply id is labelled `campaign=plan-review` by Terraform because its
footprint label rule names only wave 1 and wave 2, which does not affect the
measurement or the cleanup sweep (which selects by `test_id`).

At collect, the adapter marks the collect invalid unless the LiteLLM input is
the one the run started with and `stages.json`, the rendered manifest and the
recorded pod image id match it (`litellmInputChecks`).
