# k8s-footprint-wave2 measurement pin

Status: **pinned (PR #115 merged)**

- Campaign: `k8s-footprint-wave2` (a new campaign; it does not supersede `k8s-footprint-wave1`, `k8s-footprint-wave1.1` or `k8s-footprint-wave1.2`)
- Pinned measurement commit SHA: `24dcbc8a9718792fa92b846704cf3bdac8cae4c8` (merge commit of pull request #115)
- Adapter version: `1.18.0`
- Scenario key: `k8s-footprint-wave2` (adapter split `measurement`)
- Apply ids: `k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD`
- Terraform module: `terraform/gcp-k3s` with `footprint_mode = true`
- Preregistration: `typical/k8s-footprint-wave2/PREREGISTRATION.md`

## Pinned artifacts (SHA-256, computed from the pinned commit)

| Artifact | SHA-256 |
| --- | --- |
| `footprint-k8s-wave2/driver/db-load.py` | `1d48a2941b1c8c4b4d192811fd57cdaa28e0b4a7c6d276d57472a950a356084c` |
| `footprint-k8s-wave2/driver/http-load.js` | `7f40840bc04e8da116a8bd0c8e6248df46b43ffd50daacc7d72c966ceb5539ff` |
| `footprint-k8s-wave2/driver/metrics-exporter.py` | `3a4924d435d4a14d981a01fc30e434c5558541ef2f44bcf499f1719f53aa56b8` |
| `footprint-k8s-wave2/images.json` | `e603270d28d2aa54f85e8702a0ad275259953d9c8e389e333edcfaad8beb7a12` |
| `footprint-k8s-wave2/manifests/grafana.yaml` | `14581fdfd89a62dce7a334372ea45e2f6912c5fede339092aea2be47505a2aa8` |
| `footprint-k8s-wave2/manifests/mongo.yaml` | `33cb4fe8c5baaedb972b2a28dbf1cf720dfd8dc12f55a598883c7eea767f6c0f` |
| `footprint-k8s-wave2/manifests/ollama-qwen2.5-0.5b.manifest.json` | `a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67` |
| `footprint-k8s-wave2/manifests/ollama.yaml` | `32c467f2ed41ad9de000f218360f810a90b7aeaf07c777c2063f8ca533293078` |
| `footprint-k8s-wave2/manifests/postgres.yaml` | `1835c4dc59c05312ef3eaaddd968aa6ef496c347723594fc90050b9bcd920d64` |
| `footprint-k8s-wave2/manifests/prometheus.yaml` | `1d392f041e1a81a177745d8f1489a7a859d85366bd514eb5487d6ab0c1f8cfff` |
| `footprint-k8s-wave2/manifests/redis.yaml` | `d78fb9556d466cd1b3ace75c7a0ba050da251df4fe90fd8e4d9317bc4a1f994b` |
| `footprint-k8s-wave2/node/wave1.py` | `161b0c38c431dc3f447898e7d64e95f29eb48be2900fc045c2bfb3335f7eacad` |
| `footprint-k8s-wave2/node/wave2-controller.py` | `4b80885a04bce148740cb9539f4d877ed5238bd05dd057034e5d051a1b0fab38` |
| `footprint-k8s-wave2/node/wave2-reduce.py` | `faad814b6a0a26cbbd6f00841f727644007777143e75e222bc853669c8b24148` |
| `footprint-k8s-wave2/node/wave2-sampler.py` | `047f826259719adc1f3f6bcf564f6635bf05f3316478b8db1bb4f55400d2fe95` |
| `scripts/lib/adapter/footprint-wave2.mjs` | `e08819786d5d5dd0676aa380d88f767d62219a0d717416574f551a32ec58bab9` |
| `scripts/lib/adapter/footprint_wave2_remote.py` | `1d256837796b7db6883e3fdf98e634b6d1d5fd025913f64460a062ab1c4ad4e2` |
| `footprint-k8s-wave1/node/footprint-sampler.py` (reused unchanged) | `5b3eab2d7e71b75f904a7333d6fac6193c040fd768a23f920d42ff404ddd5af3` |
| `footprint-k8s-wave1/node/footprint-controller.py` (reused unchanged) | `35caf6ee996d2116799ef9ed9f170fc93d89e9506280c17810109529d48dc797` |
| `footprint-k8s-wave1/node/footprint-reduce.py` (reused unchanged) | `b7803dce9962658de825bebe232920ce96b7150bc4ae5144e653415905135c25` |
| `footprint-k8s-wave1/driver/driver-cpu-sampler.py` (reused unchanged) | `d5010ed060de80c2f075c1777cbfb5c7f5a564fadcd65afa7690008bbc37181c` |
| `scripts/lib/adapter/footprint.mjs` (reused unchanged) | `a52aca0d6409c6962ec75c18815ead939c7e419359378519d878f7b3d087c62b` |
| `terraform/gcp-k3s/userdata/node-footprint.sh.tftpl` | `81508a367c652ce2d14b54d535e859b70cef3596cfd88028590b72f69ef97661` |
| `terraform/gcp-k3s/userdata/driver.sh.tftpl` | `b1e7f4066240becff33c2657bb7a5d4f836ea504dd2499bcbb1ef19a38b27d8d` |
| `terraform/gcp-k3s/locals.tf` | `a1338f1c38f3f911d2710852a16d81cf7f9f876dbaf741ebbed17ba2b6476902` |
| `terraform/gcp-k3s/network.tf` | `4deb9642d086971068a01574c19e74a6b42c2e68f421cc9e4c8b3067d2f8ca9d` |
| K3s `v1.37.3+k3s1` `install.sh` (fetched by the controller from the release tag) | `ed01f89fd977bf20ac1516bbebf8370bf3ddbaa55dac8aba610956a4c78cc00b` |

## Pinned versions and image digests

Images are pulled and run by index digest (`<repository>@<index digest>`). Containerd may record either the index digest or the amd64 manifest digest as the pod's image id; the controller accepts either (`<image>Digest` pin checks).

| Image | Repository | Tag | Index digest | amd64 digest |
| --- | --- | --- | --- | --- |
| postgres | `docker.io/library/postgres` | `19.0` | `sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8` | `sha256:d455254c50c665d80688ad9e17f061fcb1ce9c317a213ef8a3816022f10efd81` |
| redis | `docker.io/library/redis` | `8.12.2` | `sha256:1a83f8503a70bf0197c8a1dbf96a12ade5954714e9170955cc6e9159431b7a71` | `sha256:2b35f3c18edf60c6c7ba74d3f1515c2bd975b1b7b67222d6f248f63bb123da7a` |
| mongo | `docker.io/library/mongo` | `9.0.9` | `sha256:798193aa1672bb8afd04afd2d1cca5db88e9f2f4a269215e984fbb9ecebcdee5` | `sha256:d1abe5d5fdd87e8f4b69dc66cc7f969d56dc723de91cb17bb5a56ab428f06dd8` |
| prometheus | `docker.io/prom/prometheus` | `v3.17.0` | `sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c` | `sha256:d186bac2228c7c13e8e5f882c19239eaea083061282dc8e9586450fcea049bc9` |
| grafana | `docker.io/grafana/grafana` | `13.4.1` | `sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7` | `sha256:4c61e02df419420fefa6ce4ca229ac90fd3b41eb07ecd80b7607bdd50bdc11c1` |
| ollama | `docker.io/ollama/ollama` | `0.40.26` | `sha256:668c3d617fb5909328accbb74eb435e2fde5573a6b8227636c6d90fa0abf52b5` | `sha256:e9bc8a42cd42adeb2b53c7d8d0da89044b8f70e4a77980a6cf8093d0f61a96d0` |

Ollama model `qwen2.5:0.5b` (494M parameters, Q4_K_M, 398 MB):

- manifest digest: `sha256:a8b0c51577010a279d933d14c2a8ab4b268079d44c5c8830c0a93900f1827c67` (the committed `footprint-k8s-wave2/manifests/ollama-qwen2.5-0.5b.manifest.json`, whose SHA-256 is the manifest digest)
- weights digest: `sha256:c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515`
- The controller verifies the committed manifest, downloads every blob by digest from `https://registry.ollama.ai` and verifies each blob, and checks that Ollama's `/api/tags` reports the manifest digest (`ollamaModelDigest` pin check).

Other versions:

- K3s: `v1.37.3+k3s1`
- k6: `v0.54.0`

The VMs fetch the pinned commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA` = `24dcbc8a9718792fa92b846704cf3bdac8cae4c8`. The bare-OS ready gate checks that `FOOTPRINT_READY.json` `gitSha` equals this commit.

Any change to measurement code after this pin is a new campaign version with a new pin. Never pool measurements from different pins.

No paid apply is allowed until this preregistration and `PIN.md` are merged on `main` and a separate paid go is given.
