# k8s-footprint LiteLLM v1.116.0 refresh: run report

Measurement pin a03dffe295419ef8909428201fa6145dacb5e367, checkout 7914983e5db8e807c202a6abd226445cd7bb2118, adapter 1.19.0. Code unchanged. Not scored or aggregated.

## Applies (all us-central1-c, no replacements)

| Apply id | Collect | Stages |
|---|---|---|
| k8s-litellm-refresh-r1-std2-20261230 | valid true, problems none, all input checks true | 5 of 5 |
| k8s-litellm-refresh-r2-std2-20261230 | valid true, problems none, all input checks true | 5 of 5 |
| k8s-litellm-refresh-r3-std2-20261230 | valid true, problems none, all input checks true | 5 of 5 |

r1 passed the one-time verification gate. containerd recorded the index digest.

## Spend

- Estimate $0.63 (8.24 VM-hours; $25 cap). The billing export had no rows for these applies when checked.

## Cleanup

- Each apply: terraform destroy exit 0, empty state, sweep and leftover check clean.
- Final sweeps (about 6:30 pm Eastern Dec 30): all exit 0; zero cwm-bench instances and zero k3s networks, disks, firewall rules or addresses. The 14 older reserved addresses are untouched.
- Still due: this refresh's 24-hour sweep at or after 2026-12-31T22:29:37Z (6:30 pm Eastern Dec 31).
- Also still due: the wave 2 24-hour sweep at or after 2026-12-31T17:17:46Z (12:18 pm Eastern Dec 31).
