"""k3s-burst-holdout-v2 scorer support on synthetic collects. No measurement is read.

k3s-burst-holdout-v2 runs the ascending ladder 25 -> 45 -> 60 and scores only
rung 3 (N = 60) on both arms; rungs 1-2 (N = 25, 45) are reported as measured,
unscored warm-up rungs. The committed k3s-burst-fit-v1 and
k3s-burst-holdout-v1 scores must still reproduce byte-identically.
"""
from __future__ import annotations

import copy
import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("k3s_burst_score", ROOT / "scripts/k3s_burst_score.py")
score_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(score_mod)
EXAMPLE = json.loads((ROOT / "schema/example-run-k3s.json").read_text())
CAMPAIGN = "k3s-burst-holdout-v2"


def collect(arm, n, rep, node_pct=40.0, pod_pct=30.0, p95=700.0, fail=5.0, oom=True, valid=True, campaign=CAMPAIGN):
    doc = copy.deepcopy(EXAMPLE)
    doc["isExample"] = False
    doc["campaign"] = campaign
    doc["split"] = "holdout"
    doc["campaign_id"] = f"{campaign}-r{rep}-{arm}-20270118"
    doc["run_id"] = f"{doc['campaign_id']}-k3s-burst-holdout-{n}"
    doc.update({"arm": arm, "burstN": n, "rep": rep, "scenario": f"k3s-burst-holdout-{n}"})
    doc["node"]["memory"]["peakUsedPct"] = node_pct
    doc["node"]["pod"]["peakPctOfLimit"] = pod_pct
    doc["probe"]["scored"]["okP95Ms"] = p95
    doc["probe"]["scored"]["failureRatePct"] = fail
    doc["oom"]["oomOrRestart"] = oom
    doc["validity"] = {"valid": valid, "reasons": [] if valid else ["DRIVER_CPU_ABOVE_70_PCT"]}
    return doc


def predictions(ns=(60,), **row_overrides):
    rows = []
    for arm in ("med", "std2"):
        for n in ns:
            row = {"arm": arm, "burstN": n, "nodeMemPeakPct": 44.0, "podMemPeakPct": 30.0,
                   "probeP95Ms": 700.0, "probeFailureRatePct": 5.0, "oomOrRestart": True}
            row.update(row_overrides)
            rows.append(row)
    return {
        "schema": "cwm-bench/k3s-burst-predictions/v1", "campaign": CAMPAIGN, "kind": "after-fit",
        "frozenAt": "2027-01-17T00:00:00Z", "engine": {"version": "synthetic", "revision": None},
        "createInputs": {"note": "synthetic"},
        "flags": {"CWM_ENABLE_GCP_FIT_V1": True, "CWM_RAMP_GAP_NOT_ERRORS": True, "CWM_ENABLE_OCI_FIT_V1": True},
        "predictions": rows,
    }


def full_set(**kw):
    return [collect(arm, n, rep, **kw) for arm in ("med", "std2") for n in (25, 45, 60) for rep in (1, 2, 3)]


class K3sBurstHoldoutV2ScoreTest(unittest.TestCase):
    def test_only_rung_60_is_scored(self):
        result = score_mod.score(predictions(), full_set())
        self.assertEqual(result["campaign"], CAMPAIGN)
        self.assertEqual(result["scoredRungs"], [60])
        self.assertEqual([(c["arm"], c["burstN"]) for c in result["cells"]], [("med", 60), ("std2", 60)])
        for cell in result["cells"]:
            self.assertEqual(cell["status"], "scored")
            self.assertEqual(cell["metrics"]["nodeMemPeakPct"]["band"], "pass")
            self.assertTrue(cell["metrics"]["oomOrRestart"]["hit"])
        self.assertEqual([(c["arm"], c["burstN"], c["status"]) for c in result["unscoredCells"]],
                         [("med", 25, "unscored"), ("med", 45, "unscored"),
                          ("std2", 25, "unscored"), ("std2", 45, "unscored")])
        warm = result["unscoredCells"][0]["measured"]
        self.assertEqual(warm["nodeMemPeakPct"]["measuredMean"], 40.0)
        self.assertNotIn("band", warm["nodeMemPeakPct"])
        self.assertTrue(warm["oomOrRestart"]["measured"])
        self.assertIsNone(result["composite"])
        self.assertEqual(result["problems"], [])

    def test_predictions_cover_exactly_the_scored_rung(self):
        score_mod.validate_predictions(predictions())
        with self.assertRaises(score_mod.PredictionsInvalid):
            score_mod.validate_predictions(predictions(ns=(25, 45, 60)))
        with self.assertRaises(score_mod.PredictionsInvalid):
            score_mod.validate_predictions(predictions(ns=(25,)))
        doc = predictions()
        doc["predictions"] = doc["predictions"][:1]
        with self.assertRaises(score_mod.PredictionsInvalid):
            score_mod.validate_predictions(doc)

    def test_warm_up_rung_values_never_change_the_scored_cells(self):
        base = score_mod.score(predictions(), full_set())
        reps = full_set()
        for doc in reps:
            if doc["burstN"] in (25, 45):
                doc["node"]["memory"]["peakUsedPct"] = 95.0
                doc["probe"]["scored"]["okP95Ms"] = 5000.0
        changed = score_mod.score(predictions(), reps)
        self.assertEqual(base["cells"], changed["cells"])
        self.assertNotEqual(base["unscoredCells"], changed["unscoredCells"])

    def test_incomplete_scored_and_warm_up_rungs(self):
        reps = [d for d in full_set() if not (d["arm"] == "std2" and d["burstN"] in (60, 45) and d["rep"] == 3)]
        reps += [collect("std2", 60, 3, valid=False), collect("std2", 45, 3, valid=False)]
        result = score_mod.score(predictions(), reps)
        std2_60 = next(c for c in result["cells"] if c["arm"] == "std2")
        self.assertEqual(std2_60["status"], "incomplete")
        std2_45 = next(c for c in result["unscoredCells"] if c["arm"] == "std2" and c["burstN"] == 45)
        self.assertEqual(std2_45["status"], "incomplete")

    def test_other_campaign_collects_are_skipped(self):
        reps = full_set() + [collect("med", 60, 1, campaign="k3s-burst-holdout-v1")]
        result = score_mod.score(predictions(), reps)
        self.assertEqual(len(result["problems"]), 1)

    def test_earlier_campaigns_keep_their_output_shape(self):
        doc = predictions()
        doc["campaign"] = "k3s-burst-holdout-v1"
        doc["predictions"] = [dict(r, burstN=n) for r in doc["predictions"] for n in (30, 50)]
        result = score_mod.score(doc, [])
        self.assertNotIn("scoredRungs", result)
        self.assertNotIn("unscoredCells", result)
        self.assertEqual(len(result["cells"]), 4)

    def test_committed_fit_and_holdout_v1_scores_reproduce_byte_identically(self):
        cases = [
            ("typical/k3s-burst-fit-v1/freeze/predictions.json", "typical/k3s-burst-fit-v1/results/fit-20261217",
             ["scores.json"]),
            ("typical/k3s-burst-holdout-v1/freeze/predictions.json", "typical/k3s-burst-holdout-v1/results/holdout-20261218",
             ["scores.json"]),
            ("typical/k3s-burst-holdout-v1/freeze/before-predictions.json",
             "typical/k3s-burst-holdout-v1/results/holdout-20261218", ["scores-before.json"]),
        ]
        for preds, results, outs in cases:
            d = ROOT / results
            for out in outs:
                proc = subprocess.run([sys.executable, str(ROOT / "scripts/k3s_burst_score.py"), "--predictions",
                                       str(ROOT / preds), "--raw-root", str(d / "raw"), "--collects", str(d / "collects")],
                                      capture_output=True, check=True)
                self.assertEqual(proc.stdout, (d / out).read_bytes(), f"{results}/{out}")


if __name__ == "__main__":
    unittest.main()
