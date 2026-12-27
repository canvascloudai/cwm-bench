#!/usr/bin/env bash
# Privacy scan for the k3s-mem-burst-holdout-v2 holdout results. Searches gzip payloads too.
# Usage: ./redaction_scan.sh [dir]   (default: this directory)
# Exit 1 if any identifier pattern matches. "projects/<id>/" paths are allowed
# only for the public image project rocky-linux-cloud.
set -u
DIR="${1:-$(dirname "$0")}"
fail=0
check() {
  local label="$1" pat="$2"
  local hits
  hits=$(rg -z -P -l --no-messages -g '!redaction_scan.sh' "$pat" "$DIR" || true)
  if [ -n "$hits" ]; then echo "FAIL $label"; echo "$hits"; fail=1; else echo "ok   $label"; fi
}
check "service-account email"   '[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com'
check "email address"           '[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}'
check "billing account path"    'billingAccounts/'
check "billing account id"      '\b[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}\b'
check "billing table name"      'gcp_billing_export'
check "12-digit project number"      "(?<![0-9A-Za-z.])[0-9]{12}(?![0-9A-Za-z.])"
check "OCI OCID"                'ocid1\.'
check "AWS account ARN"         'arn:aws:[a-z0-9-]*:[a-z0-9-]*:[0-9]{12}:'
check "PEM block"               'BEGIN [A-Z ]*(PRIVATE KEY|PUBLIC KEY|CERTIFICATE|KEY)'
check "SSH key"                 'ssh-(rsa|ed25519|dss) [A-Za-z0-9+/]|ecdsa-sha2-'
check "key fingerprint"         '\b([0-9a-f]{2}:){15}[0-9a-f]{2}\b'
check "IPv4 address"            '\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b'
check "private hosting name"    '(?i)r[e]plit'
check "assistant name"          '(?i)gr[o]k'
check "internal task key"       '\bCB-[0-9]+'
check "internal project label"  'favorable-fold'
check "internal ticket number"  '#(6874|7096|6940)\b'
check "service account domain"  'gserviceaccount'
check "numeric GCP resource id" 'numeric_id|selfLinkWithId'
check "long numeric id"         '(?<![0-9A-Za-z.])[0-9]{15,}(?![0-9A-Za-z.])'
hits=$(rg -z -P -o --no-messages -g '!redaction_scan.sh' 'projects/[a-z][a-z0-9-]*/' "$DIR" | sed 's/^.*projects\///' | sort | uniq -c | grep -v ' rocky-linux-cloud/' || true)
if [ -n "$hits" ]; then echo "FAIL projects/ path other than public image"; echo "$hits"; fail=1; else echo "ok   projects/ path other than public image"; fi
exit $fail
