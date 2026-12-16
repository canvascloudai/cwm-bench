# Runbook for CanvasCloudAI: cwm-bench "typical" campaign (typical-v1)

Audience: the CanvasCloudAI campaign runner. It explains what cwm-bench is, then gives the exact steps.
Frozen workload definition: `typical/PREREGISTRATION.md` in the repo. Read sections 2, 6 and 10 of it before starting.

Placeholders you must fill in:
- `<SHA>`: the exact cwm-bench commit Kevin gives you. It must contain `typical/PREREGISTRATION.md`. A branch name is not accepted, and the app refuses to boot from one.
- `<CAMPAIGN>`: a campaign slug, for example `typical-v1-20261001`.

## 1. What cwm-bench is (short)

- `terraform/` builds one fixed AWS stack:
  - an internal ALB
  - 2 × m5.large app servers
  - a db.r5.large MySQL 8.0 database
  - a c6i.xlarge load generator running k6

  Every resource is tagged `Project=cwm-bench` and `TestId=<CAMPAIGN>`.
- At boot, each app server downloads cwm-bench at `<SHA>`, seeds MySQL, and starts the app. With `app_profile=typical` and `app_workers=2` it runs the RealWorld-style typical workload in 2 Node worker processes.
- `scripts/worker-adapter.mjs` is the only interface you drive. It has three commands, and each prints one JSON object on stdout:
  - `wait-ready`: checks the stack is healthy and that every app server reports the expected profile.
  - `run --scenario <key>`: starts k6 on the generator through AWS SSM and waits for it to finish. That takes about 20 minutes (5 min warmup plus 15 min steady).
  - `collect --scenario <key>`: pulls CloudWatch and the k6 summary into one run document.
- Nothing is invented. Missing data stays `null`, and an incomplete required collect fails.

## 2. Prerequisites

- An AWS account Kevin controls, with credentials allowed to create and destroy EC2, VPC, ELBv2, RDS, IAM roles and instance profiles, SSM parameters and CloudWatch dashboards. Also read access to CloudWatch metrics, and SSM `SendCommand`.
- **Region: us-east-2.** Set it everywhere (section 3).
- Tools: Terraform 1.9.8 (pinned in `terraform/.terraform-version`), Node 20, git, AWS CLI v2.
- Cost guard:
  - No budget alert and no time limit. Take as long as the runs need.
  - Expected spend [estimate]: about USD 0.63 per hour while the stack is up at list price (ALB 0.0225 + 2 × m5.large 0.096 + db.r5.large 0.24 + c6i.xlarge about 0.17, the last one unverified).
  - Tear down as soon as the last run is collected or the campaign stops for any reason. Do not leave the stack up between sessions.
- One isolated working directory per campaign. Do not share it with any other campaign (terraform/README.md, "work-directory isolation").

## 3. Setup

```bash
git clone https://github.com/canvascloudai/cwm-bench.git cwm-bench-<CAMPAIGN>
cd cwm-bench-<CAMPAIGN>
git checkout --detach <SHA>
test -f typical/PREREGISTRATION.md
mkdir -p out

export AWS_REGION=us-east-2
export AWS_DEFAULT_REGION=us-east-2
export CWM_CAMPAIGN_ID=<CAMPAIGN>
unset CWM_RUN_ID CWM_WARMUP CWM_DURATION   # use the defaults: 5m warmup, 15m steady

# Local sanity check (no AWS calls)
(cd app-typical && npm ci --omit=dev --ignore-scripts && npm run check)
node scripts/worker-adapter.mjs wait-ready --json > out/00-capability.json
```

In `out/00-capability.json`, confirm that `supportedScenarios` contains the five `typical-*` keys in section 5, the four holdout keys in section 10, the nine `typical-scale-*` keys in section 11, and the nine `typical-p95-*` keys in section 12. Record `adapterVersion` (`1.6.1` on this revision; `1.6.0` was the p95 wiring before the measurement-SHA fix). The recorded `typical-v1-20260927c` campaign remains adapter `1.3.0`. The recorded holdouts remain adapter `1.4.0`. The recorded scale-v1 campaign remains adapter `1.5.0`.

## 4. Provision (typical profile, us-east-2)

```bash
cd terraform
terraform init
terraform plan \
  -var='region=us-east-2' \
  -var='test_id=<CAMPAIGN>' \
  -var='app_profile=typical' \
  -var='app_workers=2' \
  -var='app_source_git_ref=<SHA>' \
  -out=tfplan
terraform apply tfplan
terraform output -json > ../out/01-terraform-outputs.json
cd ..
date -u +%Y-%m-%dT%H:%M:%SZ > out/01-apply-finished-utc.txt
```

- Do not change any other variable. Instance types, count, pool size and `max_connections` are all part of the frozen topology.
- Record `resolved_ami_id` from the outputs.

## 5. Readiness

```bash
node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
```

Continue only if all of these hold:
- `ok` is true.
- `appNodes` has one entry per app server. Each entry's `profile` is `"typical"`, `workers` is 2, and `gitSha` equals `<SHA>`.

Readiness retries normal bootstrap for up to 20 minutes. The typical seed is larger than lean's, so a long boot is normal. If readiness fails, go to section 8 (teardown). Do not start a run.

## 6. Runs: exact order

Run these in this order, one at a time, all in the same apply:

| # | Scenario key | Total RPS | Split | Required |
| ---: | --- | ---: | --- | --- |
| 1 | `typical-fit-20` | 20 | fit | yes |
| 2 | `typical-fit-100` | 100 | fit | yes |
| 3 | `typical-fit-200` | 200 | fit | yes |
| 4 | `typical-holdout-300` | 300 | holdout | yes |
| 5 | `typical-saturation-500` | 500 | holdout (diagnostic) | **optional**: only if keys 1-4 all collected OK |

For each key:

```bash
KEY=typical-fit-20   # then typical-fit-100, typical-fit-200, typical-holdout-300, [typical-saturation-500]
node scripts/worker-adapter.mjs run --scenario "$KEY" --json > "out/10-$KEY.run.json"
node scripts/worker-adapter.mjs collect --scenario "$KEY" --json > "out/11-$KEY.collect.json"
```

Check after each key:
- **`run` must have `ok: true`.** If it fails with an SSM or transport error, stop any detached k6:
  ```bash
  CWM_RUN_ID=<runId from the run JSON> node scripts/worker-adapter.mjs teardown --json
  ```
  Then retry the same key **once**. Keep both JSON files; never overwrite them (add `-attempt2` to the file name).
- **`collect` must have `ok: true`.** If a required rung returns `COLLECT_INCOMPLETE`, wait 5 minutes for CloudWatch to catch up and run `collect` once more. If it is still incomplete, record that and move on.
- **Generator CPU in the steady window must not exceed 70%.** If it does, the run is discarded: re-run that key once and keep both results.
- Do not change warmup, duration, RPS or any variable between runs. Do not re-seed.
- A failed or error-heavy run is still a result. Hand it back; do not hide it (PREREGISTRATION section 10).
- `PROFILE_MISMATCH` or `TYPICAL_REGION_CONSTRAINT` means this apply is not `app_profile=typical`, `app_workers=2`, region `us-east-2`. Fix the apply. Do not switch scenario keys to get past it.

## 7. Where results land

- **Structured results:** the `collect` JSON files you saved in `out/`. These are the files to hand back.
- **Raw k6 artifacts** on the generator, at `/opt/cwm-bench/results/raw/<CAMPAIGN>/<runId>/` (`summary.json`, `k6.json`, `runner.log`, `exit.code`). They are destroyed with the stack. Optional: before teardown, copy each `summary.json` into `out/raw/<runId>/` through SSM.
- Nothing is written into the repo's `results/` directory. CI rejects measured run JSON there on purpose.

## 8. Teardown (always, including after any failure)

```bash
cd terraform
terraform destroy \
  -var='region=us-east-2' -var='test_id=<CAMPAIGN>' \
  -var='app_profile=typical' -var='app_workers=2' \
  -var='app_source_git_ref=<SHA>' -auto-approve \
  || ../scripts/terraform-destroy-retry.sh \
       -var='region=us-east-2' -var='test_id=<CAMPAIGN>' \
       -var='app_profile=typical' -var='app_workers=2' \
       -var='app_source_git_ref=<SHA>' -auto-approve
cd ..
```

- RDS deletion can take up to 60 minutes.
- The retry script handles subnet-group, ENI and security-group eventual-consistency races (terraform/README.md). It is cleanup only; succeeding does not mean the campaign succeeded.

Verify that nothing is left, and save the evidence:

```bash
aws resourcegroupstaggingapi get-resources --region us-east-2 \
  --tag-filters Key=TestId,Values=<CAMPAIGN> --output json > out/90-leftover-tagged.json
aws rds describe-db-instances --region us-east-2 \
  --query "DBInstances[?contains(DBInstanceIdentifier, 'cwm-bench')].[DBInstanceIdentifier,DBInstanceStatus]" \
  --output json > out/91-leftover-rds.json
aws ec2 describe-instances --region us-east-2 \
  --filters Name=tag:TestId,Values=<CAMPAIGN> Name=instance-state-name,Values=pending,running,stopping,stopped \
  --output json > out/92-leftover-ec2.json
date -u +%Y-%m-%dT%H:%M:%SZ > out/93-destroy-finished-utc.txt
```

The tagging API can briefly list resources that have just been deleted. Re-check after 15 minutes if anything appears. If real resources remain after that, report them to Kevin by ID. Do not delete anything by hand outside Terraform unless Kevin says so.

## 9. What to hand back to Kevin

Send one archive of `out/`, plus a short note. The archive contains:
- `00-capability.json`, `01-terraform-outputs.json`, `01-apply-finished-utc.txt`, `02-wait-ready.json`
- For every attempt of every key: `10-<key>.run.json` and `11-<key>.collect.json`, including failed or discarded attempts
- Optional `raw/<runId>/summary.json`
- `90`–`93` teardown evidence

The note states:
1. `<SHA>`, `<CAMPAIGN>`, region, `resolved_ami_id`, `adapterVersion`
2. Apply start and end, and destroy end, in UTC
3. Every attempt in order, with `ok` and any error code; which runs were discarded and why
4. Generator CPU peak per run
5. Whether the optional 500 RPS rung was run
6. Confirmation that no tagged resources remain (or the IDs of any that do)

Do not summarize or interpret the metrics. Kevin publishes them against the pre-registered analysis plan.

## 10. Day and region holdouts (separate from the typical-v1 ladder)

These keys are not part of section 6. There are two applies, each with its own terraform working directory and campaign slug. On each apply, run the 100 RPS key and then the 300 RPS key before destroy. Destroy the stack between the two applies. Do not run them inside the typical-v1 apply, and do not change instance types, pool size, workers, the request mix, warmup, or duration. Analysis is `typical/PREREGISTRATION.md` section 12. Parent id for the pair: `typical-holdouts-v1-YYYYMMDD`.

The later-day fit date is the typical-v1 fit UTC date **2026-09-27** (`typical-v1-20260927c`). The UTC day of that apply must be later. Both keys on that apply use the same date.

One attempt per key. Rerun only if generator CPU in the steady window exceeds about 70%, or for a documented infrastructure failure. Keep every attempt (add `-attempt2` to the file name; do not overwrite).

### 10.1 Later day (us-east-2): `typical-later-day` then `typical-later-day-300`

```bash
git clone https://github.com/canvascloudai/cwm-bench.git cwm-bench-typical-later-day-YYYYMMDD
cd cwm-bench-typical-later-day-YYYYMMDD
git checkout --detach <SHA>
mkdir -p out

export AWS_REGION=us-east-2
export AWS_DEFAULT_REGION=us-east-2
export CWM_CAMPAIGN_ID=typical-later-day-YYYYMMDD
export CWM_FIT_CAMPAIGN_DATE=2026-09-27
unset CWM_RUN_ID CWM_WARMUP CWM_DURATION

cd terraform
terraform init
terraform apply \
  -var='region=us-east-2' \
  -var='test_id=typical-later-day-YYYYMMDD' \
  -var='app_profile=typical' \
  -var='app_workers=2' \
  -var='app_source_git_ref=<SHA>'
cd ..

node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
node scripts/worker-adapter.mjs run --scenario typical-later-day --json > out/10-typical-later-day.run.json
node scripts/worker-adapter.mjs collect --scenario typical-later-day --json > out/11-typical-later-day.collect.json
node scripts/worker-adapter.mjs run --scenario typical-later-day-300 --json > out/10-typical-later-day-300.run.json
node scripts/worker-adapter.mjs collect --scenario typical-later-day-300 --json > out/11-typical-later-day-300.collect.json
```

Destroy this work directory with section 8 (`region=us-east-2`, `test_id=typical-later-day-YYYYMMDD`) only after both keys are collected, and before starting the other apply.

`LATER_DAY_CONSTRAINT` means the UTC day is not after 2026-09-27, or `CWM_FIT_CAMPAIGN_DATE` was not set. Do not switch the key to `typical-fit-100` or `typical-holdout-300` to get past it. `TYPICAL_REGION_CONSTRAINT` means this apply is not us-east-2.

### 10.2 Second region (us-west-2): `typical-second-region` then `typical-second-region-300`

Use a new clone or a fresh terraform directory. Do not reuse the us-east-2 state.

```bash
git clone https://github.com/canvascloudai/cwm-bench.git cwm-bench-typical-second-region-YYYYMMDD
cd cwm-bench-typical-second-region-YYYYMMDD
git checkout --detach <SHA>
mkdir -p out

export AWS_REGION=us-west-2
export AWS_DEFAULT_REGION=us-west-2
export CWM_CAMPAIGN_ID=typical-second-region-YYYYMMDD
unset CWM_RUN_ID CWM_WARMUP CWM_DURATION CWM_FIT_CAMPAIGN_DATE

cd terraform
terraform init
terraform apply \
  -var='region=us-west-2' \
  -var='test_id=typical-second-region-YYYYMMDD' \
  -var='app_profile=typical' \
  -var='app_workers=2' \
  -var='app_source_git_ref=<SHA>'
cd ..

node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
node scripts/worker-adapter.mjs run --scenario typical-second-region --json > out/10-typical-second-region.run.json
node scripts/worker-adapter.mjs collect --scenario typical-second-region --json > out/11-typical-second-region.collect.json
node scripts/worker-adapter.mjs run --scenario typical-second-region-300 --json > out/10-typical-second-region-300.run.json
node scripts/worker-adapter.mjs collect --scenario typical-second-region-300 --json > out/11-typical-second-region-300.collect.json
```

Destroy with section 8, substituting `region=us-west-2` and `test_id=typical-second-region-YYYYMMDD` in the terraform vars and in the leftover AWS checks, only after both keys are collected.

`SECOND_REGION_CONSTRAINT` means this apply is not us-west-2. Other typical keys in us-west-2, including `typical-fit-100` and `typical-holdout-300`, fail with `TYPICAL_REGION_CONSTRAINT`. Do not point those keys at us-west-2.

## 11. App-server count change (typical-scale-v1)

These nine applies are not part of section 6 or section 10. The frozen plan is `typical/scale-v1/PREREGISTRATION.md`. Predictions are already frozen in `typical/scale-v1/predictions/predictions.json` (engine 1.2.14). Do not re-query the live engine to score them. Do not change instance types, pool size, workers, the request mix, warmup, or duration. The only topology variable is `app_count`.

`<SHA>` is the commit that contains `typical/scale-v1/PREREGISTRATION.md`. `<AMI>` is one id for all nine applies. Resolve it once before session 1:

```bash
aws ssm get-parameter \
  --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
  --region us-east-2 \
  --query Parameter.Value --output text
```

Pass that same `-var ami_id=<AMI>` on every apply. Record it in the campaign note. This runbook does not name an AMI, because the wiring commit did not query AWS.

### 11.1 Session order (Latin square)

Three sessions. Each session is one repetition of each app count. Each count takes each position once. Sessions may fall on different UTC days.

| Session | 1st apply | 2nd apply | 3rd apply |
| --- | --- | --- | --- |
| S1 (rep 1) | 2× | 1× | 3× |
| S2 (rep 2) | 1× | 3× | 2× |
| S3 (rep 3) | 3× | 2× | 1× |

Apply id: `typical-scale-${N}x-r${K}-YYYYMMDD`, where `K` is the repetition (1, 2, or 3) and `YYYYMMDD` is the UTC date of that apply. Parent id: `typical-scale-v1-YYYYMMDD` using the UTC date of the first apply. Each apply is a fresh clone and a fresh terraform state. Destroy before the next apply.

On every apply the ladder is 100, then 200, then 300, on that same stack.

### 11.2 One apply

```bash
APPLY=typical-scale-${N}x-r${K}-YYYYMMDD
git clone https://github.com/canvascloudai/cwm-bench.git cwm-bench-$APPLY && cd cwm-bench-$APPLY
git checkout --detach <SHA> && test -f typical/scale-v1/PREREGISTRATION.md && mkdir -p out
export AWS_REGION=us-east-2 AWS_DEFAULT_REGION=us-east-2 CWM_CAMPAIGN_ID=$APPLY
unset CWM_WARMUP CWM_DURATION CWM_FIT_CAMPAIGN_DATE
node scripts/worker-adapter.mjs wait-ready --json > out/00-capability.json
cd terraform && terraform init && terraform apply \
  -var='region=us-east-2' -var="test_id=$APPLY" -var='app_profile=typical' -var='app_workers=2' \
  -var="app_count=$N" -var="ami_id=<AMI>" -var='app_source_git_ref=<SHA>'
terraform output -json > ../out/01-terraform-outputs.json && cd ..
node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
aws rds describe-db-instances --region us-east-2 --query "DBInstances[?contains(DBInstanceIdentifier,'cwm-bench')].EngineVersion" > out/03-rds-engine-version.json
for RPS in 100 200 300; do
  KEY=typical-scale-${N}x-$RPS
  export CWM_SCENARIO=$KEY CWM_RUN_ID=$KEY-r$K
  node scripts/worker-adapter.mjs run --scenario $KEY --json > out/10-$KEY.run.json
  # Set CWM_RUN_STARTED_AT and CWM_RUN_ENDED_AT from the generator started_at / completed_at
  # before collect. Unset, collect falls back to a trailing 40-minute window and will
  # include the previous rung.
  node scripts/worker-adapter.mjs collect --scenario $KEY --json > out/11-$KEY.collect.json
done
```

Do not change any other variable: instance types, `app_pool_size`, `mysql_max_connections`, `name_prefix`, warmup, duration.

Gates (stop or record):

- After apply: `topology_declaration.app_count` is N, `app_instance_ids` has length N, `resolved_ami_id` is `<AMI>`, and `ami_source` is `variable`.
- After wait-ready: `ok`, adapterVersion `1.5.0`, and N `appNodes`, each `typical` / 2 workers / `<SHA>`.
- After each run: `ok: true` and `adapterVersion` `1.5.0`.
- After each collect: `ok`, `complete`, `identityMatches`, `invented: false`, generator CPU in the steady window at or below 70%, and `terraformOutputs.topology_declaration.app_count` is N. The collect window must cover only that rung. `collectionWindow()` falls back to a trailing 40-minute window when `CWM_RUN_STARTED_AT` / `CWM_RUN_ENDED_AT` are unset. Started back-to-back, that window would span the previous rung. Check `cloudwatch.window.source` is `persisted-run`, or that the window bounds match the run.
- `APP_COUNT_MISMATCH` means the live app count is not the key's count. Do not switch to another typical key to get past it. Existing typical keys, including `typical-holdout-300`, also expect 2 app servers.

Re-run rules are `typical/scale-v1/PREREGISTRATION.md` §8.2. Errors, saturation, and slow rungs are never re-run. Keep every attempt (`-attempt2`).

### 11.3 Destroy and the cleanup lock

Destroy with section 8, using `region=us-east-2`, `test_id=$APPLY`, and the same `-var` set (`app_count`, `ami_id`, `app_profile`, `app_workers`, `app_source_git_ref`).

The holdouts ended with the runner's strict safety lock retained: tag inventory still listed resources that direct checks then classified as terminated or not-found (`typical/campaign/typical-holdouts-v1-20261006/README-execution.md`). Between these nine applies, do the section 8 leftover checks (EC2 non-terminated, RDS, volumes, security-group rules). Proceed when every ARN classifies as terminated or not-found, and record that classification on the apply. Do not wait for an empty tag inventory, and do not delete anything by hand outside Terraform.

## 12. P95 model validation (typical-p95-v1)

These nine applies are not part of section 6, section 10, or section 11. The frozen plan is `typical/p95-v1/PREREGISTRATION.md`. The candidate predictions are frozen in `typical/p95-v1/predictions/model-predictions.csv`. Do not recompute them and do not query a live engine to score them. The engine baseline is frozen in `typical/p95-v1/predictions/engine-baseline/` (engine 1.2.18, `predictions.json`). `<SHA>` / `measurement_sha` is the merge commit of the adapter 1.6.1 provenance fix on main, not `68b5fa2`. Do not apply on any other SHA. Do not change instance types, pool size, workers, the request mix, warmup, or duration.

`<AMI>` is one id for all nine applies. Resolve it once before session 1 and record it in the campaign note. This runbook does not name an AMI, because the wiring commit did not query AWS.

```bash
aws ssm get-parameter \
  --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
  --region us-east-2 \
  --query Parameter.Value --output text
```

Pass that same `-var ami_id=<AMI>` on every apply.

### 12.1 Session order (Latin square, 3 UTC days)

Each config runs once per day and once in each daily slot. A replacement apply goes at the end of the same day if time allows, otherwise first on the next day. A fourth UTC day is only for replacements.

| Slot | Day A | Day B | Day C |
| --- | --- | --- | --- |
| 1 | 1×-r1 | 2×-r2 | 3×-r3 |
| 2 | 2×-r1 | 3×-r2 | 1×-r3 |
| 3 | 3×-r1 | 1×-r2 | 2×-r3 |

Apply id / `test_id`: `typical-p95-${N}x-r${K}-YYYYMMDD`, where `K` is 1, 2, or 3 and `YYYYMMDD` is the UTC date of that apply. A replacement adds one letter (`r1a`). Parent id: `typical-p95-v1-YYYYMMDD` using the UTC date of the first apply. Each apply is a fresh clone, a fresh terraform state, and the standard seed. Destroy before the next apply.

On every apply the ladder is 300, then 200, then 100, on that same fresh stack. Do not set `CWM_LADDER` to any other order.

### 12.2 One apply

```bash
APPLY=typical-p95-${N}x-r${K}-YYYYMMDD
git clone https://github.com/canvascloudai/cwm-bench.git cwm-bench-$APPLY && cd cwm-bench-$APPLY
git checkout --detach <SHA> && test -f typical/p95-v1/PREREGISTRATION.md && test -f typical/p95-v1/predictions/engine-baseline/predictions.json && mkdir -p out
export AWS_REGION=us-east-2 AWS_DEFAULT_REGION=us-east-2 CWM_CAMPAIGN_ID=$APPLY CWM_MEASUREMENT_SHA=<SHA>
unset CWM_WARMUP CWM_DURATION CWM_FIT_CAMPAIGN_DATE CWM_LADDER
node scripts/worker-adapter.mjs wait-ready --json > out/00-capability.json
cd terraform && terraform init && terraform apply \
  -var='region=us-east-2' -var="test_id=$APPLY" -var='app_profile=typical' -var='app_workers=2' \
  -var="app_count=$N" -var="ami_id=<AMI>" -var='app_source_git_ref=<SHA>'
terraform output -json > ../out/01-terraform-outputs.json && cd ..
node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
aws rds describe-db-instances --region us-east-2 \
  --query "DBInstances[?contains(DBInstanceIdentifier,'cwm-bench')].{id:DBInstanceIdentifier,version:EngineVersion}" \
  > out/03-rds-engine-version.json
for RPS in 300 200 100; do
  KEY=typical-p95-${N}x-$RPS
  export CWM_SCENARIO=$KEY CWM_RUN_ID=$KEY-r$K
  node scripts/worker-adapter.mjs run --scenario $KEY --json > out/10-$KEY.run.json
  # Set CWM_RUN_STARTED_AT and CWM_RUN_ENDED_AT from the generator started_at / completed_at
  # before collect. Unset, collect falls back to a trailing 40-minute window.
  node scripts/worker-adapter.mjs collect --scenario $KEY --json > out/11-$KEY.collect.json
done
```

Record the RDS `EngineVersion` string from `out/03-rds-engine-version.json` on the apply. A version change mid-campaign is a confound, not an invalidation.

Do not change any other variable: instance types, `app_pool_size`, `mysql_max_connections`, `name_prefix`, warmup, or duration. Do not add a k6 threshold. The runner gzips `k6.json` to `k6.json.gz` next to `summary.json`. Event-loop lag and mysql2 pool-wait log lines are not instrumented.

Gates, checked before the next rung where the collect is in hand (`typical/p95-v1/score_p95_v1.py` implements the same rules):

- After apply: `topology_declaration.app_count` is N, `app_instance_ids` has length N, `resolved_ami_id` is `<AMI>`, and `ami_source` is `variable`.
- After wait-ready: `ok`, adapterVersion `1.6.1`, and N `appNodes`, each `typical` / 2 workers / `<SHA>`.
- After each run: `ok: true`, `adapterVersion` `1.6.1`, `ladder` `[300,200,100]`, and `rung_pos` 1 then 2 then 3. `ladder_history` is the rungs completed on this apply.
- After each collect: `ok`, `identityMatches`, `invented: false`, `measurementSha` equal to `<SHA>`, `latency.untaggedAggregate` true, and `latency.p95Ms` equal to the untagged `http_req_duration` aggregate. `MEASUREMENT_SHA_MISMATCH` means `CWM_MEASUREMENT_SHA` and the app `/api/meta` gitSha disagree. `artifacts.requestLevelRaw.present` is true (`k6.json.gz`). `cloudwatch.window.source` is `persisted-run` and the window covers only that rung. `terraformOutputs.topology_declaration.app_count` is N.
- Generator: CPU mean over the steady window at or below 70%, and `dropped_iterations` at or below 0.5% of scheduled iterations (target RPS × 1,050). If generator CPU is still missing after the CloudWatch re-collects below, the rung passes this check only when dropped iterations are within that limit and peak VUs stayed under the pre-allocated VU budget.
- `APP_COUNT_MISMATCH` means the live app count is not the key's count. Do not switch to a fit, holdout, or scale key. `REUSED_KEY` means this test id was pointed at one of those keys. `LADDER_ORDER` means the rung is not the next step of 300 → 200 → 100. `TEST_ID_MISMATCH` means the apply id does not match `typical-p95-{1x|2x|3x}-r{1..3}-YYYYMMDD`.

### 12.3 Invalidation and pause

Re-run rules are `typical/p95-v1/PREREGISTRATION.md` §7.7. Rungs inside an apply are never re-run. A failed generator check, identity mismatch, missing k6 summary, or incomplete ladder replaces the whole apply (letter suffix). CloudWatch gaps are re-collected up to twice with explicit `CWM_RUN_STARTED_AT` / `CWM_RUN_ENDED_AT`; the k6 summary stays. A steady `http_req_duration` sub-metric, or `latency.p95Ms` that is not the untagged aggregate, invalidates the apply and pauses the campaign. Missing `k6.json.gz` in two or more applies pauses the campaign. At most 6 replacement applies, and a soft cap of $40 total AWS spend. If a seventh replacement would be needed or the next apply would pass $40: pause, destroy any live stack, and ask Kevin whether to raise the budget or stop. The result is `PARTIAL: budget exhausted` only if he stops. Applies on different SHAs are never pooled. Score with `python3 typical/p95-v1/score_p95_v1.py` against the frozen CSV and the frozen engine file. Do not query the live engine.

### 12.4 Destroy

Destroy with section 8, using `region=us-east-2`, `test_id=$APPLY`, and the same `-var` set (`app_count`, `ami_id`, `app_profile`, `app_workers`, `app_source_git_ref`). Run the section 8 leftover checks immediately and again after 15 minutes. Proceed when every ARN classifies as terminated or not-found. Do not delete anything by hand outside Terraform.

## 13. DB breakpoint discovery (typical-dbsat-v1)

Separate from sections 6, 10, 11 and 12. The frozen plan is `typical/dbsat-v1/PREREGISTRATION.md` (r4). Controller 1.1.0 behaviour (breach stop, recovery, confirmation mode, spend guard, pause-and-ask) is `typical/dbsat-v1/CONTROLLER-SPEC.md`; the controller is yours, not in this repo. Engine 1.2.21 predictions are frozen in `typical/dbsat-v1/predictions/engine-1.2.21/` and are descriptive only: do not query a live engine during the campaign. Score only with `python3 typical/dbsat-v1/score_dbsat_v1.py`.

`<SHA>` / `measurement_sha` is the merge commit of the dbsat-v1 wiring PR on main (it changes `app-typical/`, so the p95-v1 SHA is not valid here). `<AMI>` is resolved once as in section 12 and reused on every apply.

### 13.1 Dry run first (unscored, before the campaign)

One apply, `APPLY=typical-dbsat-4x-d1-YYYYMMDD`, `N=4`, `-var generator_count=1`, the full ladder 300 → 1500 with section 13.3 commands. Check generator validity on every step (CONTROLLER-SPEC §5). If any step is generator-invalid, first raise `CWM_VU_PRE_S` / `CWM_VU_MAX_S`; if steps are still invalid, the whole campaign uses `-var generator_count=2`. Commit the dry-run evidence and the decision (generator count and VU values) before session 1. Those values are frozen after that.

### 13.2 Session order (Latin square)

| Slot | Day 1 | Day 2 | Day 3 (optional) |
| --- | --- | --- | --- |
| 1 | 2×-r1 | 4×-r2 | overflow / replacements |
| 2 | 3×-r1 | 2×-r2 | |
| 3 | 4×-r1 | 3×-r2 | |

Apply id / `test_id`: `typical-dbsat-${N}x-r${K}-YYYYMMDD` (K = 1 or 2; a replacement adds a letter, `r1a`). Parent id `typical-dbsat-v1-YYYYMMDD` (UTC date of the first apply). Rep k of N+1 is paired with rep k of N (same day where possible). Confirmation applies are `typical-dbsat-${N}x-c1-YYYYMMDD`, run back to back on one UTC day in the order 2× → 3× → 4× (CONTROLLER-SPEC §3).

### 13.3 One apply

```bash
APPLY=typical-dbsat-${N}x-r${K}-YYYYMMDD
git clone https://github.com/canvascloudai/cwm-bench.git cwm-bench-$APPLY && cd cwm-bench-$APPLY
git checkout --detach <SHA> && test -f typical/dbsat-v1/PREREGISTRATION.md && test -f typical/dbsat-v1/predictions/engine-1.2.21/predictions.json && mkdir -p out
export AWS_REGION=us-east-2 AWS_DEFAULT_REGION=us-east-2 CWM_CAMPAIGN_ID=$APPLY CWM_MEASUREMENT_SHA=<SHA>
export CWM_VU_PRE_S=<frozen> CWM_VU_MAX_S=<frozen>
unset CWM_WARMUP CWM_DURATION CWM_FIT_CAMPAIGN_DATE CWM_LADDER CWM_STOP_REASON
node scripts/worker-adapter.mjs wait-ready --json > out/00-capability.json
cd terraform && terraform init && terraform apply \
  -var='region=us-east-2' -var="test_id=$APPLY" -var='app_profile=typical' -var='app_workers=2' \
  -var="app_count=$N" -var="ami_id=<AMI>" -var='app_source_git_ref=<SHA>' \
  -var='performance_insights_enabled=true' -var="generator_count=<frozen>"
terraform output -json > ../out/01-terraform-outputs.json && cd ..
node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
aws rds describe-db-instances --region us-east-2 \
  --query "DBInstances[?contains(DBInstanceIdentifier,'cwm-bench')].{id:DBInstanceIdentifier,version:EngineVersion,pi:PerformanceInsightsEnabled}" \
  > out/03-rds-engine-version.json
# controller: idle baseline (04) and pre-ladder 100 RPS probe (05), CONTROLLER-SPEC §2
for RPS in 300 500 700 900 1100 1300 1500; do
  KEY=typical-dbsat-${N}x-$RPS
  export CWM_SCENARIO=$KEY CWM_RUN_ID=$KEY-r$K
  node scripts/worker-adapter.mjs run --scenario $KEY --json > out/10-$KEY.run.json   # controller watches per-minute breach meanwhile
  # Set CWM_RUN_STARTED_AT / CWM_RUN_ENDED_AT, then wait ≥ 1 minute past the end so the last pool-metrics minute is closed.
  node scripts/worker-adapter.mjs collect --scenario $KEY --json > out/11-$KEY.collect.json
  # stop the sweep if the run returned stepStatus "overload observation"
done
```

Gates (in addition to section 12.2, with adapterVersion `1.7.0` and the dbsat ladder):

- After apply: `performance_insights_enabled` true, `rds_resource_id` set, `generator_instance_ids` has `generator_count` entries, `app_instance_ids` has N.
- After each run: `ladder` `[300,500,700,900,1100,1300,1500]`, `rung_pos` 1…7 in order, `stepStatus` `complete` or `overload observation`, `generators` equals `generator_instance_ids`.
- After each collect: `complete` true (otherwise re-collect up to twice; see `missing`), `measurementSha` equal to `<SHA>`, `dbsat.steadyP95.present`, `dbsat.performanceInsights.available`, `dbsat.poolMetrics.available` on every node with gitSha `<SHA>`, `dbsat.partialStep.stepStatus` matching the run.
- `TEST_ID_MISMATCH` means the apply id is not `typical-dbsat-{2x|3x|4x}-{r1|r2|c1|d1}[letter]-YYYYMMDD`.

### 13.4 Breach, recovery, replacement, budget

As CONTROLLER-SPEC §1–§4 and prereg §7. In short: 3 consecutive steady minutes > 5% errors or > 2 s P95 stop the step and the sweep (`teardown` with `CWM_STOP_REASON=breach`). A workload-triggered breach or a recovery failure is valid overload evidence and **never** authorizes a replacement. Replacements (letter suffix, at most 6) only for collection failure, a generator-invalid step, data still missing after re-collects, or infra/harness errors. Soft cap **$60** projected: pause and ask Kevin, never auto-stop. Destroy per section 8 with the same `-var` set, including `performance_insights_enabled` and `generator_count`.

### 13.5 IAM

The runner identity additionally needs `pi:GetResourceMetrics` (plus `pi:DescribeDimensionKeys`, `pi:ListAvailableResourceMetrics`) on `arn:aws:pi:us-east-2:<ACCOUNT>:metrics/rds/*`, and `rds:DescribeDBInstances`. Policy JSON: CONTROLLER-SPEC §6.

## 14. Prepared-statement cap holdout (typical-dbsat-pscap16k-2x-v1)

Authority: `typical/dbsat-pscap16k-2x-v1/PREREGISTRATION.md`. Everything is as for `typical-dbsat-conn-2x-v1.1` except `mysql_max_prepared_stmt_count = 16382`.

- Apply IDs: `typical-dbsat-pscap16k-2x-r{1,2}[letter]-YYYYMMDD`. IDs are never reused. Replacements use the next letter.
- Terraform: `-var mysql_max_prepared_stmt_count=16382`. All other variables are as conn-2x-v1.1. `wait-ready` rejects a pscap16k ID unless 16382 is declared. It also checks the live parameter group (16382, `in-sync`) even though 16382 is the engine default.
- Ladder: 300 → 500 → 700 → 900 → 1100 → 1300 → 1500. Steps are 300 s warmup + 900 s steady, with the 15 s observer polls. Stop at the §3.1 breach.
- Runner: unlimited CPU-credit mode for the whole campaign, and runner-side faults are invalid reps (prereg §5.5, §7.1).
- Budget: soft cap $25. At the cap, pause and ask Kevin. Never auto-stop.
- Evidence path: `typical/campaign/<apply-id>/`. Redact AWS account, resource and ARN IDs.

## 15. Prepared-statement cap holdout (typical-dbsat-pscap24630-2x-v1)

Authority: `typical/dbsat-pscap24630-2x-v1/PREREGISTRATION.md`. Everything is as for `typical-dbsat-pscap16k-2x-v1` (§14) except `mysql_max_prepared_stmt_count = 24630`.

- Apply IDs: `typical-dbsat-pscap24630-2x-r{1,2}[letter]-YYYYMMDD`. IDs are never reused. Replacements use the next letter.
- Terraform: `-var mysql_max_prepared_stmt_count=24630`. All other variables are as conn-2x-v1.1 (2× m5.large, pool 250 per app server, db.r5.large, `max_connections = 500`). `wait-ready` rejects a pscap24630 ID unless 24630 is declared. It also checks the live parameter group (24630, `in-sync`).
- Ladder: 300 → 500 → 700 → 900 → 1100 → 1300 → 1500. Steps are 300 s warmup + 900 s steady, with the 15 s observer polls. Stop at the §3.1 breach. Inter-rung gaps are not paced, and nothing may be delayed or retried in a way that changes timing (prereg §5.4). Record for every rung the generator `actualStartedAt` (workload start; the first rung's is t = 0) and `completed_at` (workload stop; `persistedBoundaries` for a breached rung). Journal `startedAt` is only the dispatch time and `stoppedAt` is only the breach declaration (prereg §5.2).
- Verdict (prereg §5.4–§5.5): at each rung's workload start, before any outcome, write and hash the schedule-conditioned forecast with `predict.mjs forecastRecord` (frozen formula, t = 0 at the first rung's generator start, observed windows of earlier rungs, the rung's observed start, gaps excluded; no measured count or connection is an input). PASS needs the first errno 1461 inside the rung whose forecast predicts the crossing, with no 1461 and no forecast crossing in an earlier rung, in both valid reps. There is no timing tolerance. An adjacent rung is FAIL. A gap or boundary-straddling onset, or a valid early stop before the predicted rung ends with no 1461, is NOT ASSESSABLE and is **not replaced**. Replacements (max 2, one at a time, none after a valid FAIL) are only for INVALID reps, i.e. independently established execution faults (prereg §5.10, §7). The state-anchored forecast and timing errors are descriptive only. Score with `score.mjs`, not in the runner. Never change the controller to continue past a breach without pausing (parent §7.1).
- Runner: unlimited CPU-credit mode for the whole campaign, and runner-side faults are invalid reps (prereg §5.10, §7).
- Budget: soft cap $25. At the cap, pause and ask Kevin. Never auto-stop.
- Evidence path: `typical/campaign/<apply-id>/`. Redact AWS account, resource and ARN IDs.

## 16. GCP fit calibration (gcp-fit-v1)

This is not part of sections 6 or 10–15. It is **fit / calibration** data, not a holdout. The plan is `typical/gcp-fit-v1/PREREGISTRATION.md`. Do not score it against an AWS fit and do not call it a holdout.

The runner **does not use GitHub**. It does not clone, fetch, or open a browser session against GitHub. It runs from the **pinned merged commit** you were given (a full checkout of that SHA, already on disk). A branch name is not a pin. `<SHA>` below means that commit. `<PROJECT>` is the project id Kevin gives you at run time. Do not write `<PROJECT>`, a project number, a service-account email, or a billing account id into the repo.

### 16.1 Step 1 — validate, plan, and a zero-cost dry run, then stop

Do this before any apply. Then **stop for review**. Do not apply in this step.

```bash
cd terraform/gcp
terraform init -backend=false -input=false
terraform validate
terraform plan \
  -var="project_id=<PROJECT>" \
  -var='region=us-central1' \
  -var='zone=us-central1-a' \
  -var='app_image=<PINNED_IMAGE>' \
  -var='test_id=gcp-fit-v1-plan-review' \
  -var='app_profile=typical' \
  -var='app_workers=2' \
  -var="app_source_git_ref=<SHA>" \
  -out=/tmp/gcp-fit-v1.tfplan
terraform show -json /tmp/gcp-fit-v1.tfplan > /tmp/gcp-fit-v1.plan.json
```

Zero-cost dry run, from the pinned checkout, with no cloud calls except what `terraform plan` itself makes. Do not set `CWM_GCP_BILLING_EXPORT_TABLE` yet. From the repo root:

```bash
export CWM_CAMPAIGN_ID=gcp-fit-v1-r1-YYYYMMDD
export CWM_SCENARIO=gcp-fit-200
export CWM_RUN_ID=gcp-fit-200-r1
node scripts/worker-adapter.mjs wait-ready --json > /tmp/gcp-fit-v1-capability.json
```

Confirm `supportedScenarios` contains `gcp-fit-200`, `gcp-fit-400`, and `gcp-fit-600`, and that `adapterVersion` is `1.9.2` (1.9.2 requires and resolves an OCI MySQL 8.x `mysql_version` before apply; 1.9.1 meets OCI MySQL HeatWave admin-password rules; 1.9.0 pins the oci-holdout-v1 harness and supports run/collect, and changes no GCP or AWS behavior; 1.8.0 registered the catalog-only oci-holdout-v1 keys; 1.7.5 accepts gcp-holdout-v2 campaign IDs on the existing gcp-holdout-300/400/500 keys; 1.7.4 added the pre-load GCP backend-health gate; existing gcp-fit-v1 keys, gcp-holdout-v1 IDs, and AWS behavior stay accepted). Also confirm `gcp-holdout-300`, `gcp-holdout-400`, and `gcp-holdout-500` are present.

Check the installed tools and live API availability with the same authorized
GCP credentials before any paid apply:

```bash
GOOGLE_CLOUD_PROJECT=<PROJECT> node scripts/gcp-preflight.mjs --json > /tmp/gcp-fit-v1-api-preflight.json
```

Require `ok: true`. This checks the real gcloud command, a `bq query
--use_legacy_sql=false --dry_run` of `SELECT 1`, and a read-only Cloud Monitoring
`timeSeries.list` request using the existing app CPU filter. It does not create
resources, run load, query billing-export rows, or change measurement windows.
Authentication and API/permission failures are preflight failures, not a reason
to skip collection or manufacture missing metrics. The collector uses `bq query`
for billing and the Monitoring REST API for time series; SSH still uses gcloud.

VM CPU collection resolves the original `role` and `test_id` labels through
Compute Engine instance inventory, then requests raw Monitoring series using
the matching numeric instance IDs. It does not add alignment, reducers, or
change the original measurement interval or calculations. Inventory is
paginated and identity-checked; empty, partial, conflicting, or in-window
replacement inventories fail closed during collection.

Before apply, zero matching campaign VMs is expected. Preflight separately
checks the label-inventory API and a raw, metric-type-only Monitoring read
over its availability window. This proves API availability, not a completed
measurement: `measurementCollectionValidated` remains `false`. Collection
never falls back to that broad availability query when no campaign VM matches.

Stop. Hand Kevin the plan JSON and the capability JSON. Do not apply, do not start k6, and do not create a billing export query until he says to continue.

### 16.2 One apply (only after review)

Apply id / `test_id`: `gcp-fit-v1-r${K}-YYYYMMDD` (`K` is 1 or 2). A whole-apply replacement adds one letter (`r1a`, then `r1b`, then `r1c`). At most three replacements per rep. Parent id: `gcp-fit-v1-YYYYMMDD` using the UTC date of the first apply.

```bash
cd terraform/gcp
terraform apply \
  -var="project_id=<PROJECT>" \
  -var='region=us-central1' \
  -var='zone=us-central1-a' \
  -var='app_image=<PINNED_IMAGE>' \
  -var="test_id=gcp-fit-v1-r${K}-YYYYMMDD" \
  -var='app_profile=typical' \
  -var='app_workers=2' \
  -var="app_source_git_ref=<SHA>"
terraform output -json > ../out/01-terraform-outputs.json
cd ..
export CWM_TERRAFORM_DIR="$PWD/terraform/gcp"
export GOOGLE_CLOUD_PROJECT=<PROJECT>
export CLOUDSDK_COMPUTE_REGION=us-central1
export CWM_CAMPAIGN_ID=gcp-fit-v1-r${K}-YYYYMMDD
export CWM_MEASUREMENT_SHA=<SHA>
export CWM_GCP_BILLING_EXPORT_TABLE=<BILLING_EXPORT_TABLE>
node scripts/worker-adapter.mjs wait-ready --json > out/02-wait-ready.json
for RPS in 200 400 600; do
  KEY=gcp-fit-$RPS
  export CWM_SCENARIO=$KEY CWM_RUN_ID=$KEY-r$K
  node scripts/worker-adapter.mjs run --scenario $KEY --json > out/10-$KEY.run.json
  # Set CWM_RUN_STARTED_AT and CWM_RUN_ENDED_AT to the steady window
  # (exclude the 300 s warmup) before collect.
  node scripts/worker-adapter.mjs collect --scenario $KEY --json > out/11-$KEY.collect.json
done
```

`collect` prints a document that matches `schema/run.schema.json`. `split` is `fit`. Do not wrap it again.

Gates:

- Plan: region `us-central1`, MIG size 2, machine type `n2-standard-2`, Cloud SQL `MYSQL_8_0` / `db-custom-2-13312` (13 GiB; db.r5.large is 16 GiB), `max_connections` 500, prepared-statement flag omitted at 16382.
- After wait-ready: `ok`, `cloud` `gcp`, profile `typical`, workers 2, `gitSha` `<SHA>`.
- After each run: `ok`, ladder `[200,400,600]`, `rung_pos` 1 then 2 then 3.
- After each collect: `isExample` false, `split` `fit`, steady p50/p95/p99 present, `latency.source` `k6`, error classes present, `cost.source` `bigquery_billing_export` when the export table is set.

A runner fault replaces the whole apply (letter suffix, max 3). Do not re-run one rung in place. Workload errors stay on the apply.

### 16.3 Spend and cleanup

Keep a running sum of billed cost. The cap is **$60**. When `spendCapDecision` would return `action: "pause"`, stop, leave the question for Kevin, and do not apply the next rep. `autoStop` is false. Do not invent a stop.

```bash
cd terraform/gcp
terraform destroy \
  -var="project_id=<PROJECT>" \
  -var='region=us-central1' \
  -var='zone=us-central1-a' \
  -var='app_image=<PINNED_IMAGE>' \
  -var="test_id=$APPLY" \
  -var='app_profile=typical' \
  -var='app_workers=2' \
  -var="app_source_git_ref=<SHA>" \
  -auto-approve
cd ..
export CWM_TEST_ID=$APPLY
scripts/gcp-cleanup-sweep.sh > out/90-sweep-immediate.json
# 24 hours later, same command:
scripts/gcp-cleanup-sweep.sh > out/91-sweep-24h.json
```

The sweep is cleanup only. It is not a campaign result. Do not delete leftovers by hand unless Kevin says so. Redact project ids, project numbers, service-account emails, and billing account ids before anything is published.

## 17. OCI measured holdout (oci-holdout-v1)

Authority for this campaign is `typical/oci-holdout-v1/PREREGISTRATION.md`, run from the pinned merged commit recorded in `typical/oci-holdout-v1/PIN.md`. A branch name is not a pin. Kevin explicitly approved using that pin without editing the frozen preregistration. Paid apply still needs Kevin's campaign go.

Before any plan or apply, resolve `mysql_version` with a read-only list. From the pinned checkout, with `CWM_OCI_COMPARTMENT_ID` set to the runtime compartment (do not write that id into the repo or the evidence):

```bash
node scripts/oci-select-mysql-version.mjs > out/oci-mysql-version.json
```

The helper calls `oci mysql version list` only. It selects the newest listed **8.4.x** version; if none exists, the newest listed **8.x**; if no 8.x exists, it exits nonzero and you must not apply. Put the exact `mysqlVersion` from that JSON into the private `runtime.tfvars.json` as `mysql_version`. Terraform has no default. Keep the JSON in the campaign evidence. Never hard-code a version in the module.


The rest of this section mirrors the preregistration's **Runner standing approvals and decision table**. If the two ever differ, the preregistration wins. Ask Kevin only for the items listed there.

### Runner standing approvals and decision table

This section is the complete list of when the runner acts and when it asks Kevin. It does not change the topology, ladder, timing, scoring, frozen predictions, or load-balancer bandwidth above. If a rule or row covers the situation, act on it; do not ask for confirmation of a listed action. Ask only for the items in the stop-and-ask list (item 13).

#### Standing rules

**1. One go covers the whole campaign.** Kevin's single paid-run approval, given after the prereg and harness-pin pull requests merge, covers r1 and r2, every allowed replacement, and all cleanup. Once that go is given, do not ask again before r2. Run r2 automatically on a different calendar day (America/New_York), at least 12 hours after r1 ends. The Ladder section still requires the two reps to fall on different UTC days; wait until both that requirement and the 12-hour / ET-day rule are satisfied.

**2. Transient errors are retried automatically with backoff.** This covers API throttling, 5xx responses, and read timeouts. Control-connection or SSH drops reconnect with backoff for up to about 10 minutes. Never stop k6: it runs independently on the generator. After reconnecting, wait for the completion marker. Stop only if the generator VM is gone or k6 exits nonzero. Record each reconnect in the evidence.

**3. Stockouts** (E4 or MySQL.2 out of capacity) are AD-specific and transient:

- Destroy the partial stack and verify it is gone, then do a fresh apply in the next AD (AD-1, then AD-2, then AD-3).
- Record the AD used.
- Stockouts do not count toward the deterministic-error guard.
- Pause and ask only if stockouts alone use up the replacement allowance before any rung is measured, or if all three ADs are out.

**4. Deterministic errors.** If two consecutive attempts fail with the same deterministic error (quota, an API not enabled, permission, or validator), stop and report. Do not spend further replacements on it.

**5. Quota or limit exceeded.** Submit an OCI limit-increase request (to at least 2× the plan's need) and verify live headroom before the next apply. Never delete unrelated resources. Waiting on the request is a pause, not a failure, and not a reason to ask. If two consecutive apply attempts then fail with that same deterministic quota error, stop and report (item 4).

**6. Runner self-fixes are allowed without asking,** as long as they live outside cwm-bench and leave the protocol and measurements unchanged. This covers launcher or controller bugs, retries, state isolation, and archive splitting. Record the controller hash in the evidence. Any change to cwm-bench code needs a new pin pull request, which the runner delivers as a patch. The runner never edits the merged prereg.

**7. Version drift outside the prereg's pins** (OCI MySQL patch version, OS image patch, OCI provider patch): accept it if the major and minor versions match the prereg (MySQL 8.x, Node 20, k6 v0.54.0 exact), and record the exact versions. Anything else is a stop-and-ask.

**8. Faults and replacements.** A pre-rung or runner-side fault means destroying the stack and replacing the whole apply, up to 3 per rep. A 4th pauses and asks. Workload errors and saturation are results, not faults: never retry a rung because of its results.

**9. Spend.** The $25 soft cap pauses and asks; it never auto-stops or destroys mid-rung. The budget alerts are informational only.

**10. Cleanup is fully autonomous.**

- After each campaign: destroy, run the sweep, run the sweep again 24 hours later, and check backups.
- Retry destroy-only cleanup every 2 hours until it is clean.
- Delete CWM simulations the runner creates.
- Only pause and ask if a resource still cannot be deleted after 24 hours.

**11. Evidence delivery.**

- Deliver results as archives, split into parts under 25 MB, each with sha256.
- Deliver code changes as patch files.
- Redact OCIDs, the key, the fingerprint, and account IDs (keep only the last 6 characters where an ID is needed).
- The runner never contacts GitHub.

**12. Ambiguity rule.** If something is not covered, follow this preregistration text first, then the gcp-holdout-v2 precedent. Record the deviation and the reasoning in the evidence, and continue. Only ask about what is listed in item 13.

**13. The complete list of reasons to stop and ask Kevin:**

- the paid go itself
- the cap being reached
- stockouts exhausting the replacements before a measurement, or all three ADs out
- a 4th replacement
- two consecutive identical deterministic errors
- version drift beyond the major/minor pins
- any change to the topology, ladder, timing, or scoring
- a resource that cannot be cleaned up after 24 hours
- anything that would require deleting resources the run did not create

#### Decision table

| Situation | Action | Ask Kevin? |
| --- | --- | --- |
| Paid-run approval after the prereg and harness-pin PRs merge | This is the single go. It covers r1, r2, allowed replacements, and cleanup. Do not apply before it. | **Yes — this is the go** |
| r2 scheduling after r1 ends | Run automatically on a different America/New_York calendar day, at least 12 hours later, and on a different UTC day as required by the Ladder section. | No |
| API throttling, 5xx, or read timeout | Retry automatically with backoff. | No |
| Control-connection or SSH drop | Reconnect with backoff for up to about 10 minutes. Never stop k6. After reconnecting, wait for the completion marker. Record the reconnect. | No |
| Generator VM gone, or k6 exits nonzero | Stop that attempt. Treat it as a runner fault and follow the replacement rule. | No, unless it is a 4th replacement |
| E4 or MySQL.2 stockout | Destroy the partial stack, verify it is gone, then a fresh apply in the next AD (AD-1 → AD-2 → AD-3). Record the AD. Do not count it toward the deterministic-error guard. | No, unless stockouts alone exhaust replacements before any rung is measured, or all three ADs are out |
| Quota or limit exceeded | Submit an OCI limit-increase request to at least 2× the plan's need. Verify live headroom before the next apply. Never delete unrelated resources. Waiting is a pause, not a failure, and not a reason to ask. | No |
| Two consecutive identical deterministic errors (quota, API not enabled, permission, or validator) | Stop and report. Do not spend further replacements. | **Yes** |
| Runner-side launcher/controller bug, retry, state isolation, or archive split that lives outside cwm-bench and does not change the protocol or measurements | Self-fix without asking. Record the controller hash in the evidence. | No |
| Change to cwm-bench code | Deliver a patch for a new pin pull request. Never edit the merged prereg. | No — deliver the patch; do not edit the repo |
| Version drift that still matches the major/minor pins (MySQL 8.x, Node 20, k6 v0.54.0 exact) | Accept it. Record the exact versions. | No |
| Version drift beyond those pins | Stop and report. | **Yes** |
| Pre-rung or runner-side fault | Destroy the stack and replace the whole apply, up to 3 per rep. | No for the 1st–3rd; **Yes** for a 4th |
| Workload errors, saturation, or a slow rung | Record as results. Never retry a rung because of its results. | No |
| $25 soft cap reached | Pause. Do not auto-stop or destroy mid-rung. Budget alerts are informational only. | **Yes** |
| Cleanup after each campaign | Destroy, sweep, sweep again 24 hours later, and check backups. Retry destroy-only cleanup every 2 hours until clean. Delete CWM simulations the runner created. | No, unless a resource still cannot be deleted after 24 hours (**Yes**) |
| Evidence and patches | Archives split into parts under 25 MB, each with sha256. Code changes as patch files. Redact OCIDs, the key, the fingerprint, and account IDs to the last 6 characters. Never contact GitHub. | No |
| Situation not covered here | Follow this preregistration first, then the gcp-holdout-v2 precedent. Record the deviation and the reasoning, and continue. | No, unless it is one of the stop-and-ask items |
| Change to the topology, ladder, timing, or scoring | Do not make the change. | **Yes** |
| Deleting resources the run did not create | Do not delete them. | **Yes** |

## 18. K3s control plane under queued-job bursts (k3s-burst-fit-v1, k3s-burst-holdout-v1)

Authority is `typical/k3s-burst-fit-v1/PREREGISTRATION.md` and `typical/k3s-burst-holdout-v1/PREREGISTRATION.md`. If this section disagrees with them, they win. This is fit data (the fit campaign) and holdout data (the holdout campaign) for a new workload class. It is not part of sections 6 or 10–17 and is never pooled with them.

**Adapter 1.11.0 runs and collects these keys.** Adapter 1.10.0 was catalog-only and refused them with `K3S_HARNESS_NOT_PINNED`. **Do not apply** until the campaign's `PIN.md` records the K3s harness merge commit, its before- or after-fit predictions are frozen, and Kevin gives the paid go.

The mechanics follow section 16 (no GitHub at run time, pinned full checkout, `<PROJECT>` and the billing table supplied at run time and never written anywhere), with these differences:

- **Separate working directory** from any OCI work, with every `OCI_*` and `CWM_OCI_*` variable unset. Never run alongside OCI work.
- `CWM_TERRAFORM_DIR=<checkout>/terraform/gcp-k3s` and `CWM_HARNESS=gcp-k3s`. Terraform version: `terraform/gcp-k3s/.terraform-version`.
- Plan-review step (zero cost, then stop for review):

```bash
cd terraform/gcp-k3s
terraform init -backend=false -input=false
terraform validate
terraform plan -var="project_id=<PROJECT>" -var='zone=us-central1-c' -var='machine_type=e2-medium' \
  -var='image=<PINNED_IMAGE>' -var='test_id=k3s-burst-fit-v1-plan-review' \
  -var="app_source_git_ref=<SHA>" -out=/tmp/k3s-burst.tfplan
terraform show -json /tmp/k3s-burst.tfplan > /tmp/k3s-burst.plan.json
cd ../..
node scripts/worker-adapter.mjs wait-ready --json > /tmp/k3s-burst-capability.json
GOOGLE_CLOUD_PROJECT=<PROJECT> node scripts/gcp-preflight.mjs --k3s-burst > /tmp/k3s-burst-preflight.json
```

  Check: the plan has exactly one `google_compute_instance.node` with the right machine type and one `google_compute_instance.driver` in the same zone, and no load balancer, database or instance group; the capability JSON lists the five `k3s-burst-*` keys and the adapter version named in the preregistration; preflight is `ok: true`. Hand Kevin the three JSON files and stop.
- **One apply per rep and arm**, ladder ascending inside the apply: fit 10 → 20 → 40, holdout 30 → 50. Apply id `k3s-burst-{fit|holdout}-v1-r{1|2|3}-{med|std2}[a|b|c]-YYYYMMDD`.
- **Per rung**, with `CWM_CAMPAIGN_ID=<apply id>`, `CWM_RUN_ID=<apply id>-<key>`, `CWM_SCENARIO=<key>` and `CWM_MEASUREMENT_SHA=<pin>` set: `node scripts/worker-adapter.mjs run --scenario <key> --json`, then `collect --scenario <key> --json`, before the next rung (the next rung's baseline gate restarts the app and clears its per-job log). `run` passes the K3s-ready gate, then (rungs 2 and 3) the baseline gate, then runs one 22-minute rung on the driver. `collect` copies the rung's raw files to `results/raw/<apply id>/<run id>/` (or `CWM_K3S_RAW_DIR`), records their sha256, and returns a `run-k3s/1` document. Archive that raw directory with the collects.
- **Runner faults** (replace the whole apply, never a result): `K3S_READY_TIMEOUT`, `K3S_BASELINE_GATE_FAILED`, `K3S_RUN_TIMEOUT`, `K6_FAILED`, `K3S_RAW_MISSING` and the raw-incomplete codes from collect. A collect with `validity.valid: false` (driver CPU above 70%) is an invalid rung; report it, do not re-run the rung on the same apply.
- **Hand back raw collects and archives only.** Do not score, compare against predictions or fit anything. Grok Bot scores with the committed `scripts/k3s_burst_score.py` and runs the redaction check.
- **Spend:** soft cap $25 per campaign, pause and ask. **Cleanup:** destroy with the same variables, `scripts/gcp-cleanup-sweep.sh` immediately and after 24 hours, destroy-only.
