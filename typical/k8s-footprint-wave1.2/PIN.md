# k8s-footprint-wave1.2 measurement pin

Status: **pinned (PR #112 merged)**

- Campaign version: `k8s-footprint-wave1.2` (supersedes `k8s-footprint-wave1.1`, pin `077819390091169cd603cd73e52fc80498f30785`, and `k8s-footprint-wave1`, pin `03045fa33b778162096186f1c726b7bf57a3a0b6`)
- Pinned measurement commit SHA: `2f9d23611fc4ce40334bb94ccc79f86b432be957` (merge commit of pull request #112)
- Adapter version: `1.17.0`
- Scenario key: `k8s-footprint-wave1` (adapter split `measurement`)
- Apply ids: `k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD`
- Terraform module: `terraform/gcp-k3s` with `footprint_mode = true`
- Preregistration: `typical/k8s-footprint-wave1.2/PREREGISTRATION.md`

## Pinned artifacts (SHA-256, computed from the pinned commit)

| Artifact | SHA-256 |
| --- | --- |
| `footprint-k8s-wave1/manifests/argocd-v3.6.7-install.yaml` | `d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04` |
| `footprint-k8s-wave1/manifests/litellm.yaml.tftpl` | `820bebc238832a5a8605b09e3d8aeab7fac5f985fac3edbe1eabcf9a14b490d7` |
| `footprint-k8s-wave1/driver/stub-upstream.py` | `45fb39ddc2a0cf6509a24183faebc95f5382b30627161a335593d5932c67aaf0` |
| `footprint-k8s-wave1/driver/litellm-loaded.js` | `ff0c9b715172d0087d3983a46331b9a32c9a1628bbdb58ed8c2cb1f66140beca` |
| `footprint-k8s-wave1/driver/driver-cpu-sampler.py` | `d5010ed060de80c2f075c1777cbfb5c7f5a564fadcd65afa7690008bbc37181c` |
| `footprint-k8s-wave1/node/footprint-sampler.py` | `5b3eab2d7e71b75f904a7333d6fac6193c040fd768a23f920d42ff404ddd5af3` |
| `footprint-k8s-wave1/node/footprint-controller.py` | `35caf6ee996d2116799ef9ed9f170fc93d89e9506280c17810109529d48dc797` |
| `footprint-k8s-wave1/node/footprint-reduce.py` | `b7803dce9962658de825bebe232920ce96b7150bc4ae5144e653415905135c25` |
| `terraform/gcp-k3s/userdata/node-footprint.sh.tftpl` | `81508a367c652ce2d14b54d535e859b70cef3596cfd88028590b72f69ef97661` |
| `scripts/lib/adapter/footprint.mjs` | `a52aca0d6409c6962ec75c18815ead939c7e419359378519d878f7b3d087c62b` |
| `scripts/lib/adapter/footprint_remote.py` | `74c918f8b70b8605702d15c9c3eef6364338ef679a648f03fd8aa36038d099cd` |
| K3s `v1.37.3+k3s1` `install.sh` (fetched by the controller from the release tag) | `ed01f89fd977bf20ac1516bbebf8370bf3ddbaa55dac8aba610956a4c78cc00b` |

## Pinned versions and image digests

- K3s: `v1.37.3+k3s1`
- Argo CD: `v3.6.7`, default `install.yaml` (manifest sha256 above)
- LiteLLM: `v1.115.1`, image `docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110`
  - index digest: `sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110`
  - amd64 manifest digest: `sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9`
  - containerd may record either digest as the pod's image id; the controller accepts either.
- k6: `v0.54.0`

The VMs fetch the pinned commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA` = `2f9d23611fc4ce40334bb94ccc79f86b432be957`. The bare-OS ready gate checks that `FOOTPRINT_READY.json` `gitSha` equals this commit.

Any change to measurement code after this pin is a new campaign version with a new pin. Never pool measurements from different pins.

No paid apply is allowed until this preregistration and `PIN.md` are merged on `main` and a separate paid go is given.
