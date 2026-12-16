locals {
  # The existing cleanup sweep lists networks named cwm-bench-*.
  name    = "cwm-bench"
  id_slug = var.test_id

  subnet_cidr = cidrsubnet(var.vpc_cidr, 8, 0)

  # Apply id: k3s-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a-c]-YYYYMMDD.
  # Any other test_id is a plan-review id and is labelled campaign=plan-review.
  apply_id    = regex("^(?:k3s-burst-(fit|holdout)-v1-r[123]-(med|std2)[a-c]?-[0-9]{8}$)?", var.test_id)
  is_apply_id = local.apply_id[0] != null
  campaign    = local.is_apply_id ? "k3s-burst-${local.apply_id[0]}-v1" : "plan-review"
  arm_machine = {
    med  = "e2-medium"
    std2 = "e2-standard-2"
  }
  arm = local.is_apply_id ? local.apply_id[1] : (var.machine_type == "e2-medium" ? "med" : "std2")

  labels = {
    project    = "cwm-bench"
    test_id    = local.id_slug
    managed_by = "terraform"
    campaign   = local.campaign
    arm        = local.arm
  }

  # IAP TCP forwarding range for SSH. Not a project id.
  iap_range = "35.235.240.0/20"
}
