/**
 * 1.19.0 adds the k8s-footprint-litellm-refresh runtime footprint measurement
 * key (scripts/lib/adapter/footprint-refresh.mjs and
 * footprint_refresh_remote.py) on the same terraform/gcp-k3s footprint_mode
 * stack. It runs the unchanged k8s-footprint-wave1 protocol with the LiteLLM
 * image supplied as an input (CWM_LITELLM_VERSION, CWM_LITELLM_INDEX_DIGEST,
 * CWM_LITELLM_AMD64_DIGEST), validated strictly and checked at collect against
 * the pins recorded on the node. Apply ids are
 * k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD. wait-ready uses the wave 1
 * bare-OS and driver bootstrap gate. All existing keys, including
 * k8s-footprint-wave1 and k8s-footprint-wave2, their ladders, apply ids,
 * gates, collectors and scoring are unchanged.
 * 1.18.0 adds the k8s-footprint-wave2 runtime footprint measurement key
 * (scripts/lib/adapter/footprint-wave2.mjs and footprint_wave2_remote.py) on
 * the same terraform/gcp-k3s footprint_mode stack. One run per apply measures
 * bare-os, stock-k3s and then postgres, redis, mongo, prometheus, grafana and
 * ollama one at a time, each idle and loaded. Apply ids are
 * k8s-footprint-wave2-r{1|2|3}-std2[a-c]?-YYYYMMDD. wait-ready takes the wave 2
 * path when CWM_SCENARIO or CWM_CAMPAIGN_ID names wave 2. All existing keys,
 * ladders, apply ids, gates, collectors and scoring are unchanged.
 * 1.17.0 adds the k8s-footprint-wave1 runtime footprint measurement key
 * k8s-footprint-wave1 (scripts/lib/adapter/footprint.mjs and
 * footprint_remote.py) on terraform/gcp-k3s applied with the opt-in
 * footprint_mode = true, which boots the node without K3s. One run per
 * apply drives the stages bare-os -> stock-k3s -> argo-cd -> litellm-idle
 * -> litellm-loaded (300 s settle, 600 s window at 1 Hz, 60 s loaded
 * warm-up); collect returns stage collects, the k3s (stock-k3s minus
 * bare-os) and argo-cd (argo-cd minus stock-k3s) component deltas and the
 * LiteLLM idle/loaded RSS and CPU, never scores. Apply ids are
 * k8s-footprint-wave1-r{1|2|3}-std2[a-c]?-YYYYMMDD. wait-ready uses the
 * bare-OS gate only when CWM_HARNESS=gcp-k3s and CWM_FOOTPRINT_MODE=true.
 * All existing keys, ladders, apply ids, gates, collectors and scoring are
 * unchanged.
 * 1.16.0 makes the K3s between-rung baseline-gate memory check one-sided
 * (nodeUsedMiB <= postBootUsedMiB + 128 MiB so idle memory reclaimed below
 * the post-boot reading passes), preserves per-attempt gate details on
 * failure payloads, and registers k3s-mem-burst-holdout-v2
 * (k3s-mem-burst-holdout-v2-{15,30,55}, ladder 15 -> 30 -> 55) on the
 * unchanged app-k3s-mem-burst/ workload, load/k3s-mem-burst.js script,
 * terraform/gcp-k3s/ stack, and collectors.
 * Worker adapter contract version. Capability-checked by the Admin Benchmarks worker.
 * 1.15.0 registers the k3s-mem-burst-holdout-v1 keys k3s-mem-burst-holdout-{20,35,55}
 * (ladder 20 -> 35 -> 55 enforced; apply id
 * k3s-mem-burst-holdout-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD). A k3s-mem-burst
 * apply id must name the scenario's own campaign, so fit-v1 and holdout-v1 ids
 * are refused on each other's keys (TEST_ID_MISMATCH). schema/run-k3s.schema.json
 * admits the k3s-mem-burst-holdout-v1 campaign and keys. The harness, workload
 * (app-k3s-mem-burst/), load script (load/k3s-mem-burst.js), sampler, Terraform,
 * rung timing, gates, collectors' measurements and all existing keys are unchanged.
 * 1.13.0 registers the k3s-burst-holdout-v3 keys k3s-burst-holdout-{15,35,55}
 * (ladder 15 -> 35 -> 55 enforced; apply id
 * k3s-burst-holdout-v3-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD). A k3s-burst apply
 * id must name the scenario's own campaign, so fit-v1, holdout-v1, holdout-v2
 * and holdout-v3 ids are refused on each other's keys (TEST_ID_MISMATCH).
 * schema/run-k3s.schema.json admits the new campaign, apply ids, keys and
 * burst sizes. The scorer scores only rung 3 (N = 55) of
 * k3s-burst-holdout-v3, with probe p50 (probe.scored.okP50Ms) as the scored
 * probe latency metric and probe p95 reported as informational only.
 * The harness, workload, load script, sampler, Terraform, rung timing,
 * gates, collectors' measurements and the fit-v1 / holdout-v1 / holdout-v2
 * keys, ladders, apply ids and scoring are unchanged.
 * 1.12.0 fixes k3s-burst collect: driver-fetch and node-fetch return base64
 * file payloads, and the generic stdout redaction could replace 40-character
 * base64 slices with [REDACTED_SECRET], so collect failed with Z_DATA_ERROR.
 * Those two fetch calls now return stdout unredacted; it is parsed, never
 * printed, and SSH errors stay redacted. Every other command's stdout is
 * redacted as before, and redact.mjs is unchanged. The k3s-burst SSH path also
 * 1.12.0 registers the k3s-burst-holdout-v2 keys k3s-burst-holdout-{25,45,60}
 * (ladder 25 -> 45 -> 60 enforced; apply id
 * k3s-burst-holdout-v2-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD). A k3s-burst apply
 * id must name the scenario's own campaign, so fit-v1, holdout-v1 and
 * holdout-v2 ids are refused on each other's keys (TEST_ID_MISMATCH).
 * schema/run-k3s.schema.json admits the new campaign, apply ids and keys,
 * and the scorer scores only rung 3 (N = 60) of k3s-burst-holdout-v2.
 * The harness, workload, load script, sampler, Terraform, rung timing,
 * gates, collectors' measurements and the fit-v1 / holdout-v1 keys,
 * ladders, apply ids and scoring are unchanged.
 * retries transient IAP tunnel failures (4003, 4047) at most 5 times, 60 s
 * apart. Workload, load script, sampler, Terraform, rung timing, gates,
 * collectors' measurements, scoring and frozen predictions are unchanged.
 * 1.11.0 adds the k3s-burst harness (scripts/lib/adapter/k3s-burst.mjs) for
 * the five k3s-burst keys: wait-ready with CWM_HARNESS=gcp-k3s, run (K3s-ready
 * gate, baseline gate between rungs with a Deployment restart, one detached k6
 * rung of 120 s baseline + 600 s scored + 600 s recovery on the driver) and
 * collect (raw k6 output, 1 s guest samples, pod state, kernel OOM lines,
 * Kubernetes events and the per-job log, reduced by k3s_metrics.py into a
 * run-k3s/1 document; schema/run-k3s.schema.json). The stand-in API adds
 * GET /jobs/log with per-job queued/started/completed timestamps. The GCP VM
 * CPU selector admits the k3s-node and driver roles. The adapter never scores.
 * Existing AWS, GCP and OCI keys, request mixes, timings, Terraform modules,
 * collectors, scoring and cleanup are unchanged.
 * 1.10.0 registers the k3s-burst-fit-v1 keys k3s-burst-fit-{10,20,40} and the
 * k3s-burst-holdout-v1 keys k3s-burst-holdout-{30,50} (single-node K3s on
 * e2-medium / e2-standard-2 in us-central1, terraform/gcp-k3s; the number is
 * the burst size N, ladders 10 -> 20 -> 40 and 30 -> 50 enforced; apply id
 * k3s-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a-c]?-YYYYMMDD) as catalog
 * entries only. There is no K3s harness on this version: run and collect
 * refuse every k3s-burst key with K3S_HARNESS_NOT_PINNED before any cloud
 * call. Existing AWS, GCP and OCI keys, request mixes, timings, Terraform
 * modules, collectors, scoring and cleanup are unchanged.
 * 1.9.8 admits oci-holdout-v3 apply ids (oci-holdout-v{1|2|3}-r{1|2}-ad{1|2|3}[a-c]?-YYYYMMDD)
 * in the adapter and terraform/oci, and derives the resource `campaign` tag
 * from the apply id. v3 apply-id stamps must be 20261129 or later (v3 runs
 * on a later day than v2); v1 and v2 ids are unaffected. Scenario keys,
 * ladder, timings, load scripts, topology, parser, collect and cleanup are
 * unchanged from 1.9.7. The oci-holdout-v3 scoring rule widens only the
 * app-CPU absolute tolerance to 2.0 pp; that change lives in the v3 prereg
 * and freeze checker, not in the adapter.
 * 1.9.7 admits oci-holdout-v2 apply ids (oci-holdout-v{1|2}-r{1|2}-ad{1|2|3}[a-c]?-YYYYMMDD)
 * in the adapter and terraform/oci, and derives the resource `campaign` tag
 * from the apply id (v1 ids still tag oci-holdout-v1). Scenario keys, ladder,
 * timings, load scripts, topology, parser, collect, cleanup and scoring are
 * unchanged from 1.9.6 (17376407). v2 apply-id stamps must be 20261124 or
 * later (v2 runs on a later day than v1); v1 ids are unaffected.
 * 1.9.6 parses OCI raw evidence on Python 3.6 (no fromisoformat), compares
 * measurement windows in integer nanoseconds, and emits a specific reason
 * after OCI_RAW_EVIDENCE_INVALID. Both k6 summary shapes are accepted; the
 * launch command uses the frozen handleSummary only. A controller may
 * archive raw artifacts before the parser runs. Load scripts, preregistration,
 * Terraform, predictions, and scoring formulas are unchanged.
 * 1.9.5 checks OCI Load Balancer's live shape-name response field. Compute
 * shape checks, topology, workload, timing, predictions and scoring are unchanged.
 * 1.9.4 corrects OCI MySQL's live data-storage-size-in-gbs response field and
 * admits only the three local Ed25519 host-key states to guarded cleanup.
 * Successful empty OCI CLI backup lists are recognized explicitly; errors
 * remain inconclusive and can never be reported as zero backups.
 * No workload, topology, prediction, scoring or frozen-input changes.
 * 1.9.3 generates per-instance OCI SSH host identities in Terraform and supplies
 * them through cloud-init. The launcher pins known_hosts from authenticated
 * Terraform output before its first connection, without serial-console trust.
 * No engine, workload, prediction, timing, scoring or topology change.
 * 1.9.2 requires terraform/oci mysql_version (8.x, no default) and resolves it
 * before apply from a read-only `oci mysql version list`: newest 8.4.x, else
 * newest 8.x, else refuse. The chosen exact version is recorded in evidence.
 * The measurement pin is this pull request's merge commit, superseding
 * 72ede655 after a pre-rung MySQL 8.x postcondition fault with no
 * measurements. Kevin's approval to pin without editing the frozen
 * preregistration still applies. AWS and GCP keys, request mixes, timings,
 * scoring, and the 1.9.1 password rules are otherwise unchanged.
 * 1.9.1 meets OCI MySQL HeatWave admin-password rules in terraform/oci:
 * 8–32 characters with at least one uppercase, lowercase, numeric, and
 * special character (`special = true`, min_*, and an OCI-accepted
 * override_special that is safe for shell, EnvironmentFile, and the Node
 * mysql password field). The measurement pin is this pull request's merge
 * commit; Kevin approved pinning without editing the frozen preregistration.
 * AWS and GCP keys, request mixes, timings, scoring, and the 1.9.0 OCI
 * harness behavior are otherwise unchanged.
 * 1.9.0 pins the oci-holdout-v1 harness: terraform/oci and the OCI run/collect
 * adapter for oci-holdout-{10,100,500,1000} (us-ashburn-1, ladder
 * 10→100→500→1000 enforced, 300s warmup and 900s steady, load/oci-holdout.js,
 * apply id oci-holdout-v1-r{1|2}-ad{1|2|3}[a-c]?-YYYYMMDD). Run and collect
 * are supported. The measurement pin is this harness merge commit; paid apply
 * still needs separate approval. AWS and GCP keys, request mixes, timings,
 * Terraform, scoring, and cleanup are unchanged.
 * 1.8.0 registers the oci-holdout-v1 keys oci-holdout-{10,100,500,1000}
 * (us-ashburn-1, ladder 10→100→500→1000 enforced, 300s warmup and 900s
 * steady, load/oci-holdout.js = the lean request function under each key's
 * own SCENARIO value, apply id
 * oci-holdout-v1-r{1|2}-ad{1|2|3}[a-c]?-YYYYMMDD) as catalog entries only.
 * There is no OCI harness on this version: run and collect refuse every OCI
 * key with OCI_HARNESS_NOT_PINNED before any cloud call. AWS and GCP keys,
 * request mixes, timings, Terraform, scoring, and cleanup are unchanged.
 * 1.7.5 accepts gcp-holdout-v2 campaign IDs
 * (gcp-holdout-v2-r{1|2}[a-c]?-YYYYMMDD) on the existing
 * gcp-holdout-{300,400,500} keys and labels collect notes from the ID.
 * Zone suffixes remain a/b/c only. Request mix, timings, Terraform,
 * scoring, the 1.7.4 backend-health gate, gcp-fit-v1 behavior,
 * gcp-holdout-v1 IDs, and AWS behavior are unchanged.
 * 1.7.4 adds a GCP pre-load backend-health gate: run refuses to start k6 until
 * every MIG backend in the external HTTP load balancer backend service is
 * HEALTHY for 60 consecutive seconds. A timeout is a replaceable pre-rung
 * runner fault (GCP_BACKEND_HEALTH_TIMEOUT) and records a redacted health
 * snapshot plus timestamps in adapter state and collect evidence. Existing
 * scenario keys, request mix, timings, Terraform, scoring, and AWS behavior
 * are unchanged. Test adapter-state files are isolated per test.
 * 1.7.3 registers the gcp-holdout-v1 keys gcp-holdout-{300,400,500}
 * (ladder 300→400→500, 300s warmup and 900s steady) on the unchanged
 * gcp-fit-v1 topology, with holdout ID validation and collect labeling.
 * Request mix, timings, Terraform, scoring, gcp-fit-v1 behavior, and AWS
 * behavior are unchanged.
 * 1.7.2 changes GCP collector transport only: billing runs through
 * `bq query --use_legacy_sql=false` and Monitoring through the timeSeries.list
 * REST API (the gcloud routes the collector called do not exist), and VM CPU
 * series are selected raw by instance_id resolved from the existing role/test_id
 * labels. SQL, filters' semantics, windows, alignment and calculations are
 * unchanged; AWS behavior is unchanged. Historical artifacts keep their versions.
 * 1.7.1 fixes SSM truncation in DB-saturation collect using immutable,
 * SHA256-verified gzip snapshots and bounded redaction-safe hex chunks.
 * Measurement scripts, workload settings, and historical artifact versions are unchanged.
 * 1.7.0 adds the typical-dbsat-v1 keys typical-dbsat-{2x,3x,4x}-{300,...,1500}
 * (ascending ladder 300→1500, prefix-enforced; app_count 2/3/4), steady-window
 * P95 computed on the generator at collect, partial-step (breach) metadata,
 * RDS Performance Insights per-minute DB load by wait type, app pool-wait
 * metrics from /api/metrics, and an optional second generator. Other keys are
 * unchanged.
 * 1.6.1 records measurementSha on typical-p95-v1 collects only, from
 * CWM_MEASUREMENT_SHA and the app /api/meta gitSha. Those two must agree.
 * Other keys do not gain that field. 1.6.0 added the typical-p95-v1 keys
 * typical-p95-{1x,2x,3x}-{300,200,100}, the reverse ladder 300→200→100,
 * and gzipped k6 request-level output for those keys. It does not add a
 * k6 threshold. 1.5.0 added the
 * typical-scale-v1 keys typical-scale-{1x,2x,3x}-{100,200,300} and
 * APP_COUNT_MISMATCH when the live app count differs from the key.
 * Existing typical keys expect 2 app servers. Scale-v1 artifacts stay at
 * 1.5.0. 1.4.0 added the typical stability holdouts; those artifacts stay
 * at 1.4.0. Campaign typical-v1-20260927c was collected on 1.3.0.
 */
export const ADAPTER_VERSION = '1.19.0';

/** Cleanup revision the application worker uses to destroy already-provisioned campaigns. */
export const PINNED_CLEANUP_REVISION = 'e95c5319b5c7b9cbd934735241b355df4144cab0';

export const PRIMARY_REGION = 'us-east-1';
export const SECOND_REGION = 'us-west-2';
export const TYPICAL_REGION = 'us-east-2';
