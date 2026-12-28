output "project_id" {
  description = "Project id from var.project_id. Sensitive. Do not commit the applied value."
  value       = var.project_id
  sensitive   = true
}

output "region" {
  value = var.region
}

output "zone" {
  description = "The one zone both VMs use. Recorded per rep as a covariate."
  value       = var.zone
}

output "node_name" {
  description = "K3s node VM name (gcloud compute ssh uses the name)."
  value       = google_compute_instance.node.name
}

output "node_instance_id" {
  description = "Numeric instance id, known after apply. Redact before committing any evidence."
  value       = google_compute_instance.node.instance_id
}

output "node_internal_ip" {
  description = "Internal address the driver uses: TARGET=http://<node_internal_ip> (Traefik on port 80)."
  value       = google_compute_instance.node.network_interface[0].network_ip
}

output "driver_name" {
  value = google_compute_instance.driver.name
}

output "driver_instance_id" {
  description = "Numeric instance id, known after apply. Redact before committing any evidence."
  value       = google_compute_instance.driver.instance_id
}

output "image" {
  description = "Pinned boot image passed in var.image. Sensitive because it may contain a project id."
  value       = var.image
  sensitive   = true
}

output "topology_declaration" {
  description = "Topology as applied. harness=gcp-k3s selects the K3s path; there is no load balancer and no database."
  value = {
    cloud               = "gcp"
    harness             = "gcp-k3s"
    region              = var.region
    zone                = var.zone
    campaign            = local.campaign
    arm                 = local.arm
    machine_type        = var.machine_type
    driver_machine_type = var.driver_machine_type
    node_count          = 1
    load_balancer       = "none"
    database            = "none"
    k3s_version         = var.k3s_version
    k6_version          = var.k6_version
    app_source_git_ref  = var.app_source_git_ref
    test_id             = var.test_id
  }
}

output "footprint_mode" {
  description = "Whether this stack was applied in the opt-in k8s-footprint-wave1 mode (node booted without K3s)."
  value       = var.footprint_mode
}
