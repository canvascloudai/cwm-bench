mock_provider "oci" {
  mock_resource "oci_load_balancer_load_balancer" {
    defaults = {
      ip_address_details = [{ ip_address = "192.0.2.10", is_public = true }]
    }
  }
  mock_data "oci_identity_compartment" {
    defaults = {
      name = "cwm-bench-oci"
    }
  }
}
mock_provider "random" {}
mock_provider "tls" {}

variables {
  compartment_id      = "runtime-compartment"
  tenancy_id          = "runtime-tenancy"
  availability_domain = "runtime:US-ASHBURN-AD-1"
  image_id            = "runtime-image"
  ssh_public_key      = "runtime-public-key"
  controller_cidr     = "192.0.2.1/32"
  budget_recipients   = "runner@example.invalid"
  test_id             = "oci-holdout-v1-r1-ad1-20261120"
  measurement_sha     = "1111111111111111111111111111111111111111"
  mysql_version       = "8.4.7"
}
run "frozen_topology" {
  command = plan
  assert {
    condition     = length(oci_core_instance.app) == 2 && oci_core_instance.generator.shape_config[0].ocpus == 2 && oci_core_instance.app[0].shape_config[0].memory_in_gbs == 16
    error_message = "Require two apps and the same-sized generator."
  }
  assert {
    condition     = oci_core_instance.app[0].availability_domain == oci_core_instance.generator.availability_domain && oci_mysql_mysql_db_system.main.availability_domain == var.availability_domain
    error_message = "All tiers must share the recorded AD."
  }
  assert {
    condition     = oci_mysql_mysql_db_system.main.shape_name == "MySQL.2" && oci_mysql_mysql_db_system.main.is_highly_available == false && oci_mysql_mysql_db_system.main.data_storage_size_in_gb == 100 && oci_mysql_mysql_configuration.main.variables[0].max_connections == 1000
    error_message = "No DB product/size/configuration substitution."
  }
  assert {
    condition     = oci_mysql_mysql_db_system.main.backup_policy[0].is_enabled == false && oci_mysql_mysql_db_system.main.deletion_policy[0].is_delete_protected == false && oci_mysql_mysql_db_system.main.deletion_policy[0].final_backup == "SKIP_FINAL_BACKUP"
    error_message = "No backup/delete-protection costs."
  }
  assert {
    condition     = oci_load_balancer_load_balancer.main.shape_details[0].minimum_bandwidth_in_mbps == 10 && oci_load_balancer_load_balancer.main.shape_details[0].maximum_bandwidth_in_mbps == 100 && oci_load_balancer_listener.http.port == 80
    error_message = "Frozen public Flexible LB configuration."
  }
  assert {
    condition     = oci_budget_alert_rule.actual["15"].threshold == 15 && oci_budget_alert_rule.actual["25"].threshold == 25 && oci_budget_alert_rule.actual["25"].type == "ACTUAL" && oci_budget_alert_rule.actual["25"].threshold_type == "ABSOLUTE"
    error_message = "Budget rules must be alert-only actual USD thresholds."
  }
  assert {
    condition     = random_password.db.length == 32 && random_password.db.special == true && random_password.db.min_special == 1 && random_password.db.min_upper == 1 && random_password.db.min_lower == 1 && random_password.db.min_numeric == 1 && random_password.db.override_special == "!#%*()-_=+[]{}:?"
    error_message = "OCI MySQL admin password must meet HeatWave 8-32 / complexity rules with a shell-safe override_special."
  }
  assert {
    condition     = oci_mysql_mysql_db_system.main.mysql_version == var.mysql_version && startswith(oci_mysql_mysql_db_system.main.mysql_version, "8.")
    error_message = "mysql_version must be supplied and remain 8.x."
  }
}
run "wrong_compartment" {
  command = plan
  override_data {
    target = data.oci_identity_compartment.target
    values = { name = "unrelated" }
  }
  expect_failures = [oci_core_vcn.main]
}
run "wrong_ad" {
  command = plan
  variables {
    availability_domain = "runtime:US-ASHBURN-AD-2"
  }
  expect_failures = [oci_core_vcn.main]
}
run "rejects_mysql_9" {
  command = plan
  variables {
    mysql_version = "9.0.0"
  }
  expect_failures = [var.mysql_version]
}
run "host_identity_bootstrap" {
  # All providers are mocked: no OCI calls, key generation or paid resources.
  command = apply
  assert {
    condition = alltrue([for vm in concat(oci_core_instance.app, [oci_core_instance.generator]) :
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "OCI_YUM_DNS_TIMEOUT") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "SECONDS + 300") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "getent ahostsv4 yum.us-ashburn-1.oci.oraclecloud.com") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "/usr/bin/dnf --disablerepo='*ksplice*'") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "for attempt in 1 2 3") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "timeout -k 5 180 /usr/bin/dnf") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "export PATH=/var/lib/cwm-bootstrap/bin:$PATH") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "exec >/var/log/cwm-bootstrap.log 2>&1\nset -x")
    ])
    error_message = "Both roles require bounded DNS admission, inherited Ksplice-free three-attempt dnf, and private xtrace."
  }
  assert {
    condition = alltrue([for vm in oci_core_instance.app :
      !can(regex("(^|[[:space:]])firewall-cmd([[:space:]]|$)", yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2])) &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "timeout -k 5 60 firewall-offline-cmd --add-port=8080/tcp") &&
      strcontains(yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2], "if \"$firewall_was_active\"; then\n    timeout -k 5 60 systemctl restart firewalld || true") &&
      alltrue([for line in split("\n", yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][2]) :
        !strcontains(line, "systemctl ") || can(regex("timeout -k 5 (10|60) systemctl ", line))
      ])
    ])
    error_message = "Use offline firewall configuration and bounded systemctl only; never live firewall-cmd."
  }
  assert {
    condition     = length(tls_private_key.app_host) == 2 && tls_private_key.app_host[0].algorithm == "ED25519" && tls_private_key.generator_host.algorithm == "ED25519"
    error_message = "Every instance must have its own Terraform-generated Ed25519 identity."
  }
  assert {
    condition     = alltrue([for i in range(2) : yamldecode(base64decode(oci_core_instance.app[i].metadata.user_data)).ssh_keys.ed25519_private == tls_private_key.app_host[i].private_key_openssh && yamldecode(base64decode(oci_core_instance.app[i].metadata.user_data)).ssh_keys.ed25519_public == trimspace(tls_private_key.app_host[i].public_key_openssh)])
    error_message = "Cloud-init must install exactly the app's Terraform identity."
  }
  assert {
    condition     = yamldecode(base64decode(oci_core_instance.generator.metadata.user_data)).ssh_keys.ed25519_private == tls_private_key.generator_host.private_key_openssh && yamldecode(base64decode(oci_core_instance.generator.metadata.user_data)).ssh_keys.ed25519_public == trimspace(tls_private_key.generator_host.public_key_openssh)
    error_message = "Cloud-init must install exactly the generator's Terraform identity."
  }
  assert {
    condition     = alltrue([for vm in concat(oci_core_instance.app, [oci_core_instance.generator]) : yamldecode(base64decode(vm.metadata.user_data)).ssh_deletekeys && length(yamldecode(base64decode(vm.metadata.user_data)).ssh_genkeytypes) == 0 && !yamldecode(base64decode(vm.metadata.user_data)).ssh_publish_hostkeys.enabled && !yamldecode(base64decode(vm.metadata.user_data)).ssh.emit_keys_to_console && yamldecode(base64decode(vm.metadata.user_data)).runcmd[0][0] == "bash"])
    error_message = "Remove image keys, generate no replacements, suppress publication and preserve bootstrap."
  }
  assert {
    condition     = output.oci.ssh_host_identities[0].host == oci_core_instance.app[0].public_ip && output.oci.ssh_host_identities[0].public_key == trimspace(tls_private_key.app_host[0].public_key_openssh) && output.oci.ssh_host_identities[1].public_key == trimspace(tls_private_key.app_host[1].public_key_openssh) && output.oci.ssh_host_identities[2].host == oci_core_instance.generator.public_ip && output.oci.ssh_host_identities[2].public_key == trimspace(tls_private_key.generator_host.public_key_openssh)
    error_message = "Private output must pair the public identity with the actual instance."
  }
}

run "campaign_tag_v1" {
  command = plan
  assert {
    condition     = oci_mysql_mysql_db_system.main.freeform_tags["campaign"] == "oci-holdout-v1" && oci_core_instance.app[0].freeform_tags["campaign"] == "oci-holdout-v1"
    error_message = "v1 apply ids keep the oci-holdout-v1 campaign tag."
  }
}

run "campaign_tag_v2" {
  command = plan
  variables {
    test_id = "oci-holdout-v2-r1-ad1-20261201"
  }
  assert {
    condition     = oci_mysql_mysql_db_system.main.freeform_tags["campaign"] == "oci-holdout-v2" && oci_core_instance.generator.freeform_tags["campaign"] == "oci-holdout-v2" && oci_mysql_mysql_db_system.main.freeform_tags["test_id"] == "oci-holdout-v2-r1-ad1-20261201"
    error_message = "v2 apply ids tag oci-holdout-v2."
  }
}

run "campaign_tag_v3" {
  command = plan
  variables {
    test_id = "oci-holdout-v3-r1-ad1-20261201"
  }
  assert {
    condition     = oci_mysql_mysql_db_system.main.freeform_tags["campaign"] == "oci-holdout-v3" && oci_core_instance.generator.freeform_tags["campaign"] == "oci-holdout-v3" && oci_mysql_mysql_db_system.main.freeform_tags["test_id"] == "oci-holdout-v3-r1-ad1-20261201"
    error_message = "v3 apply ids tag oci-holdout-v3."
  }
}

run "reject_v4_apply_id" {
  command = plan
  variables {
    test_id = "oci-holdout-v4-r1-ad1-20261201"
  }
  expect_failures = [var.test_id]
}
