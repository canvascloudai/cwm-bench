# oci-holdout-v3 measurement pin

The measurement pin is
**`859a72866c552be89323d32142bbcd0ae48b00f7`**, the PR #79 merge commit on
`canvascloudai/cwm-bench` main, adapter **1.9.8**.
This PIN follow-up must merge before paid v3 r1/r2, followed by the owner's
separate paid go.

Adapter 1.9.8 differs from the oci-holdout-v2 pin `9141f808bf545481f0a3621739cc4b93c6908074` (adapter 1.9.7) only in:

- the accepted apply-id form (`oci-holdout-v{1|2|3}-…`) in the adapter and in `terraform/oci/variables.tf`;
- a check that v3 apply-id stamps are `20261129` or later (v1 and v2 ids are unaffected);
- the `campaign` tag, already derived from the apply id, now also tags `oci-holdout-v3`;
- the version number, tests and documentation.

Load scripts, parser, collect, cleanup, topology and timings are unchanged. The only scoring change is the 2.0 pp app-CPU tolerance declared in this campaign's preregistration. Frozen prediction values are byte-identical to the v2 freeze (engine 1.2.89, `freeze/predictions.json` SHA-256 `01aa195cdc640f43cf0729e3a08adb4f6fbc6606dabdd23e630dd3deec3b15b2`). Never pool measurements from different pins.
