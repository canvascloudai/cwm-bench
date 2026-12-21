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

  metadata_startup_script = templatefile("${path.module}/userdata/node.sh.tftpl", {
    git_url     = var.app_source_git_url
    git_ref     = var.app_source_git_ref
    k3s_version  = var.k3s_version
    test_id      = var.test_id
    workload_dir = local.workload_dir
  })

  labels = merge(local.labels, { role = "k3s-node" })

  lifecycle {
    precondition {
      condition     = local.arm_machine[local.arm] == var.machine_type
      error_message = "The apply id arm (med = e2-medium, std2 = e2-standard-2) must match machine_type."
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
    git_url    = var.app_source_git_url
    git_ref    = var.app_source_git_ref
    k6_version = var.k6_version
    node_ip      = google_compute_instance.node.network_interface[0].network_ip
    test_id      = var.test_id
    workload_dir = local.workload_dir
  })

  labels = merge(local.labels, { role = "driver" })
}
