# k3s-burst-fit-v1 frozen predictions

This directory holds the **"before" predictions**: what the current engine predicts for every rung and arm, frozen before the first apply as a record of the existing miss. They are committed in a pull request after the harness merges and before the first apply, and they are never edited after the first apply.

Files, when frozen:

- `predictions.json`: the predictions, in the format below.
- `create-<arm>-<N>.json`: the create inputs sent to the engine for each rung and arm.

## predictions.json

```json
{
  "schema": "cwm-bench/k3s-burst-predictions/v1",
  "campaign": "k3s-burst-fit-v1",
  "kind": "before",
  "frozenAt": "<UTC timestamp ending in Z>",
  "engine": { "version": "<engine version>", "revision": "<engine commit or null>" },
  "createInputs": { "files": ["create-med-10.json", "..."] },
  "flags": {
    "CWM_ENABLE_GCP_FIT_V1": true,
    "CWM_RAMP_GAP_NOT_ERRORS": "<true or false: the production state at freeze>",
    "CWM_ENABLE_OCI_FIT_V1": "<true or false: the production state at freeze>"
  },
  "predictions": [
    { "arm": "med", "burstN": 10, "nodeMemPeakPct": null, "podMemPeakPct": null,
      "probeP95Ms": null, "probeFailureRatePct": null, "oomOrRestart": null }
  ]
}
```

- One row per arm (`med`, `std2`) and burst size (10, 20, 40): six rows.
- A metric the engine does not predict is `null` and is reported as "not predicted". That is part of the existing miss, not a gap to fill by hand.
- All three flags must be explicit booleans. The scorer refuses a file that leaves any of them out or writes them as strings. A flag change between freeze and scoring is reported (`--current-flags`).

Check a file before committing it (no collects needed):

```bash
python3 scripts/k3s_burst_score.py --predictions typical/k3s-burst-fit-v1/freeze/predictions.json
```
