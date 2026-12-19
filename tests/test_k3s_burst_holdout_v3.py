"""k3s-burst-holdout-v3 scorer support on synthetic collects. No measurement is read.

k3s-burst-holdout-v3 runs the ascending ladder 15 -> 35 -> 55 and scores only
rung 3 (N = 55) on both arms; rungs 1-2 (N = 15, 35) are reported as measured,
unscored warm-up rungs. The scored probe latency metric is probe p50
(probe.scored.okP50Ms); probe p95 is reported as informational only, without a
band. The committed k3s-burst-fit-v1, k3s-burst-holdout-v1 and
k3s-burst-holdout-v2 scores must still reproduce byte-identically.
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
CAMPAIGN = "k3s-burst-holdout-v3"


def collect(arm, n, rep, node_pct=40.0, pod_pct=17.0, p50=3.5, p95=7.0, fail=5.0, oom=True, valid=True,
            campaign=CAMPAIGN):
    doc = copy.deepcopy(EXAMPLE)
    doc["isExample"] = False
    doc["campaign"] = campaign
    doc["split"] = "holdout"
    doc["campaign_id"] = f"{campaign}-r{rep}-{arm}-20270118"
    doc["run_id"] = f"{doc['campaign_id']}-k3s-burst-holdout-{n}"
    doc.update({"arm": arm, "burstN": n, "rep": rep, "scenario": f"k3s-burst-holdout-{n}"})
    doc["node"]["memory"]["peakUsedPct"] = node_pct
    doc["node"]["pod"]["peakPctOfLimit"] = pod_pct
    doc["probe"]["scored"]["okP50Ms"] = p50
    doc["probe"]["scored"]["okP95Ms"] = p95
    doc["probe"]["scored"]["failureRatePct"] = fail
    doc["oom"]["oomOrRestart"] = oom
    doc["validity"] = {"valid": valid, "reasons": [] if valid else ["DRIVER_CPU_ABOVE_70_PCT"]}
    return doc


def predictions(ns=(55,), **row_overrides):
    rows = []
    for arm in ("med", "std2"):
        for n in ns:
            row = {"arm": arm, "burstN": n, "nodeMemPeakPct": 40.0, "podMemPeakPct": 17.0,
                   "probeP50Ms": 3.5, "probeP95Ms": 7.0, "probeFailureRatePct": 5.0, "oomOrRestart": True}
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
    return [collect(arm, n, rep, **kw) for arm in ("med", "std2") for n in (15, 35, 55) for rep in (1, 2, 3)]


class K3sBurstHoldoutV3ScoreTest(unittest.TestCase):
    def test_only_rung_55_is_scored_with_probe_p50(self):
        result = score_mod.score(predictions(), full_set())
        self.assertEqual(result["campaign"], CAMPAIGN)
        self.assertEqual(result["scoredRungs"], [55])
        self.assertEqual([(c["arm"], c["burstN"]) for c in result["cells"]], [("med", 55), ("std2", 55)])
        for cell in result["cells"]:
            self.assertEqual(cell["status"], "scored")
            self.assertEqual(set(cell["metrics"]),
                             {"nodeMemPeakPct", "podMemPeakPct", "probeP50Ms", "probeFailureRatePct", "oomOrRestart"})
            self.assertEqual(cell["metrics"]["probeP50Ms"]["band"], "pass")
            self.assertEqual(cell["metrics"]["probeP50Ms"]["measuredMean"], 3.5)
            self.assertTrue(cell["metrics"]["oomOrRestart"]["hit"])
            info = cell["informationalMetrics"]["probeP95Ms"]
            self.assertFalse(info["scored"])
            self.assertNotIn("band", info)
            self.assertEqual(info["measuredMean"], 7.0)
        self.assertEqual([(c["arm"], c["burstN"], c["status"]) for c in result["unscoredCells"]],
                         [("med", 15, "unscored"), ("med", 35, "unscored"),
                          ("std2", 15, "unscored"), ("std2", 35, "unscored")])
        warm = result["unscoredCells"][0]["measured"]
        self.assertEqual(warm["probeP50Ms"]["measuredMean"], 3.5)
        self.assertEqual(warm["probeP95Ms"]["measuredMean"], 7.0)
        self.assertNotIn("band", warm["probeP50Ms"])
        self.assertIsNone(result["composite"])
        self.assertEqual(result["problems"], [])

    def test_probe_p95_never_changes_a_scored_band(self):
        base = score_mod.score(predictions(), full_set())
        changed = score_mod.score(predictions(), full_set(p95=400.0))
        for a, b in zip(base["cells"], changed["cells"]):
            self.assertEqual(a["metrics"], b["metrics"])
            self.assertEqual(a["highVariance"], b["highVariance"])
            self.assertEqual(b["informationalMetrics"]["probeP95Ms"]["measuredMean"], 400.0)

    def test_probe_p50_is_scored_with_the_relative_bands(self):
        result = score_mod.score(predictions(), full_set(p50=4.0))
        p50 = result["cells"][0]["metrics"]["probeP50Ms"]
        self.assertEqual(p50["deltaPct"], 12.5)
        self.assertEqual(p50["band"], "pass")
        result = score_mod.score(predictions(), full_set(p50=5.0))
        self.assertEqual(result["cells"][0]["metrics"]["probeP50Ms"]["band"], "marginal")
        result = score_mod.score(predictions(), full_set(p50=7.0))
        self.assertEqual(result["cells"][0]["metrics"]["probeP50Ms"]["band"], "fail")

    def test_probe_p50_high_variance_flag(self):
        reps = full_set()
        for doc in reps:
            if doc["burstN"] == 55 and doc["rep"] == 3:
                doc["probe"]["scored"]["okP50Ms"] = 7.0
        result = score_mod.score(predictions(), reps)
        self.assertTrue(result["cells"][0]["highVariance"])

    def test_predictions_require_probe_p50_on_exactly_the_scored_rung(self):
        score_mod.validate_predictions(predictions())
        doc = predictions()
        for row in doc["predictions"]:
            del row["probeP95Ms"]
        score_mod.validate_predictions(doc)  # probe p95 is optional and informational
        for bad in (None, "3.5", True):
            with self.assertRaises(score_mod.PredictionsInvalid):
                score_mod.validate_predictions(predictions(probeP50Ms=bad))
        doc = predictions()
        del doc["predictions"][0]["probeP50Ms"]
        with self.assertRaises(score_mod.PredictionsInvalid):
            score_mod.validate_predictions(doc)
        with self.assertRaises(score_mod.PredictionsInvalid):
            score_mod.validate_predictions(predictions(ns=(15, 35, 55)))
        with self.assertRaises(score_mod.PredictionsInvalid):
            score_mod.validate_predictions(predictions(ns=(15,)))

    def test_warm_up_rung_values_never_change_the_scored_cells(self):
        base = score_mod.score(predictions(), full_set())
        reps = full_set()
        for doc in reps:
            if doc["burstN"] in (15, 35):
                doc["node"]["memory"]["peakUsedPct"] = 95.0
                doc["probe"]["scored"]["okP50Ms"] = 50.0
        changed = score_mod.score(predictions(), reps)
        self.assertEqual(base["cells"], changed["cells"])
        self.assertNotEqual(base["unscoredCells"], changed["unscoredCells"])

    def test_incomplete_scored_and_warm_up_rungs(self):
        reps = [d for d in full_set() if not (d["arm"] == "std2" and d["burstN"] in (55, 35) and d["rep"] == 3)]
        reps += [collect("std2", 55, 3, valid=False), collect("std2", 35, 3, valid=False)]
        result = score_mod.score(predictions(), reps)
        std2_55 = next(c for c in result["cells"] if c["arm"] == "std2")
        self.assertEqual(std2_55["status"], "incomplete")
        std2_35 = next(c for c in result["unscoredCells"] if c["arm"] == "std2" and c["burstN"] == 35)
        self.assertEqual(std2_35["status"], "incomplete")

    def test_other_campaign_collects_are_skipped(self):
        reps = full_set() + [collect("med", 55, 1, campaign="k3s-burst-holdout-v2")]
        result = score_mod.score(predictions(), reps)
        self.assertEqual(len(result["problems"]), 1)

    def test_earlier_campaigns_keep_probe_p95_and_their_output_shape(self):
        doc = predictions()
        doc["campaign"] = "k3s-burst-holdout-v2"
        doc["predictions"] = [dict(r, burstN=60) for r in doc["predictions"]]
        reps = [collect(arm, n, rep, campaign="k3s-burst-holdout-v2")
                for arm in ("med", "std2") for n in (25, 45, 60) for rep in (1, 2, 3)]
        result = score_mod.score(doc, reps)
        self.assertEqual(result["scoredRungs"], [60])
        for cell in result["cells"]:
            self.assertIn("probeP95Ms", cell["metrics"])
            self.assertNotIn("probeP50Ms", cell["metrics"])
            self.assertNotIn("informationalMetrics", cell)
        self.assertNotIn("probeP50Ms", result["unscoredCells"][0]["measured"])
        doc["campaign"] = "k3s-burst-holdout-v1"
        doc["predictions"] = [dict(r, burstN=n) for r in doc["predictions"] for n in (30, 50)]
        result = score_mod.score(doc, [])
        self.assertNotIn("scoredRungs", result)
        self.assertNotIn("unscoredCells", result)
        self.assertEqual(len(result["cells"]), 4)

    def test_committed_fit_and_holdout_v1_and_v2_scores_reproduce_byte_identically(self):
        cases = [
            ("typical/k3s-burst-fit-v1/freeze/predictions.json", "typical/k3s-burst-fit-v1/results/fit-20261217",
             ["scores.json"]),
            ("typical/k3s-burst-holdout-v1/freeze/predictions.json", "typical/k3s-burst-holdout-v1/results/holdout-20261218",
             ["scores.json"]),
            ("typical/k3s-burst-holdout-v1/freeze/before-predictions.json",
             "typical/k3s-burst-holdout-v1/results/holdout-20261218", ["scores-before.json"]),
            ("typical/k3s-burst-holdout-v2/freeze/predictions.json",
             "typical/k3s-burst-holdout-v2/results/holdout-20261219", ["scores.json"]),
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
