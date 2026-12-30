# LiteLLM v1.116.0 version refresh record

Status: **preregistered; waiting for the harness pull request #117 to merge**

- Protocol: [`../../PROTOCOL.md`](../../PROTOCOL.md) (standing k8s-footprint version refresh preregistration)
- Target: `litellm` image, `docker.io/litellm/litellm`
- Tag: `v1.116.0`
- Index digest: `sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31`
- linux/amd64 manifest digest: `sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3`
- Image reference deployed: `docker.io/litellm/litellm:v1.116.0@sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31`
- Release date: 2026-12-29 (GitHub release `v1.116.0` published 2026-12-29 23:57:19 UTC, 6:57 PM Eastern)
- Scenario key: `k8s-footprint-litellm-refresh` (adapter `1.19.0`)
- Apply ids: `k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD`
- Inputs: `CWM_LITELLM_VERSION=v1.116.0`, `CWM_LITELLM_INDEX_DIGEST=sha256:3da50b8ad7c69c7188b1da1bde3c42f0b60d87abdf4d931a374e916dfc041c31`, `CWM_LITELLM_AMD64_DIGEST=sha256:afa959225e1c24d7a097649f98f4534038826a63bba161948be6091056867db3`
- Baseline for drift: LiteLLM `v1.115.1` from `k8s-footprint-wave1.2` (index `sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110`, amd64 `sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9`), 3-rep medians idle 878.637 MiB RSS / 2.020 mCPU, loaded 902.434 MiB RSS / 322.022 mCPU.

## Measurement pin

- Pinned measurement commit SHA: `<MEASUREMENT_PIN>` (**PLACEHOLDER**: replace with the merge commit of harness pull request #117 before this pull request is merged)
- The VMs fetch the pinned commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA`.

## How v1.116.0 was confirmed as the newest stable release

Checked on 2026-12-30:

- GitHub releases of `BerriAI/litellm`: `v1.116.0` is published with `prerelease: false`. The only newer release is `v1.117.0-rc.1` (`prerelease: true`). The `releases/latest` endpoint returns `v1.116.0`. The `v1.108.x` releases marked LTS are an older maintenance line.
- Docker Hub `litellm/litellm`: `v1.116.0`, `1.116.0`, `latest` and `main-stable` all resolve to index `sha256:3da50b8a...1c31`. The registry returned `application/vnd.oci.image.index.v1+json` with that `docker-content-digest`, and the index lists the linux/amd64 manifest `sha256:afa95922...7db3`.

## Configuration compatibility with the wave 1.2 manifest

Checked by comparing the two published images and sources, not by running `v1.116.0` on a cluster:

- The image entrypoint `/app/docker-entrypoint.sh`, the run user (`65532`), the exposed ports and the image environment are identical between `v1.115.1` and `v1.116.0`, except `LITELLM_RELEASE_TAG`.
- The master-key boot check (`litellm/proxy/auth/master_key_boot_check.py`) still defines `LITELLM_DANGEROUSLY_PERMIT_WEAK_OR_UNSET_MASTER_KEY` and still allows startup without a master key when it is on. The only difference is an added `LITELLM_MIGRATE_FROM_SALT_KEY` constant.
- `/health/liveliness`, used by the readiness probe and the controller check, is still present.
- The `v1.116.0` release notes list breaking changes (`!`) in the Terraform provider, spend accounting, MCP hub mode, the retired Assistants API, Supabase logging, cost calculation, Vertex AI embeddings, `/model/update`, the UI and experimental flags. None of them touches the proxy config keys, `--config`/`--port` arguments, environment variables or health path used by the wave 1.2 manifest.

The first real start of `v1.116.0` happens in `r1`. If it does not become ready with the unchanged manifest, the gate or the stage fails and the refresh pauses and reports, as the protocol says.

## Pinned artifacts (SHA-256, computed from harness commit `af06166ec653b624598aa5dc31244a62ebf47904`, the head of pull request #117)

| Artifact | SHA-256 |
| --- | --- |
| `footprint-k8s-litellm-refresh/node/refresh-controller.py` | `fd5cb41926690489331972ad404253b512fd95ca44e846478ceaf94c7d40b7c8` |
| `footprint-k8s-litellm-refresh/README.md` | `b72b66ab191b5a2890b4f40d05144b7eafdc32894cdbddb33a327dc2d410b05b` |
| `scripts/lib/adapter/footprint-refresh.mjs` | `7a75fc923f6bed82fb2219c53b007f052b59fab755fecac37d65009d8faa76ba` |
| `scripts/lib/adapter/footprint_refresh_remote.py` | `e35a681185553755490fc529a8479a46ab9c8690b541f89e55a7efdbc4ad4ebd` |
| `footprint-k8s-wave1/node/footprint-controller.py` (reused unchanged) | `35caf6ee996d2116799ef9ed9f170fc93d89e9506280c17810109529d48dc797` |
| `footprint-k8s-wave1/node/footprint-sampler.py` (reused unchanged) | `5b3eab2d7e71b75f904a7333d6fac6193c040fd768a23f920d42ff404ddd5af3` |
| `footprint-k8s-wave1/node/footprint-reduce.py` (reused unchanged) | `b7803dce9962658de825bebe232920ce96b7150bc4ae5144e653415905135c25` |
| `footprint-k8s-wave1/manifests/litellm.yaml.tftpl` (reused unchanged) | `820bebc238832a5a8605b09e3d8aeab7fac5f985fac3edbe1eabcf9a14b490d7` |
| `footprint-k8s-wave1/manifests/argocd-v3.6.7-install.yaml` (reused unchanged) | `d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04` |
| `footprint-k8s-wave1/driver/stub-upstream.py` (reused unchanged) | `45fb39ddc2a0cf6509a24183faebc95f5382b30627161a335593d5932c67aaf0` |
| `footprint-k8s-wave1/driver/litellm-loaded.js` (reused unchanged) | `ff0c9b715172d0087d3983a46331b9a32c9a1628bbdb58ed8c2cb1f66140beca` |
| `footprint-k8s-wave1/driver/driver-cpu-sampler.py` (reused unchanged) | `d5010ed060de80c2f075c1777cbfb5c7f5a564fadcd65afa7690008bbc37181c` |
| `scripts/lib/adapter/footprint.mjs` (wave 1, unchanged) | `a52aca0d6409c6962ec75c18815ead939c7e419359378519d878f7b3d087c62b` |
| `scripts/lib/adapter/footprint_remote.py` (wave 1, unchanged) | `74c918f8b70b8605702d15c9c3eef6364338ef679a648f03fd8aa36038d099cd` |
| `terraform/gcp-k3s/userdata/node-footprint.sh.tftpl` (unchanged) | `81508a367c652ce2d14b54d535e859b70cef3596cfd88028590b72f69ef97661` |
| `terraform/gcp-k3s/userdata/driver.sh.tftpl` (unchanged) | `b1e7f4066240becff33c2657bb7a5d4f836ea504dd2499bcbb1ef19a38b27d8d` |
| `terraform/gcp-k3s/locals.tf` (unchanged) | `a1338f1c38f3f911d2710852a16d81cf7f9f876dbaf741ebbed17ba2b6476902` |
| `terraform/gcp-k3s/network.tf` (unchanged) | `4deb9642d086971068a01574c19e74a6b42c2e68f421cc9e4c8b3067d2f8ca9d` |
| K3s `v1.37.3+k3s1` `install.sh` | `ed01f89fd977bf20ac1516bbebf8370bf3ddbaa55dac8aba610956a4c78cc00b` |

The merge commit of pull request #117 must contain these files unchanged. If the harness changes before merge, this record must be updated before it is merged.

No paid apply is allowed until this record and the protocol are merged on `main`, pull request #117 is merged, and a separate paid go is given.
