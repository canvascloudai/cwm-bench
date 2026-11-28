# OCI holdout v2 — bootstrap amendment

Date: 2026-11-26, before any v2 measurement data collection.
This amends [PREREGISTRATION.md](PREREGISTRATION.md); operational rehearsals
are excluded from holdout evidence.

Bootstrap hardening (DNS wait, Ksplice repo excluded, offline firewall config, bounded timeouts). Operational only; no change to topology, load ladder, measurement, collection or scoring.

## Operational recovery amendment — 2026-11-27

Recorded before valid holdout collection on the new recovery date. Earlier
invalid or incomplete attempts and all rehearsal data remain excluded.

The exact pinned `scripts/lib/adapter/oci-raw.py` runs locally on the privately
retained, SHA-256-verified `k6.json.gz`, `summary.json` and `complete.json`.
The parser bytes, input bytes, identity checks and parser output are unchanged.
There is no remote parser call and no replay of a completed workload.

The approved recovery date fence is `20261127` (UTC). Start fresh r1 no later
than `2026-11-27T18:00:00Z`; r2 follows r1 destroy and a clean immediate sweep.
Both repetitions must finish on `2026-11-27` UTC. If the r1 start cutoff cannot
be met, pause and ask. No backdating or reuse of retired apply IDs.

Before every SSH connection, re-detect the controller's public IPv4 `/32`.
If it changed, update only the existing SSH ingress source rule, retain strict
host-key verification, and record the change privately.

On controller restart, reacquire exclusive ownership and resume from the
durable journal. Re-attach to an existing detached rung and retrieve completed
files; never dispatch its load again. Preserve original timestamps and spend.

The operator waived an additional paid rehearsal after the successful 500 RPS
transport check; no rehearsal data is promoted to holdout evidence.

Retain consumed replacement counts and carry all conservative campaign spend,
including invalid attempts, operational rehearsals and cleanup, forward.
The $100 campaign-total pause-and-ask soft cap and informational $15/$25 alerts
remain unchanged. Operational only: no change to topology, ID grammar, frozen
load ladder or timings, measurement/collection windows, scoring, gates or bands.

## Operational r2 recovery amendment — 2026-11-28

Owner-authorized before the new r2 apply. This supersedes the earlier
20261127 same-day operational fence for r2 only; it does not retrospectively
change or reclassify measurements.

- Completed `oci-holdout-v2-r1-ad1c-20261127` remains the valid r1, unchanged.
- `oci-holdout-v2-r2-ad1-20261127` is invalid due to `MONITORING_COVERAGE`:
  app-1 had 13 eligible CPU points against the unchanged minimum of 14.
  Its interior 20:56 UTC minute was still absent from the one authorized
  historical query at 2026-11-28T17:09:35Z. No invalid r2 data is promoted.
- The fresh r2 date fence is `20261128` UTC. Start the replacement apply no
  later than `2026-11-28T21:00:00Z` and finish its measurement on that UTC day.
  Use a fresh ID under the frozen grammar, with actual timestamps; never reuse
  retired IDs or backdate an execution.
- The owner explicitly authorizes the next r2 replacement apply beyond the
  consumed allowance. Preserve and record prior replacement history; do not
  silently reset counts or broaden this exception to other applies.
- Carry all prior conservative campaign spend, including invalid attempts,
  rehearsals and cleanup, into the replacement execution. The campaign-total
  $100 soft cap remains pause-and-ask, never automatic destroy or continuation.
  Per-rep Terraform budget configuration and informational $15/$25 alerts
  remain unchanged.
- A second `MONITORING_COVERAGE` failure pauses for owner review. Preserve the
  invalid classification and existing cleanup authority and safety rules.
  A failed suite, spend above the cap, cleanup failure or preregistration
  violation also pauses.

The requested execution uses the unchanged locked image, adapter 1.9.7 and
measurement commit `9141f808bf545481f0a3621739cc4b93c6908074`, without a
Terraform overlay. No runner change is authorized by this amendment itself.
No change to topology, load ladder, 300-second warmup, 900-second steady
windows, frozen parser, collection windows, 14-point rule, gates, scoring,
bands, strict SSH host-key verification or private-only credential/state
handling is authorized.

Resume previously paused read-only cleanup observers. Deliver the four new
r2 collect JSONs and redacted raw archive parts each smaller than 25,000,000
bytes. Retain unredacted originals privately. Rehearsal data remains excluded.
