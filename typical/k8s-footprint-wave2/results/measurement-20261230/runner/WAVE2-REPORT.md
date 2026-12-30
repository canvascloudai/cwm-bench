# k8s-footprint-wave2 paid campaign: run report

Pin 24dcbc8a9718792fa92b846704cf3bdac8cae4c8, checkout f069ef9ad6abfa37217083e160d31f7261108da7, adapter 1.18.0. Code unchanged. Not scored or aggregated.

## Applies

| Apply id | Zone | Collect | Counts as |
|---|---|---|---|
| k8s-footprint-wave2-r1-std2-20261229 | us-central1-c | valid, gate passed | r1 |
| k8s-footprint-wave2-r2-std2-20261229 | us-central1-c | valid | r2 |
| k8s-footprint-wave2-r3-std2-20261230 | us-central1-c | none (cut off) | invalid |
| k8s-footprint-wave2-r3-std2a-20261230 | us-central1-c | valid | r3 (replacement) |

- k8s-footprint-wave2-r1-std2-20261229-k8s-footprint-wave2: valid true, problems none, 14 stages, all pin checks true, timing {"sampleIntervalSeconds": 1, "settleSeconds": 300, "warmupSeconds": 60, "windowSeconds": 600}
- k8s-footprint-wave2-r2-std2-20261229-k8s-footprint-wave2: valid true, problems none, 14 stages, all pin checks true, timing {"sampleIntervalSeconds": 1, "settleSeconds": 300, "warmupSeconds": 60, "windowSeconds": 600}
- k8s-footprint-wave2-r3-std2a-20261230-k8s-footprint-wave2: valid true, problems none, 14 stages, all pin checks true, timing {"sampleIntervalSeconds": 1, "settleSeconds": 300, "warmupSeconds": 60, "windowSeconds": 600}

## The invalid r3 apply

A runner workspace restart cut off the controller between 04:17:31Z and 04:18:33Z on Dec 30 (about 11:18 pm Eastern Dec 29), during prometheus-idle. Not a measurement or harness failure. The cause of the restart is unknown. The node later failed prometheus-loaded only because the load-start marker never arrived. The VMs stayed up until the destroy was approved (destroyed 8:47 am Eastern Dec 30). Evidence: out/applies/k8s-footprint-wave2-r3-std2-20261230/ (logs, status, partial raw data).

## Spend

- Estimate: about $3.33 (4 applies, 43.9 VM-hours; $25 cap).
- Billing export so far (partial, usage through 08:00Z Dec 30): r1 $0.46, r2 $0.46, r3 $0.49; r3a not exported yet. The rehearsal ($0.10) is separate.

## Cleanup

- Each apply: terraform destroy exit 0, empty state, sweep and leftover check clean.
- Final sweeps for all four apply ids at 12:17 pm Eastern Dec 30: exit 0; zero cwm-bench instances and zero k3s networks, disks, firewall rules or addresses. The 14 older reserved addresses are untouched.
- Rehearsal 24-hour sweep (r3-std2c-20261229), 12:17 pm Eastern Dec 30: exit 0, clean.
- Wave 1.2 24-hour sweep, 8:26 pm Eastern Dec 29: clean (only the then-running wave 2 r2 listed).
- Still due: wave 2 24-hour sweep at or after 2026-12-31T17:17:46Z (12:18 pm Eastern Dec 31).
