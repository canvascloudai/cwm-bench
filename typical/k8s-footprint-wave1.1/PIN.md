# k8s-footprint-wave1.1 measurement pin

Status: **pinned (PR #110 merged)**

- Campaign version: `k8s-footprint-wave1.1` (supersedes `k8s-footprint-wave1`, pin `03045fa33b778162096186f1c726b7bf57a3a0b6`)
- Pinned measurement commit SHA: `077819390091169cd603cd73e52fc80498f30785` (merge commit of pull request #110)
- Adapter version: `1.17.0`
- Scenario key: `k8s-footprint-wave1` (adapter split `measurement`)
- Apply ids: `k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD`
- Terraform module: `terraform/gcp-k3s` with `footprint_mode = true`
- Preregistration: `typical/k8s-footprint-wave1.1/PREREGISTRATION.md`

## Pinned artifacts (SHA-256, computed from the pinned commit)

| Artifact | SHA-256 |
| --- | --- |
| `footprint-k8s-wave1/manifests/argocd-v3.6.7-install.yaml` | `d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04` |
| `footprint-k8s-wave1/manifests/litellm.yaml.tftpl` | `820f484d98471eaac6bdaab37f2d06f2a1185b343f7b31747a3b9f8c98ae34da` |
| `footprint-k8s-wave1/driver/stub-upstream.py` | `45fb39ddc2a0cf6509a24183faebc95f5382b30627161a335593d5932c67aaf0` |
| `footprint-k8s-wave1/driver/litellm-loaded.js` | `ff0c9b715172d0087d3983a46331b9a32c9a1628bbdb58ed8c2cb1f66140beca` |
| `footprint-k8s-wave1/driver/driver-cpu-sampler.py` | `d5010ed060de80c2f075c1777cbfb5c7f5a564fadcd65afa7690008bbc37181c` |
| `footprint-k8s-wave1/node/footprint-sampler.py` | `5b3eab2d7e71b75f904a7333d6fac6193c040fd768a23f920d42ff404ddd5af3` |
| `footprint-k8s-wave1/node/footprint-controller.py` | `f355ce6ef492b806f18410d15e9791ab15b0a92eae3754869fdc23621e1eef99` |
| `footprint-k8s-wave1/node/footprint-reduce.py` | `481211604daecde04b8bcbb123db2e93f3d339790fa5a8a41117e843ae911955` |
| `terraform/gcp-k3s/userdata/node-footprint.sh.tftpl` | `81508a367c652ce2d14b54d535e859b70cef3596cfd88028590b72f69ef97661` |
| `scripts/lib/adapter/footprint.mjs` | `0f96f55ef498ec6167b25cc9b9f7c19d3644e4a41e4f885bacd69cc2dd4685ff` |
| `scripts/lib/adapter/footprint_remote.py` | `921bbd03c1e9ed10d919ec3cda8422919a0ccf4e4c7092d4e1f72ef0489c3b29` |
| K3s `v1.37.3+k3s1` `install.sh` (fetched by the controller from the release tag) | `ed01f89fd977bf20ac1516bbebf8370bf3ddbaa55dac8aba610956a4c78cc00b` |

## Pinned versions and image digests

- K3s: `v1.37.3+k3s1`
- Argo CD: `v3.6.7`, default `install.yaml` (manifest sha256 above)
- LiteLLM: `v1.115.1`, image `docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110`
  - index digest: `sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110`
  - amd64 manifest digest: `sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9`
  - containerd may record either digest as the pod's image id; the controller accepts either.
- k6: `v0.54.0`

The VMs fetch the pinned commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA` = `077819390091169cd603cd73e52fc80498f30785`. The bare-OS ready gate checks that `FOOTPRINT_READY.json` `gitSha` equals this commit.

Any change to measurement code after this pin is a new campaign version with a new pin. Never pool measurements from different pins.

No paid apply is allowed until this preregistration and `PIN.md` are merged on `main` and a separate paid go is given.
