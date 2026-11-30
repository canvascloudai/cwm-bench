# oci-holdout-v3 raw-archive recheck

Both redacted archives were downloaded as 18 parts, hashed, concatenated and extracted before this PR. The archive bytes themselves are not committed.

## Hashes (verified)

- Part SHA-256 and sizes: **18/18** match `r1-ARCHIVE-PARTS.json` and `r2-ARCHIVE-PARTS.json`.
- Full archives match the manifests:
  - r1 `a59d124df6e8589f180d6f37fd36be236256068f5e9f1eaa4b6217f14547d5ca` (212,211,157 bytes)
  - r2 `1864ef2bf5564c958ce1a5a91ee1095489e7a354cf9a8a64a5e42df40bbf6504` (212,641,014 bytes)

Packaged `k6.json.gz` and `summary.json` SHA-256 values match each archive manifest's `derivativeSha256`. Collect `rawSha256` / `summarySha256` and manifest `sourceSha256` are declared to refer to private original bytes and differ. The k6 and summary redaction maps are empty; because recomputed metrics bit-match the collects, that byte difference is inferred to be packaging (recompression or re-serialization), not a change to scored samples.

## Privacy scan

Pass, including an explicit decompressed scan of all eight k6 payloads. No unredacted cloud identifiers, tenancy identifiers, fingerprints, key material, account identifiers, emails or IPv4 addresses were found. Identifier fields in the collects are `REDACTED` placeholders. The two allowed public compartment cues used elsewhere in this repository do not appear in these redacted archives.

## Controller

`controller.py` is not present in either archive. The declared SHA-256 `f6f8d1f10963de21e2a4e819c292ebda972f0c046e352a39596302c1f06a43f9` remains a declaration only.

## Raw recompute

Scored P50, P95, P99, throughput and loss were recomputed from raw k6 points with adapter 1.9.8 `oci-raw.py`: nearest-rank index `ceil(n × p) − 1`, restricted to `phase=steady` and `startedAt+300s ≤ t < startedAt+1200s`, throughput = completions / 900. They are not taken from the k6 aggregated `summary.json`. App CPU was recomputed from raw 1-minute monitoring points with the adapter rule `t ≥ start` and `t+60s ≤ end`, then the mean of the two node means.

All eight rungs bit-match the collect steady and whole windows. App CPU matches the collect averages except for IEEE-754 residuals of at most 2e-15, which do not change any score. Every rung still scores 100 under the v3 rule. The tight margins in `RESULTS.md` are unchanged.

**Verdict remains VERIFIED.**
