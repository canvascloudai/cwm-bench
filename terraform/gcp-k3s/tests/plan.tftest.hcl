# Offline (mocked provider) checks for terraform/gcp-k3s. No apply, no credentials.
# Run: terraform -chdir=terraform/gcp-k3s test

mock_provider "google" {}

variables {
  project_id         = "example-project"
  zone               = "us-central1-c"
  machine_type       = "e2-medium"
  image              = "cwm-bench-pinned-image"
  test_id            = "k3s-burst-fit-v1-r1-med-20261220"
  app_source_git_ref = "0123456789abcdef0123456789abcdef01234567"
}

run "one_node_one_driver_same_zone" {
  command = plan

  assert {
    condition     = google_compute_instance.node.machine_type == "e2-medium"
    error_message = "node must use var.machine_type"
  }
  assert {
    condition     = google_compute_instance.node.zone == "us-central1-c" && google_compute_instance.driver.zone == "us-central1-c"
    error_message = "node and driver must both be in var.zone"
  }
  assert {
    condition     = google_compute_instance.driver.machine_type == "e2-standard-2"
    error_message = "default driver must be e2-standard-2"
  }
  assert {
    condition     = google_compute_instance.node.labels["role"] == "k3s-node" && google_compute_instance.driver.labels["role"] == "driver"
    error_message = "roles must be k3s-node and driver"
  }
  assert {
    condition     = google_compute_instance.node.labels["test_id"] == "k3s-burst-fit-v1-r1-med-20261220" && google_compute_instance.node.labels["project"] == "cwm-bench"
    error_message = "labels must carry project and test_id for the cleanup sweep"
  }
  assert {
    condition     = google_compute_instance.node.labels["campaign"] == "k3s-burst-fit-v1" && google_compute_instance.node.labels["arm"] == "med"
    error_message = "campaign and arm labels come from the apply id"
  }
  assert {
    condition     = google_compute_instance.node.boot_disk[0].initialize_params[0].type == "pd-balanced"
    error_message = "boot disk must be pd-balanced"
  }
  assert {
    condition     = startswith(google_compute_network.main.name, "cwm-bench-")
    error_message = "network must be named cwm-bench-* so the existing sweep lists it"
  }
  assert {
    condition     = output.topology_declaration.harness == "gcp-k3s" && output.topology_declaration.load_balancer == "none" && output.topology_declaration.database == "none"
    error_message = "topology must declare the K3s harness with no LB and no database"
  }
  assert {
    condition     = output.topology_declaration.k3s_version == "v1.37.3+k3s1"
    error_message = "default K3s pin changed"
  }
  assert {
    condition     = length(google_compute_instance.node.service_account) == 0 && length(google_compute_instance.driver.service_account) == 0
    error_message = "VMs carry no service account"
  }
}

run "standard_arm" {
  command = plan

  variables {
    machine_type = "e2-standard-2"
    test_id      = "k3s-burst-holdout-v1-r3-std2c-20261231"
    zone         = "us-central1-f"
  }

  assert {
    condition     = google_compute_instance.node.machine_type == "e2-standard-2" && google_compute_instance.node.labels["campaign"] == "k3s-burst-holdout-v1"
    error_message = "std2 arm must plan e2-standard-2 under the holdout campaign label"
  }
}

run "plan_review_id_is_allowed" {
  command = plan

  variables {
    test_id = "k3s-burst-fit-v1-plan-review"
  }

  assert {
    condition     = google_compute_instance.node.labels["campaign"] == "plan-review"
    error_message = "a non-apply id is labelled plan-review"
  }
}

run "arm_must_match_machine_type" {
  command = plan

  variables {
    machine_type = "e2-standard-2"
    test_id      = "k3s-burst-fit-v1-r1-med-20261220"
  }

  expect_failures = [google_compute_instance.node]
}

run "rejects_other_machine_types" {
  command = plan

  variables {
    machine_type = "n2-standard-2"
  }

  expect_failures = [var.machine_type]
}

run "rejects_zone_outside_rotation" {
  command = plan

  variables {
    zone = "us-central1-b"
  }

  expect_failures = [var.zone]
}

run "rejects_branch_or_short_ref" {
  command = plan

  variables {
    app_source_git_ref = "main"
  }

  expect_failures = [var.app_source_git_ref]
}

run "driver_results_dir_is_writable_by_the_ssh_user" {
  # apply against the mocked provider: the rendered startup script depends on
  # the node address, which is unknown at plan time.
  command = apply

  assert {
    condition     = strcontains(google_compute_instance.driver.metadata_startup_script, "install -d -m 1777 /opt/cwm-bench/results /opt/cwm-bench/results/raw")
    error_message = "driver startup must create /opt/cwm-bench/results and results/raw with mode 1777 so the non-root SSH user can create run directories"
  }
  assert {
    condition     = !strcontains(google_compute_instance.driver.metadata_startup_script, "install -d -m 0755 /opt/cwm-bench/load /opt/cwm-bench/results")
    error_message = "driver startup must not create /opt/cwm-bench/results as root-owned 0755"
  }
  assert {
    condition     = strcontains(google_compute_instance.driver.metadata_startup_script, "install -d -m 0755 /opt/cwm-bench/load")
    error_message = "driver load directory stays root-owned 0755"
  }
}
