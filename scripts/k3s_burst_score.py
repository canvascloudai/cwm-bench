#!/usr/bin/env python3
"""Score k3s-burst rungs against frozen predictions. Run by Grok Bot, never by
the runner. Implements typical/k3s-burst-fit-v1/PREREGISTRATION.md "Scoring
(fixed here for both k3s-burst campaigns)". Standard library only.

  python3 scripts/k3s_burst_score.py --predictions freeze/predictions.json \
      --raw-root <archive>/raw --collects <dir-or-files...> [--out scores.json]

Measured values are recomputed from each rep's raw files with
scripts/lib/adapter/k3s_metrics.py (the same code the collect used) when
--raw-root is given; a recomputed value that differs from the collect is
reported. No composite score is computed for these campaigns.

predictions.json (cwm-bench/k3s-burst-predictions/v1):
  campaign, kind ("before" | "after-fit"), frozenAt (UTC), engine {version,
  revision}, createInputs, flags {CWM_ENABLE_GCP_FIT_V1, CWM_RAMP_GAP_NOT_ERRORS,
  CWM_ENABLE_OCI_FIT_V1} as explicit booleans (the production state at freeze),
  predictions: one row per arm and burst size with nodeMemPeakPct,
  podMemPeakPct, probeP95Ms, probeFailureRatePct (number or null when the
  engine does not predict it) and oomOrRestart (boolean or null).
  k3s-burst-holdout-v3 rows carry probeP50Ms (required number) as the scored
  probe latency prediction; probeP95Ms is optional there and informational.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FLAGS = ("CWM_ENABLE_GCP_FIT_V1", "CWM_RAMP_GAP_NOT_ERRORS", "CWM_ENABLE_OCI_FIT_V1")
LADDERS = {"k3s-burst-fit-v1": (10, 20, 40), "k3s-burst-holdout-v1": (30, 50),
           "k3s-burst-holdout-v2": (25, 45, 60), "k3s-burst-holdout-v3": (15, 35, 55)}
# k3s-burst-holdout-v2 declares before any run that only rung 3 (N = 60) is
# scored; rungs 1-2 (N = 25, 45) are published as measured, unscored warm-up
# rungs (typical/k3s-burst-holdout-v2/PREREGISTRATION.md). Campaigns not
# listed here score every rung of their ladder, exactly as before.
SCORED_RUNGS = {"k3s-burst-holdout-v2": (60,), "k3s-burst-holdout-v3": (55,)}
# k3s-burst-holdout-v3 scores probe p50 (probe.scored.okP50Ms, the
# nearest-rank median of the successful probes in the scored window) as its
# probe latency metric. Probe p95 is reported for information only, without a
# band, and never enters the pass rule
# (typical/k3s-burst-holdout-v3/PREREGISTRATION.md). Campaigns not listed
# here keep probe p95 as their scored probe latency metric, exactly as before.
P50_CAMPAIGNS = {"k3s-burst-holdout-v3"}
ARMS = ("med", "std2")
REPS = 3
PASS_PCT = 20.0
MARGINAL_PCT = 35.0
PROBE_FAILURE_TOL_PP = 5.0
MEMORY_TOL_PP = 2.0
# Declared here before the measurement pin: a rung is flagged high variance
# when the coefficient of variation of a relative metric across its 3 reps
# exceeds 0.25. Reported only; it never changes a band.
HIGH_VARIANCE_CV = 0.25
RELATIVE = ("nodeMemPeakPct", "podMemPeakPct", "probeP95Ms")
RELATIVE_P50 = ("nodeMemPeakPct", "podMemPeakPct", "probeP50Ms")


def relative_metrics(campaign):
    return RELATIVE_P50 if campaign in P50_CAMPAIGNS else RELATIVE


class PredictionsInvalid(Exception):
    pass


def load_metrics_module():
    spec = importlib.util.spec_from_file_location("k3s_metrics", ROOT / "scripts/lib/adapter/k3s_metrics.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def validate_predictions(doc):
    if doc.get("schema") != "cwm-bench/k3s-burst-predictions/v1":
        raise PredictionsInvalid("schema must be cwm-bench/k3s-burst-predictions/v1")
    campaign = doc.get("campaign")
    if campaign not in LADDERS:
        raise PredictionsInvalid("unknown campaign")
    if doc.get("kind") not in ("before", "after-fit"):
        raise PredictionsInvalid("kind must be before or after-fit")
    if not isinstance(doc.get("frozenAt"), str) or not doc["frozenAt"].endswith("Z"):
        raise PredictionsInvalid("frozenAt must be a UTC timestamp ending in Z")
    engine = doc.get("engine") or {}
    if not engine.get("version"):
        raise PredictionsInvalid("engine.version is required")
    flags = doc.get("flags")
    if not isinstance(flags, dict):
        raise PredictionsInvalid("flags are required")
    for name in FLAGS:
        if not isinstance(flags.get(name), bool):
            raise PredictionsInvalid(f"flags.{name} must be recorded as true or false")
    rows = doc.get("predictions")
    relative = relative_metrics(campaign)
    want = {(arm, n) for arm in ARMS for n in SCORED_RUNGS.get(campaign, LADDERS[campaign])}
    got = {}
    for row in rows if isinstance(rows, list) else []:
        key = (row.get("arm"), row.get("burstN"))
        if key not in want or key in got:
            raise PredictionsInvalid(f"unexpected or duplicate prediction row {key}")
        for metric in relative + ("probeFailureRatePct",):
            value = row.get(metric)
            if campaign in P50_CAMPAIGNS and metric == "probeP50Ms" and (value is None or isinstance(value, bool)):
                raise PredictionsInvalid(f"{key} probeP50Ms is required for {campaign}")
            if value is not None and not isinstance(value, (int, float)):
                raise PredictionsInvalid(f"{key} {metric} must be a number or null")
        if row.get("oomOrRestart") is not None and not isinstance(row.get("oomOrRestart"), bool):
            raise PredictionsInvalid(f"{key} oomOrRestart must be true, false or null")
        got[key] = row
    if set(got) != want:
        raise PredictionsInvalid(f"missing prediction rows {sorted(want - set(got))}")
    return got


def measured_from(collect, raw_root, metrics_module, with_p50=False):
    values = {
        "nodeMemPeakPct": collect["node"]["memory"]["peakUsedPct"],
        "podMemPeakPct": collect["node"]["pod"]["peakPctOfLimit"],
        "probeP95Ms": collect["probe"]["scored"]["okP95Ms"],
        "probeFailureRatePct": collect["probe"]["scored"]["failureRatePct"],
        "oomOrRestart": collect["oom"]["oomOrRestart"],
    }
    if with_p50:
        values["probeP50Ms"] = collect["probe"]["scored"].get("okP50Ms")
    mismatches = []
    if raw_root is not None:
        derived = metrics_module.derive(Path(raw_root) / collect["rawFiles"]["directory"])
        recomputed = {
            "nodeMemPeakPct": derived["node"]["memory"]["peakUsedPct"],
            "podMemPeakPct": derived["node"]["pod"]["peakPctOfLimit"],
            "probeP95Ms": derived["probe"]["scored"]["okP95Ms"],
            "probeFailureRatePct": derived["probe"]["scored"]["failureRatePct"],
            "oomOrRestart": derived["oom"]["oomOrRestart"],
        }
        if with_p50:
            recomputed["probeP50Ms"] = derived["probe"]["scored"].get("okP50Ms")
        mismatches = [k for k in values if values[k] != recomputed[k]]
        values = recomputed
    return values, mismatches


def band(delta_pct):
    if delta_pct is None:
        return None
    if delta_pct <= PASS_PCT:
        return "pass"
    if delta_pct <= MARGINAL_PCT:
        return "marginal"
    return "fail"


def rel_score(pred, mean):
    if pred is None or mean is None:
        return {"predicted": pred, "measuredMean": mean, "deltaPct": None, "accuracyPct": None,
                "band": None, "note": "not predicted" if pred is None else "not measured"}
    if mean == 0:
        return {"predicted": pred, "measuredMean": mean, "deltaPct": None, "accuracyPct": None,
                "band": None, "note": "measured mean is zero; relative score undefined"}
    delta = abs(pred - mean) / abs(mean) * 100.0
    return {"predicted": pred, "measuredMean": round(mean, 4), "deltaPct": round(delta, 3),
            "accuracyPct": round(max(0.0, 100.0 - delta), 3), "band": band(delta)}


def spread(values):
    vals = [v for v in values if v is not None]
    if len(vals) < 2:
        return {"min": min(vals) if vals else None, "max": max(vals) if vals else None, "cv": None}
    mean = statistics.mean(vals)
    cv = statistics.pstdev(vals) / abs(mean) if mean else None
    return {"min": min(vals), "max": max(vals), "cv": None if cv is None else round(cv, 4)}


def score(predictions_doc, collects, raw_root=None, current_flags=None):
    rows = validate_predictions(predictions_doc)
    campaign = predictions_doc["campaign"]
    relative = relative_metrics(campaign)
    with_p50 = campaign in P50_CAMPAIGNS
    metrics_module = load_metrics_module() if raw_root is not None else None
    by_cell = {}
    problems = []
    for collect in collects:
        if collect.get("campaign") != campaign or collect.get("isExample"):
            problems.append(f"skipped {collect.get('run_id')}: wrong campaign or EXAMPLE")
            continue
        key = (collect["arm"], collect["burstN"])
        values, mismatches = measured_from(collect, raw_root, metrics_module, with_p50)
        if mismatches:
            problems.append(f"{collect['run_id']}: recomputed {', '.join(mismatches)} differ from the collect")
        by_cell.setdefault(key, []).append({"rep": collect["rep"], "valid": bool(collect["validity"]["valid"]),
                                            "values": values})
    cells = []
    unscored = []
    scored_rungs = SCORED_RUNGS.get(campaign, LADDERS[campaign])
    for arm in ARMS:
        for n in LADDERS[campaign]:
            reps = by_cell.get((arm, n), [])
            valid = [r for r in reps if r["valid"]]
            cell = {"arm": arm, "burstN": n, "validReps": len(valid)}
            if len(valid) != REPS or len({r["rep"] for r in valid}) != REPS:
                cell["status"] = "incomplete"
                (cells if n in scored_rungs else unscored).append(cell)
                continue
            if n not in scored_rungs:
                cell["status"] = "unscored"
                cell["measured"] = measured_summary(valid, relative if with_p50 else None)
                unscored.append(cell)
                continue
            pred = rows[(arm, n)]
            cell["status"] = "scored"
            metrics = {}
            high_variance = False
            for metric in relative:
                vals = [r["values"][metric] for r in valid]
                mean = statistics.mean(vals) if all(v is not None for v in vals) else None
                entry = rel_score(pred.get(metric), mean)
                entry["spread"] = spread(vals)
                if entry["spread"]["cv"] is not None and entry["spread"]["cv"] > HIGH_VARIANCE_CV:
                    high_variance = True
                if metric in ("nodeMemPeakPct", "podMemPeakPct") and entry["deltaPct"] is not None:
                    entry["absDeltaPp"] = round(abs(pred[metric] - mean), 3)
                    entry["withinAbsTolerance"] = entry["absDeltaPp"] <= MEMORY_TOL_PP
                metrics[metric] = entry
            vals = [r["values"]["probeFailureRatePct"] for r in valid]
            mean = statistics.mean(vals) if all(v is not None for v in vals) else None
            p = pred.get("probeFailureRatePct")
            metrics["probeFailureRatePct"] = {
                "predicted": p, "measuredMean": None if mean is None else round(mean, 4),
                "absDeltaPp": None if p is None or mean is None else round(abs(p - mean), 3),
                "pass": None if p is None or mean is None else abs(p - mean) <= PROBE_FAILURE_TOL_PP,
                "tolerancePp": PROBE_FAILURE_TOL_PP, "spread": spread(vals),
            }
            hits = [1.0 if r["values"]["oomOrRestart"] else 0.0 for r in valid]
            measured = statistics.mean(hits) >= 0.5
            po = pred.get("oomOrRestart")
            metrics["oomOrRestart"] = {"predicted": po, "measuredMeanOfReps": round(statistics.mean(hits), 4),
                                       "measured": measured, "hit": None if po is None else po == measured}
            cell["metrics"] = metrics
            if with_p50:
                cell["informationalMetrics"] = {"probeP95Ms": informational_p95(pred.get("probeP95Ms"), valid)}
            cell["highVariance"] = high_variance
            cells.append(cell)
    flags = predictions_doc["flags"]
    changed = []
    if current_flags:
        changed = [name for name in FLAGS if name in current_flags and current_flags[name] != flags[name]]
    result = {
        "schema": "cwm-bench/k3s-burst-scores/v1",
        "campaign": campaign,
        "predictionsKind": predictions_doc["kind"],
        "engine": predictions_doc["engine"],
        "flagsAtFreeze": flags,
        "flagChangesSinceFreeze": changed,
        "composite": None,
        "compositeNote": "No composite score in the k3s-burst campaigns.",
        "cells": cells,
        "problems": problems,
    }
    if campaign in SCORED_RUNGS:
        result["scoredRungs"] = list(scored_rungs)
        result["unscoredCells"] = unscored
    return result


def informational_p95(pred, valid):
    """Probe p95 of a scored k3s-burst-holdout-v3 cell: measured and predicted, never banded."""
    vals = [r["values"]["probeP95Ms"] for r in valid]
    mean = statistics.mean(vals) if all(v is not None for v in vals) else None
    return {"predicted": pred, "measuredMean": None if mean is None else round(mean, 4),
            "spread": spread(vals), "scored": False,
            "note": "informational only; probe p95 is not scored in k3s-burst-holdout-v3"}


def measured_summary(valid, relative=None):
    """Measured values of an unscored (warm-up) rung: the 3-rep means and spread, no prediction."""
    out = {}
    metrics = RELATIVE + ("probeFailureRatePct",) if relative is None else relative + ("probeP95Ms", "probeFailureRatePct")
    for metric in metrics:
        vals = [r["values"][metric] for r in valid]
        mean = statistics.mean(vals) if all(v is not None for v in vals) else None
        out[metric] = {"measuredMean": None if mean is None else round(mean, 4), "spread": spread(vals)}
    hits = [1.0 if r["values"]["oomOrRestart"] else 0.0 for r in valid]
    out["oomOrRestart"] = {"measuredMeanOfReps": round(statistics.mean(hits), 4),
                           "measured": statistics.mean(hits) >= 0.5}
    return out


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--predictions", required=True)
    parser.add_argument("--collects", nargs="*", default=[],
                        help="collect JSON files or directories; omit to only check predictions.json")
    parser.add_argument("--raw-root")
    parser.add_argument("--current-flags", help="JSON object of the production flag state at scoring time")
    parser.add_argument("--out")
    args = parser.parse_args(argv)
    predictions = json.loads(Path(args.predictions).read_text())
    if not args.collects:
        try:
            validate_predictions(predictions)
        except PredictionsInvalid as err:
            print(f"PREDICTIONS_INVALID: {err}", file=sys.stderr)
            return 2
        print(json.dumps({"valid": True, "campaign": predictions["campaign"], "kind": predictions["kind"],
                          "engine": predictions["engine"], "flags": predictions["flags"]}, sort_keys=True))
        return 0
    files = []
    for item in args.collects:
        path = Path(item)
        files.extend(sorted(path.glob("*.json")) if path.is_dir() else [path])
    collects = []
    for path in files:
        doc = json.loads(path.read_text())
        collects.append(doc.get("run", doc))
    try:
        result = score(predictions, collects, args.raw_root,
                       json.loads(args.current_flags) if args.current_flags else None)
    except PredictionsInvalid as err:
        print(f"PREDICTIONS_INVALID: {err}", file=sys.stderr)
        return 2
    text = json.dumps(result, indent=2, sort_keys=True) + "\n"
    if args.out:
        Path(args.out).write_text(text)
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
