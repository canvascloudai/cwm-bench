# One VM under test (the K3s node, var.machine_type) and one driver VM, both
# in var.zone. No load balancer, no database, no managed instance group, and
# no service account on either VM (Compute Engine CPU metrics need none).

resource "google_compute_instance" "node" {
  name         = "${local.name}-k3s-${local.id_slug}"
  machine_type = var.machine_type
  zone         = var.zone
  tags         = ["cwm-k3s-node"]

  boot_disk {
    initialize_params {
      image = var.image
      type  = "pd-balanced"
      size  = var.boot_disk_gb
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id
    # Ephemeral public IPv4 for egress only. Ingress is IAP SSH and driver HTTP.
    access_config {}
  }

  # footprint_mode (default false) selects the bare-OS startup script; the
  # burst startup script is rendered exactly as before when it is false.
  metadata_startup_script = templatefile("${path.module}/userdata/${var.footprint_mode ? "node-footprint.sh.tftpl" : "node.sh.tftpl"}", {
    git_url      = var.app_source_git_url
    git_ref      = var.app_source_git_ref
    k3s_version  = var.k3s_version
    test_id      = var.test_id
    workload_dir = local.workload_dir
  })

  labels = merge(local.labels, { role = "k3s-node" })

  lifecycle {
    precondition {
      condition     = local.arm_machine[local.effective_arm] == var.machine_type
      error_message = "The apply id arm (med = e2-medium, std2 = e2-standard-2) must match machine_type."
    }
    precondition {
      condition     = !var.footprint_mode || !local.is_apply_id
      error_message = "footprint_mode must not be used with a k3s-burst or k3s-mem-burst apply id."
    }
    precondition {
      condition     = var.footprint_mode || local.footprint_apply_id[0] == null
      error_message = "A k8s-footprint-wave1 apply id requires footprint_mode = true."
    }
    precondition {
      condition     = !var.footprint_mode || var.machine_type == "e2-standard-2"
      error_message = "footprint_mode measures e2-standard-2 only."
    }
  }
}

resource "google_compute_instance" "driver" {
  name         = "${local.name}-drv-${local.id_slug}"
  machine_type = var.driver_machine_type
  zone         = var.zone
  tags         = ["cwm-k3s-driver"]

  boot_disk {
    initialize_params {
      image = var.image
      type  = "pd-balanced"
      size  = var.boot_disk_gb
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id
    access_config {}
  }

  metadata_startup_script = templatefile("${path.module}/userdata/driver.sh.tftpl", {
    git_url      = var.app_source_git_url
    git_ref      = var.app_source_git_ref
    k6_version   = var.k6_version
    node_ip      = google_compute_instance.node.network_interface[0].network_ip
    test_id      = var.test_id
    workload_dir = local.workload_dir
  })

  labels = merge(local.labels, { role = "driver" })
}
