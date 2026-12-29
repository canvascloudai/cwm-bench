resource "google_compute_network" "main" {
  name                    = "${local.name}-k3s-${local.id_slug}"
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"
}

resource "google_compute_subnetwork" "main" {
  name          = "${local.name}-k3s-${local.id_slug}"
  ip_cidr_range = local.subnet_cidr
  region        = var.region
  network       = google_compute_network.main.id
}

# Ingress is deny-by-default on a custom network. These are the only holes.
# There is no load balancer: the driver reaches Traefik on the node's
# internal address. Egress stays open so startup can fetch packages, the
# pinned K3s release, the pinned container image and the pinned commit.

resource "google_compute_firewall" "driver_to_node" {
  name        = "${local.name}-k3s-http-${local.id_slug}"
  network     = google_compute_network.main.id
  direction   = "INGRESS"
  source_tags = ["cwm-k3s-driver"]
  target_tags = ["cwm-k3s-node"]

  allow {
    protocol = "tcp"
    ports    = local.driver_to_node_ports
  }
}

resource "google_compute_firewall" "iap_ssh" {
  name          = "${local.name}-k3s-iap-${local.id_slug}"
  network       = google_compute_network.main.id
  direction     = "INGRESS"
  source_ranges = [local.iap_range]
  target_tags   = ["cwm-k3s-node", "cwm-k3s-driver"]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# footprint_mode only: the LiteLLM pod on the node calls the fixed-response
# stub upstream on the driver VM (TCP 18080). Not created by default.
resource "google_compute_firewall" "node_to_driver_stub" {
  count       = var.footprint_mode ? 1 : 0
  name        = "${local.name}-k3s-stub-${local.id_slug}"
  network     = google_compute_network.main.id
  direction   = "INGRESS"
  source_tags = ["cwm-k3s-node"]
  target_tags = ["cwm-k3s-driver"]

  allow {
    protocol = "tcp"
    ports    = ["18080"]
  }
}
