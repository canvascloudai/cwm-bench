#!/usr/bin/env bash
# Privacy scan for the LiteLLM v1.116.0 k8s-footprint version refresh results. Searches gzip and tar.gz payloads too.
# Usage: ./redaction_scan.sh [dir]   (default: this directory)
# Exit 1 if any identifier pattern matches. "projects/<id>/" paths are allowed
# only for the public image project rocky-linux-cloud. Long digit runs are
# allowed only as kernel "max_idle_ns" values in kernel.log.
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
check "billing table name"      'gcp_billing_export|billing_export'
check "OCI OCID"                'ocid1\.'
check "AWS account ARN"         'arn:aws:[a-z0-9-]*:[a-z0-9-]*:[0-9]{12}:'
check "PEM block"               'BEGIN [A-Z ]*(PRIVATE KEY|PUBLIC KEY|CERTIFICATE|KEY)'
check "SSH key"                 'ssh-(rsa|ed25519|dss) [A-Za-z0-9+/]|ecdsa-sha2-'
check "key fingerprint"         '\b([0-9a-f]{2}:){15}[0-9a-f]{2}\b'
check "IPv4 address"            '\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b'
check "private hosting name"    '(?i)r[e]plit'
check "internal git host"         '\.internal/'
check "runner host label"        'runner@repl'
check "assistant name"          '(?i)gr[o]k'
check "internal task key"       '\bCB-[0-9]+'
check "internal project label"  'favorable-fold'
check "internal ticket number"  '#(6874|7096|6940)\b'
check "service account domain"  'gserviceaccount'
check "local workspace path"    '(?<!runner)/workspace/|/home/box/'
# numeric_id / selfLinkWithId must carry no digits (values are REDACTED or "(known after apply)").
hits=$(rg -z -P -n --no-messages -g '!redaction_scan.sh' '(numeric_id\s*=\s*"?[0-9]|selfLinkWithId"\s*:\s*"[^"]*[0-9]{6,})' "$DIR" || true)
if [ -n "$hits" ]; then echo "FAIL numeric GCP resource id"; echo "$hits"; fail=1; else echo "ok   numeric GCP resource id"; fi
# 12+ digit runs outside kernel max_idle_ns values.
hits=$(rg -z -P -n --no-messages -g '!redaction_scan.sh' '(?<![0-9A-Za-z.])[0-9]{12,}(?![0-9A-Za-z.])' "$DIR" | grep -v 'max_idle_ns: [0-9]\+ ns' || true)
# Drop matches that are only the last group of a pod UID.
hits=$(printf '%s\n' "$hits" | python3 -c '
import re, sys
for line in sys.stdin:
    line = line.rstrip("\n")
    if not line:
        continue
    body = line.split(":", 2)[-1]
    stripped = re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9]{12}", "UID", body)
    if re.search(r"(?<![0-9A-Za-z.])[0-9]{12,}(?![0-9A-Za-z.])", stripped):
        print(line)
' || true)
if [ -n "$hits" ]; then echo "FAIL 12+ digit run (possible project number)"; echo "$hits"; fail=1; else echo "ok   12+ digit run (only kernel max_idle_ns values and pod UID groups)"; fi
hits=$(rg -z -P -o --no-messages -g '!redaction_scan.sh' 'projects/[a-z][a-z0-9-]*/' "$DIR" | sed 's/^.*projects\///' | sort | uniq -c | grep -v ' rocky-linux-cloud/' || true)
if [ -n "$hits" ]; then echo "FAIL projects/ path other than public image"; echo "$hits"; fail=1; else echo "ok   projects/ path other than public image"; fi
# Every JSON / JSONL file (plain or gzip-compressed) must parse.
bad=0
while IFS= read -r f; do
  case "$f" in
    *.json) python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$f" || { echo "BAD JSON $f"; bad=1; } ;;
    *.jsonl) python3 -c 'import json,sys; [json.loads(l) for l in open(sys.argv[1]) if l.strip()]' "$f" || { echo "BAD JSONL $f"; bad=1; } ;;
    *.jsonl.gz) gzip -dc "$f" | python3 -c 'import json,sys; [json.loads(l) for l in sys.stdin if l.strip()]' || { echo "BAD JSONL $f"; bad=1; } ;;
  esac
done < <(find "$DIR" -type f)
if [ $bad -ne 0 ]; then echo "FAIL JSON parse"; fail=1; else echo "ok   every JSON/JSONL parses"; fi
exit $fail
