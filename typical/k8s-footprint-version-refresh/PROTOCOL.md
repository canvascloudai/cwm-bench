# k8s-footprint version refresh: standing preregistration

This is the **standing preregistration** for version refreshes of the Kubernetes runtime footprint catalog. A refresh re-measures one catalog target at a newer stable release with the proven `k8s-footprint-wave1.2` protocol, changing only that target's image. It also defines how the measured drift between two releases decides whether one catalog entry may cover a range of releases.

It is a **measurement / calibration protocol, not a blind holdout**. There are no frozen predictions, nothing is scored against a prediction, and cost is not modelled or scored. A refresh produces measured values, their spread across reps, the drift from the earlier measured release, and a range decision. Whether any entry or range is added to a catalog is decided separately after the results are published. Measurements never gate predictions.

The first refresh record is LiteLLM `v1.116.0`: [`litellm/v1.116.0/PIN.md`](litellm/v1.116.0/PIN.md).

## Scope

- **Supported target now:** the `litellm` image, scenario key `k8s-footprint-litellm-refresh` (adapter 1.19.0).
- **Baseline:** `k8s-footprint-wave1.2` (measurement pin `2f9d23611fc4ce40334bb94ccc79f86b432be957`, results in [`../k8s-footprint-wave1.2/results/measurement-20261228/`](../k8s-footprint-wave1.2/results/measurement-20261228/RESULTS.md)) measured LiteLLM `v1.115.1`, K3s `v1.37.3+k3s1` and Argo CD `v3.6.7`. It is the first endpoint for LiteLLM drift.
- Other targets (k3s, Argo CD, and the wave 2 images) can be added to this protocol later by a preregistration change that names their input and baseline. Until then, this protocol covers LiteLLM only.

## Fixed protocol

Every LiteLLM refresh runs the `k8s-footprint-wave1.2` protocol unchanged:

| Piece | Value |
| --- | --- |
| Module | `terraform/gcp-k3s` applied with `footprint_mode = true` (unchanged) |
| Region, zone | `us-central1`; one zone per apply, starting in `us-central1-c`, rotated c, then a, then f on stockout, recorded per apply |
| Node and driver | 1 × `e2-standard-2` node and 1 × `e2-standard-2` driver, same zone; k6 `v0.54.0` |
| OS | Pinned Rocky Linux 9.8 boot image (runtime variable, never committed), cgroup v2 |
| Stages | 1 `bare-os`; 2 `stock-k3s` (K3s `v1.37.3+k3s1`, default install); 3 `argo-cd` (Argo CD `v3.6.7` default install); 4 `litellm-idle`; 5 `litellm-loaded` |
| Timing | Each stage: 300 s settle, then 600 s window at 1 Hz. `litellm-loaded`: 60 s warm-up, then the 600 s window |
| LiteLLM deployment | 1 replica, no database, no resource requests or limits, namespace `cwm-footprint`, the wave 1.2 manifest and config (one model `cwm-stub` routed to the driver stub), `LITELLM_TELEMETRY=False`, `LITELLM_DANGEROUSLY_PERMIT_WEAK_OR_UNSET_MASTER_KEY=true` |
| Load | k6 from the driver at 10 requests/s constant arrival rate against LiteLLM `/v1/chat/completions` through Traefik; fixed-response stub on the driver (50 ms delay); no external LLM calls |
| Code | `footprint-k8s-wave1/` controller, sampler, reducer, manifests, stub, k6 script and driver CPU sampler, reused unchanged through `footprint-k8s-litellm-refresh/` |

The refresh controller renders the wave 1.2 LiteLLM manifest with only the image reference replaced by `docker.io/litellm/litellm:<tag>@<index digest>`.

## The only variable

The only variable is the **LiteLLM image**: its stable tag and the index digest that tag resolves to. The linux/amd64 manifest digest is recorded with it because containerd may report either digest as the pod image id; it is part of the same image identity, not a separate variable.

- The tag must be a stable LiteLLM release tag: `vX.Y.Z`, `X.Y.Z`, or the older `vX.Y.Z-stable`, `vX.Y.Z-stable.N` or `vX.Y.Z-stable.patch.N`. Pre-releases (`-rc.N`, `-dev.N`), `nightly`, `latest` and `main-*` aliases are refused by the adapter and the controller.
- Both digests must be `sha256:` followed by 64 lowercase hex characters, resolved anonymously from the registry for that tag, and the index digest must differ from the amd64 digest.
- The image is pulled as `docker.io/litellm/litellm:<tag>@<index digest>`. The node records the pod image id, and the pin check passes only if it contains the recorded index digest or amd64 digest.
- K3s, Argo CD, the OS image, machine type, zone order, timings, load and manifest stay fixed. If a newer LiteLLM release cannot start with the unchanged manifest and settings, that refresh pauses and reports; changing the manifest or settings is a protocol change, not a refresh.

Each refresh also measures `bare-os`, `stock-k3s` and `argo-cd` under the same fixed versions, so it adds repeat data points for the k3s and Argo CD components at no extra cost. Those repeats are reported beside the wave 1.2 values; they do not replace them.

## Replicates, apply ids and gate

- **3 fresh valid applies** (`r1`, `r2`, `r3`) per refresh, one run each, one apply at a time, with destroy and verified cleanup before the next apply starts. A 3-rep receipt is used rather than a single rep because it gives a receipt-ready catalog entry under the same rule as wave 1.2, and the within-version CPU spread (about 4% for LiteLLM loaded CPU in wave 1.2) is large enough that one rep cannot separate CPU drift from noise.
- **Apply ids:** `k8s-litellm-refresh-r{1|2|3}-std2[a-c]?-YYYYMMDD`, where `YYYYMMDD` is the UTC date the apply starts. Each rep starts suffix-free; `a`, `b`, `c` mark whole-apply replacements within that refresh. Apply ids are never reused across refreshes or campaigns.
- **One-time verification gate on `r1`:** after `r1`'s collect, check that the bare-OS stage ran before K3s was installed, that all five stages were collected in order with the configured settle and window, that the collect is complete, that the recorded LiteLLM input equals the refresh record, and that the pod image id contains the recorded index or amd64 digest. If `r1` passes and is valid, it counts as `r1`. If the gate fails, it is a measurement-code failure: the apply is not replaced, and the refresh pauses and reports.

## Validity

An apply is valid only when its collect has `validity.valid === true`. The pinned reducer and adapter check:

- all five stages collected, in order;
- sampler coverage at least 95% of each window, and window lengths as configured;
- no pod restarts, and all running pods Ready, in every window;
- cgroup v2; no kernel OOM line;
- `pinsMatch`: K3s version, Argo CD manifest sha256, and the LiteLLM image digest equal to the refresh record;
- the LiteLLM input checks (`litellmInputChecks`): the input is the one the run started with, and the recorded pins, rendered manifest and pod image id match it;
- driver CPU below 70% over the `litellm-loaded` window;
- k6 exit 0.

## Aggregation and receipt readiness

- **Catalog value = median of the 3 valid reps**, per quantity. Report min, max and spread (max − min).
- A quantity is **receipt-ready** when all 3 reps are valid and its spread is at most **10% of the median**, or at most **16 MiB** (memory) / **20 millicores** (CPU).
- A quantity that is not receipt-ready is published as measured, and no entry is proposed for it. If the LiteLLM medians violate `loaded.memoryRssMiB >= idle.memoryRssMiB`, no LiteLLM entry is proposed.
- Proposed receipt ids: `k8s-footprint-litellm-refresh-<tag>-<YYYYMMDD>`.
- Aggregation, receipt readiness and the range decision are computed offline from the returned collects and raw archive, never by the runner.

## Version-range rule

The four LiteLLM quantities are idle memory (RSS), idle CPU, loaded memory (RSS) and loaded CPU.

Two measured releases **A** and **B** (A older) are **range-compatible** when all of these hold:

1. Both refreshes (or the wave 1.2 baseline) have 3 of 3 valid reps, and all four quantities are receipt-ready at both endpoints.
2. Both endpoints ran under the same measurement pin of this protocol, or one endpoint is the wave 1.2 baseline. Results from different pins of this protocol are never compared for a range.
3. For **each** of the four quantities, the two medians `a` and `b` satisfy
   `|a − b| <= 0.10 × max(a, b)` **or** `|a − b| <= 16 MiB` (memory) / `20 millicores` (CPU).
   This is the same tolerance as the receipt-readiness spread rule, so a drift no larger than the accepted run-to-run tolerance counts as no material change.

If A and B are range-compatible, one catalog entry **may** cover the stable LiteLLM releases from A through B, using the values of the **newer** endpoint B, with a receipt that lists both endpoints, their medians and the drift of each quantity. The range covers only stable tags between the endpoints; it does not extend past B, and a release outside the measured endpoints keeps exact-tag matching until it is measured.

If any quantity fails, A and B are not range-compatible: each measured release keeps its own entry, and no range is proposed between them.

Limits, stated plainly:

- Releases between A and B are not measured. The rule assumes the footprint does not move outside the endpoint tolerance and back between them. When A and B are more than one minor release apart, the results note that the unmeasured releases in between are covered by assumption.
- A range decision is a catalog proposal. It does not change any catalog by itself.
- The k3s and Argo CD repeats are not used for any range decision.

## Recording each refresh

Each refresh has its own record:

```
typical/k8s-footprint-version-refresh/litellm/<tag>/PIN.md
typical/k8s-footprint-version-refresh/litellm/<tag>/results/<measurement-YYYYMMDD>/
```

`PIN.md` records the tag, index digest, amd64 digest, release date and how the release was confirmed stable, the measurement pin (the merge commit of the harness pull request that added `k8s-footprint-litellm-refresh`), the adapter version, the scenario key, the apply id form, the baseline it is compared with, and the pinned artifact SHA-256s. Results go under `results/` in that folder. A later refresh of another tag adds a new `litellm/<tag>/` folder and does not need a new preregistration, as long as the protocol and the measurement pin are unchanged.

## Runner faults, replacements and stop rules

- **Runner-side faults are invalid reps**, never aggregated. They include a terraform apply error, a gcloud or SSH failure, a lost VM, `FOOTPRINT_READY_TIMEOUT`, `FOOTPRINT_BARE_OS_INVALID`, `FOOTPRINT_STUB_FAILED`, `FOOTPRINT_START_FAILED`, `FOOTPRINT_STAGE_FAILED`, `FOOTPRINT_RUN_TIMEOUT` returned by the adapter, `FOOTPRINT_LOAD_NOT_STARTED`, `FOOTPRINT_REMOTE_OUTPUT_INVALID`, `FOOTPRINT_RAW_MISSING`, `FOOTPRINT_REDUCE_FAILED`, and a collect with `validity.valid` false.
- A runner fault replaces the **whole apply** with a fresh apply (`a`, then `b`, then `c`). Never re-run a stage on the same apply, and never pool stages across applies. At most 3 replacement applies per rep; a fourth fault for the same rep pauses and asks.
- `LITELLM_INPUT_INVALID` or `LITELLM_INPUT_REFUSED` means the inputs do not match the refresh record: pause and report; do not replace.
- A command cut off by a controller, session or workspace restart is not a runner fault: pause and report, and do not replace without a decision.
- **Deterministic stop rule:** stop and report after two consecutive applies fail with the same deterministic error code and message. Stockouts and API 5xx responses are transient.
- **Pause only for:** a measurement-code change, a failed suite, spend over the cap, a cleanup failure, two consecutive identical deterministic errors, a failed one-time verification gate on `r1`, a controller cut-off, or a prereg violation.
- **Runner rules:** no GitHub integration, writes, pull requests or comments; anonymous read-only HTTPS clone only; unlimited CPU-credit (bursting) mode; the runner returns the redacted collect JSONs and raw archive without scoring, aggregation or commentary.

## Redaction

Before publishing, replace the GCP project id and project number, service-account and other account emails, billing account id and billing table name, VM IP addresses, SSH keys, numeric instance ids and numeric network ids with `REDACTED`, including inside gzip files. Redact only inside JSON string values so every JSON file stays valid JSON; never replace a numeric value. The original unredacted archive is kept privately as evidence.

## Spend and cleanup

Soft cap **$25** of billed cost per refresh, **pause and ask**, never auto-stop. Cleanup is destroy-only with the same Terraform variables used to apply, followed by `scripts/gcp-cleanup-sweep.sh`. Zero cwm-bench instances and zero k3s networks, disks, firewall rules and addresses must remain before the next apply and after the refresh. The sweep runs again 24 hours after the final cleanup.

## Measurement pin and code changes

The measurement pin is the merge commit of the harness pull request that added `k8s-footprint-litellm-refresh` (pull request #117), recorded in each refresh `PIN.md`. The VMs fetch that commit as `app_source_git_ref` / `CWM_MEASUREMENT_SHA`.

Any change to measurement code, the manifests, the stub, the load script, the adapter or Terraform after the pin requires a new protocol version with a new pin. Measurements from different pins of this protocol are never pooled. **No paid apply is allowed until this preregistration and the refresh record are merged on `main`, the harness pull request is merged, and a separate paid go is given.**
