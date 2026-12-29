# terraform/gcp-k3s

Single-node K3s stack for the `k3s-burst-fit-v1` and `k3s-burst-holdout-v1` campaigns (`typical/k3s-burst-*/PREREGISTRATION.md`). It is separate from `terraform/gcp`, which is unchanged.

What one apply creates, all in `var.zone` (us-central1-c, -a or -f):

| Resource | Purpose |
| --- | --- |
| `google_compute_network.main`, `google_compute_subnetwork.main` | One custom VPC and /24, named `cwm-bench-k3s-<test_id>` so `scripts/gcp-cleanup-sweep.sh` lists it |
| `google_compute_firewall.driver_to_node` | Driver → node TCP 80 (Traefik) only |
| `google_compute_firewall.iap_ssh` | IAP TCP forwarding to port 22 on both VMs |
| `google_compute_instance.node` | Machine under test, `var.machine_type` (`e2-medium` or `e2-standard-2`): K3s at `var.k3s_version`, the `app-k3s-burst` workload, and the 1 s guest sampler (`files/k3s-sampler.py`) |
| `google_compute_instance.driver` | k6 driver and probe, `var.driver_machine_type` |

There is no load balancer, database, instance group or service account. Both VMs have an ephemeral public IPv4 for egress only. Labels: `project=cwm-bench`, `test_id`, `campaign`, `arm`, `role=k3s-node|driver`.

Startup on both VMs fetches the exact 40-hex `var.app_source_git_ref` (no branch fallback). The node renders its Kubernetes objects from `app-k3s-burst/workload.json` at that commit and **refuses before installing K3s** if the workload constants are not frozen. Startup writes `/opt/cwm-k3s/READY.json` (K3s version, kernel, OS, cgroup version, container image digest). The sampler writes `/var/lib/cwm-k3s-sampler/samples.csv` and `pods.jsonl`.

Variables that must be supplied at run time and are never committed: `project_id`, `image`, `app_source_git_ref`, and optionally `credentials_json`. `machine_type`, `zone` and `test_id` have no default. The apply-id arm (`med` / `std2`) must match `machine_type`.

```bash
terraform init -backend=false -input=false
terraform validate
terraform test          # provider-mocked plan checks, no credentials, no apply
terraform plan -var="project_id=<PROJECT>" -var='zone=us-central1-c' -var='machine_type=e2-medium' \
  -var='image=<PINNED_IMAGE>' -var='test_id=k3s-burst-fit-v1-plan-review' -var="app_source_git_ref=<SHA>"
```

Destroy with the same variables. Addresses are pinned in the `gcp-k3s` entry of `scripts/cleanup-compat.json`; do not rename them.

## Opt-in footprint mode (`k8s-footprint-wave1`)

`footprint_mode` (default `false`) leaves every burst default, startup script and apply path unchanged. With `-var footprint_mode=true` the node boots the pinned OS without installing K3s, deploying the burst app or starting the burst sampler (`userdata/node-footprint.sh.tftpl`), so the `bare-os` stage is measured on the fresh OS; the driver keeps its pinned k6 install and results directory. Footprint apply ids `k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD` are labelled `campaign=k8s-footprint-wave1` only in this mode, a footprint apply id without the mode and a burst apply id with the mode are refused, and footprint mode requires `e2-standard-2`. One extra firewall rule, `google_compute_firewall.node_to_driver_stub`, lets the node reach the stub upstream on the driver (TCP 18080). The measurement code is in `footprint-k8s-wave1/`.

`k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD` apply ids use the same mode and startup scripts and are labelled `campaign=k8s-footprint-wave2`. Only for those ids, `google_compute_firewall.driver_to_node` also allows TCP 30080, the NodePort of the image under test. The measurement code is in `footprint-k8s-wave2/`.
