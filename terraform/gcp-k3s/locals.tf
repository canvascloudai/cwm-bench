locals {
  # The existing cleanup sweep lists networks named cwm-bench-*.
  name    = "cwm-bench"
  id_slug = var.test_id

  subnet_cidr = cidrsubnet(var.vpc_cidr, 8, 0)

  # Apply id:
  #   k3s-burst-{fit|holdout}-v{1|2|3}-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD
  #   k3s-mem-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD
  #   k8s-footprint-wave{1|2}-r{1|2|3}-std2[a-c]?-YYYYMMDD (footprint mode only)
  # Any other test_id is a plan-review id and is labelled campaign=plan-review.
  apply_id     = regex("^(?:(k3s-(?:mem-)?burst)-(fit|holdout)-(v[123])-r[123]-(med|std2)[a-c]?-[0-9]{8}$)?", var.test_id)
  is_apply_id  = local.apply_id[0] != null
  campaign     = local.is_apply_id ? "${local.apply_id[0]}-${local.apply_id[1]}-${local.apply_id[2]}" : "plan-review"
  workload_dir = startswith(var.test_id, "k3s-mem-burst-") ? "app-k3s-mem-burst" : "app-k3s-burst"
  arm_machine = {
    med  = "e2-medium"
    std2 = "e2-standard-2"
  }
  arm = local.is_apply_id ? local.apply_id[3] : (var.machine_type == "e2-medium" ? "med" : "std2")

  # Footprint apply ids are recognised only when var.footprint_mode is true, so
  # the burst campaigns label exactly as before.
  footprint_apply_id    = regex("^(?:(k8s-footprint-wave[12])-r[123]-(std2)[a-c]?-[0-9]{8}$)?", var.test_id)
  is_footprint_apply_id = var.footprint_mode && local.footprint_apply_id[0] != null
  effective_campaign    = local.is_footprint_apply_id ? local.footprint_apply_id[0] : local.campaign
  effective_arm         = local.is_footprint_apply_id ? local.footprint_apply_id[1] : local.arm
  # Wave 2 reaches each measured image on one fixed NodePort. Every other
  # stack keeps port 80 only.
  driver_to_node_ports = local.is_footprint_apply_id && local.effective_campaign == "k8s-footprint-wave2" ? ["80", "30080"] : ["80"]

  labels = {
    project    = "cwm-bench"
    test_id    = local.id_slug
    managed_by = "terraform"
    campaign   = local.effective_campaign
    arm        = local.effective_arm
  }

  # IAP TCP forwarding range for SSH. Not a project id.
  iap_range = "35.235.240.0/20"
}
