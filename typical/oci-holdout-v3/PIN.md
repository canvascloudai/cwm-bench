# oci-holdout-v3 measurement pin

**Pending.** The measurement pin is the merge commit of the pull request that adds this directory (adapter **1.9.8**). A follow-up pull request writes that SHA here. **No apply is allowed until that follow-up merges** and Kevin gives the single paid go.

Adapter 1.9.8 differs from the oci-holdout-v2 pin `9141f808bf545481f0a3621739cc4b93c6908074` (adapter 1.9.7) only in:

- the accepted apply-id form (`oci-holdout-v{1|2|3}-…`) in the adapter and in `terraform/oci/variables.tf`;
- a check that v3 apply-id stamps are `20261129` or later (v1 and v2 ids are unaffected);
- the `campaign` tag, already derived from the apply id, now also tags `oci-holdout-v3`;
- the version number, tests and documentation.

Load scripts, parser, collect, cleanup, topology and timings are unchanged. The only scoring change is the 2.0 pp app-CPU tolerance declared in this campaign's preregistration. Frozen prediction values are byte-identical to the v2 freeze (engine 1.2.89). Never pool measurements from different pins.
