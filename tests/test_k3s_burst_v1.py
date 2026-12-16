"""k3s-burst scorer tests on synthetic collects. No measurement is read or made.

The collect values are copied from schema/example-run-k3s.json (synthetic)
and edited per case. Covers the preregistered bands and tolerances, the
3-valid-rep rule, and that CWM_RAMP_GAP_NOT_ERRORS is recorded explicitly at
freeze and never changes how a measurement is scored.
"""
from __future__ import annotations

import copy
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("k3s_burst_score", ROOT / "scripts/k3s_burst_score.py")
score_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(score_mod)
EXAMPLE = json.loads((ROOT / "schema/example-run-k3s.json").read_text())


def collect(arm, n, rep, node_pct=40.0, pod_pct=30.0, p95=700.0, fail=1.667, oom=False, valid=True):
    doc = copy.deepcopy(EXAMPLE)
    doc["isExample"] = False
    doc["campaign_id"] = f"k3s-burst-fit-v1-r{rep}-{arm}-20270104"
    doc["run_id"] = f"{doc['campaign_id']}-k3s-burst-fit-{n}"
    doc.update({"arm": arm, "burstN": n, "rep": rep, "scenario": f"k3s-burst-fit-{n}"})
    doc["node"]["memory"]["peakUsedPct"] = node_pct
    doc["node"]["pod"]["peakPctOfLimit"] = pod_pct
    doc["probe"]["scored"]["okP95Ms"] = p95
    doc["probe"]["scored"]["failureRatePct"] = fail
    doc["oom"]["oomOrRestart"] = oom
    doc["validity"] = {"valid": valid, "reasons": [] if valid else ["DRIVER_CPU_ABOVE_70_PCT"]}
    return doc


def predictions(ramp_gap, **row_overrides):
    rows = []
    for arm in ("med", "std2"):
        for n in (10, 20, 40):
            row = {"arm": arm, "burstN": n, "nodeMemPeakPct": 44.0, "podMemPeakPct": 30.0,
                   "probeP95Ms": 1000.0, "probeFailureRatePct": 5.0, "oomOrRestart": False}
            row.update(row_overrides)
            rows.append(row)
    return {
        "schema": "cwm-bench/k3s-burst-predictions/v1", "campaign": "k3s-burst-fit-v1", "kind": "before",
        "frozenAt": "2027-01-02T00:00:00Z", "engine": {"version": "synthetic", "revision": None},
        "createInputs": {"note": "synthetic"},
        "flags": {"CWM_ENABLE_GCP_FIT_V1": True, "CWM_RAMP_GAP_NOT_ERRORS": ramp_gap, "CWM_ENABLE_OCI_FIT_V1": True},
        "predictions": rows,
    }


def full_set(**kw):
    return [collect(arm, n, rep, **kw) for arm in ("med", "std2") for n in (10, 20, 40) for rep in (1, 2, 3)]


class K3sBurstScoreTest(unittest.TestCase):
    def cell(self, result, arm="med", n=10):
        return next(c for c in result["cells"] if c["arm"] == arm and c["burstN"] == n)

    def test_bands_and_tolerances(self):
        result = score_mod.score(predictions(True), full_set())
        cell = self.cell(result)
        self.assertEqual(cell["status"], "scored")
        node = cell["metrics"]["nodeMemPeakPct"]
        self.assertEqual(node["deltaPct"], 10.0)
        self.assertEqual(node["band"], "pass")
        self.assertEqual(node["absDeltaPp"], 4.0)
        self.assertFalse(node["withinAbsTolerance"])
        self.assertEqual(cell["metrics"]["probeP95Ms"]["band"], "fail")  # |1000-700|/700 = 42.9%
        self.assertTrue(cell["metrics"]["probeFailureRatePct"]["pass"])  # 3.333 pp <= 5 pp
        self.assertTrue(cell["metrics"]["oomOrRestart"]["hit"])
        self.assertIsNone(result["composite"])
        self.assertEqual(score_mod.band(20.0), "pass")
        self.assertEqual(score_mod.band(20.0001), "marginal")
        self.assertEqual(score_mod.band(35.0), "marginal")
        self.assertEqual(score_mod.band(35.0001), "fail")

    def test_oom_binary_mean_of_reps(self):
        reps = full_set()
        for doc in reps:
            if doc["arm"] == "med" and doc["burstN"] == 10 and doc["rep"] in (1, 2):
                doc["oom"]["oomOrRestart"] = True
        cell = self.cell(score_mod.score(predictions(False), reps))
        self.assertTrue(cell["metrics"]["oomOrRestart"]["measured"])
        self.assertFalse(cell["metrics"]["oomOrRestart"]["hit"])

    def test_incomplete_without_three_valid_reps(self):
        reps = [d for d in full_set() if not (d["arm"] == "std2" and d["burstN"] == 40 and d["rep"] == 3)]
        reps.append(collect("std2", 40, 3, valid=False))
        result = score_mod.score(predictions(True), reps)
        self.assertEqual(self.cell(result, "std2", 40)["status"], "incomplete")
        self.assertEqual(self.cell(result, "std2", 20)["status"], "scored")

    def test_high_variance_flag(self):
        reps = full_set()
        for doc in reps:
            if doc["arm"] == "med" and doc["burstN"] == 20:
                doc["probe"]["scored"]["okP95Ms"] = {1: 100.0, 2: 700.0, 3: 1500.0}[doc["rep"]]
        result = score_mod.score(predictions(True), reps)
        self.assertTrue(self.cell(result, "med", 20)["highVariance"])
        self.assertFalse(self.cell(result, "med", 10)["highVariance"])

    def test_examples_are_never_scored(self):
        reps = full_set()
        reps[0]["isExample"] = True
        result = score_mod.score(predictions(True), reps)
        self.assertEqual(self.cell(result)["status"], "incomplete")
        self.assertTrue(result["problems"])

    def test_ramp_gap_flag_must_be_recorded_explicitly(self):
        for bad in (None, "true", "false", 1, 0):
            doc = predictions(True)
            if bad is None:
                del doc["flags"]["CWM_RAMP_GAP_NOT_ERRORS"]
            else:
                doc["flags"]["CWM_RAMP_GAP_NOT_ERRORS"] = bad
            with self.assertRaises(score_mod.PredictionsInvalid):
                score_mod.score(doc, full_set())
        for name in ("CWM_ENABLE_GCP_FIT_V1", "CWM_ENABLE_OCI_FIT_V1"):
            doc = predictions(True)
            del doc["flags"][name]
            with self.assertRaises(score_mod.PredictionsInvalid):
                score_mod.score(doc, full_set())

    def test_ramp_gap_true_and_false_score_measurements_identically(self):
        on = score_mod.score(predictions(True), full_set())
        off = score_mod.score(predictions(False), full_set())
        self.assertEqual(on["flagsAtFreeze"]["CWM_RAMP_GAP_NOT_ERRORS"], True)
        self.assertEqual(off["flagsAtFreeze"]["CWM_RAMP_GAP_NOT_ERRORS"], False)
        self.assertEqual(on["cells"], off["cells"])
        changed = score_mod.score(predictions(True), full_set(), current_flags={"CWM_RAMP_GAP_NOT_ERRORS": False})
        self.assertEqual(changed["flagChangesSinceFreeze"], ["CWM_RAMP_GAP_NOT_ERRORS"])
        same = score_mod.score(predictions(False), full_set(), current_flags={"CWM_RAMP_GAP_NOT_ERRORS": False})
        self.assertEqual(same["flagChangesSinceFreeze"], [])

    def test_cli_check_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            for ramp_gap in (True, False):
                path = Path(tmp) / "predictions.json"
                path.write_text(json.dumps(predictions(ramp_gap)))
                out = subprocess.run([sys.executable, str(ROOT / "scripts/k3s_burst_score.py"), "--predictions", str(path)],
                                     capture_output=True, text=True, check=True)
                self.assertEqual(json.loads(out.stdout)["flags"]["CWM_RAMP_GAP_NOT_ERRORS"], ramp_gap)
            bad = predictions(True)
            bad["flags"]["CWM_RAMP_GAP_NOT_ERRORS"] = "on"
            path.write_text(json.dumps(bad))
            out = subprocess.run([sys.executable, str(ROOT / "scripts/k3s_burst_score.py"), "--predictions", str(path)],
                                 capture_output=True, text=True)
            self.assertEqual(out.returncode, 2)
            self.assertIn("PREDICTIONS_INVALID", out.stderr)


if __name__ == "__main__":
    unittest.main()
