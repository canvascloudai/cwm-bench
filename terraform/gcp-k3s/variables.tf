variable "project_id" {
  type        = string
  description = "GCP project id. Required. This repo does not commit a project id or project number."

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "project_id must be a GCP project id (lowercase, 6-30 chars). Do not pass a numeric project number."
  }
}

variable "region" {
  type        = string
  description = "GCP region. The k3s-burst campaigns are us-central1 only."
  default     = "us-central1"

  validation {
    condition     = var.region == "us-central1"
    error_message = "region must be us-central1 for the k3s-burst campaigns."
  }
}

variable "zone" {
  type        = string
  description = "Single zone for both the K3s node and the driver VM. Stockout order is us-central1-c, then -a, then -f (a fresh apply each time)."

  validation {
    condition     = contains(["us-central1-c", "us-central1-a", "us-central1-f"], var.zone)
    error_message = "zone must be us-central1-c, us-central1-a, or us-central1-f."
  }
}

variable "credentials_json" {
  type        = string
  description = "Optional service-account JSON used by the Google provider. Empty uses Application Default Credentials. Do not commit a value."
  default     = ""
  sensitive   = true

  validation {
    condition     = var.credentials_json == "" || can(jsondecode(var.credentials_json))
    error_message = "credentials_json must be empty or a JSON object."
  }
}

variable "test_id" {
  type        = string
  description = "Apply id stamped on labels and names: k3s-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a-c]-YYYYMMDD. Any other label-safe value (for example <campaign>-plan-review) is for plan review only."

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]{0,43}$", var.test_id))
    error_message = "test_id must be a lowercase label value of at most 44 characters (resource names stay within 63)."
  }
}

variable "vpc_cidr" {
  type        = string
  description = "VPC CIDR. The only subnet is the first /24."
  default     = "10.44.0.0/16"
}

variable "machine_type" {
  type        = string
  description = "Machine under test (the arm): e2-medium (shared-core) or e2-standard-2. Nothing else differs between arms. No default."

  validation {
    condition     = contains(["e2-medium", "e2-standard-2"], var.machine_type)
    error_message = "machine_type must be e2-medium or e2-standard-2."
  }
}

variable "driver_machine_type" {
  type        = string
  description = "Driver and probe VM (k6), same zone as the node. Driver CPU above about 70% in a scored window invalidates the rung."
  default     = "e2-standard-2"
}

variable "image" {
  type        = string
  description = "Pinned boot image for both VMs. Required at plan time. Do not commit a project-specific image id."

  validation {
    condition     = length(var.image) > 0 && !can(regex("[0-9]{12}", var.image))
    error_message = "image is required and must not embed a 12-digit project number."
  }
}

variable "boot_disk_gb" {
  type        = number
  description = "Boot disk size (GiB), pd-balanced, both VMs. Same disk type as terraform/gcp."
  default     = 30
}

variable "k3s_version" {
  type        = string
  description = "Pinned K3s release tag. The install script is fetched from the same tag. Single server, default Traefik, default flannel, no agents."
  default     = "v1.37.3+k3s1"

  validation {
    condition     = can(regex("^v1\\.[0-9]+\\.[0-9]+\\+k3s[0-9]+$", var.k3s_version))
    error_message = "k3s_version must be an exact K3s release tag such as v1.37.3+k3s1."
  }
}

variable "k6_version" {
  type        = string
  description = "Pinned k6 release tag on the driver (same pin as terraform/gcp)."
  default     = "v0.54.0"
}

variable "app_source_git_url" {
  type        = string
  description = "Git URL the startup scripts fetch the pinned commit from."
  default     = "https://github.com/canvascloudai/cwm-bench.git"

  validation {
    condition     = var.app_source_git_url != ""
    error_message = "app_source_git_url must be the campaign repository URL."
  }
}

variable "app_source_git_ref" {
  type        = string
  description = "Full 40-hex measurement commit SHA. A branch name or a short SHA is refused."

  validation {
    condition     = can(regex("^[0-9a-f]{40}$", var.app_source_git_ref))
    error_message = "app_source_git_ref must be a full lowercase 40-hex commit SHA."
  }
}

variable "footprint_mode" {
  type        = bool
  description = "Opt-in k8s-footprint-wave1 mode. Default false keeps the k3s-burst and k3s-mem-burst startup scripts, labels and firewall rules byte-identical. When true, the node boots the pinned OS without installing K3s or the burst app so the bare-OS stage can be measured first, the driver also gets the stub upstream port open from the node, and k8s-footprint-wave1 apply ids are labelled with their campaign."
  default     = false
}
