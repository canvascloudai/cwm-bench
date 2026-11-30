#!/usr/bin/env python3
"""Recompute oci-holdout-v3 scores from the eight collect JSONs in this directory.

Uses typical/oci-holdout-v3/freeze/insample_check.py and predictions.json.
Exits 0 if every value matches scores.json and measured.json, else 1.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FREEZE = HERE.parents[1] / "freeze"
sys.path.insert(0, str(FREEZE))
import insample_check as I  # noqa: E402

TOL = 1e-9


def load_collect(rep: str, rps: int) -> dict:
    return json.loads((HERE / f"{rep}-collect-{rps}.json").read_text())["document"]


def main() -> int:
    if I.APP_CPU_ABS_PP != 2.0:
        print(f"unexpected APP_CPU_ABS_PP={I.APP_CPU_ABS_PP}", file=sys.stderr)
        return 1
    pred = {}
    for r in json.loads((FREEZE / "predictions.json").read_text())["rungs"]:
        pred[r["offeredRps"]] = dict(
            p50=r["latencyP50Ms"],
            p95=r["latencyP95Ms"],
            p99=r["latencyP99Ms"],
            cpu=r["appCpuPctPerNode"],
            thr=r["throughputRps"],
            err=r["totalLossPct"],
            db=r["dbCpuPct"],
            conn=r["dbConnections"],
            hard=r["hardErrorPct"],
        )
    published = json.loads((HERE / "scores.json").read_text())
    measured = json.loads((HERE / "measured.json").read_text())["rungs"]
    mismatches = 0
    for rep in ("r1", "r2"):
        for rps in (10, 100, 500, 1000):
            key = f"{rep}-{rps}"
            d = load_collect(rep, rps)
            s, m = d["steady"], d["monitoring"]
            meas = dict(
                p50=s["p50Ms"],
                p95=s["p95Ms"],
                p99=s["p99Ms"],
                cpu=m["appCpuPct"],
                thr=s["throughputRps"],
                err=s["totalLossPct"],
                db=m["dbCpuPct"],
                conn=m["dbConnections"]["avg"],
                hard=s["hardErrorPct"],
            )
            c3, s3 = I.composite(pred[rps], meas, True)
            c1, _s1 = I.composite(pred[rps], meas, False)
            pub = published["rungs"][key]
            checks = [
                ("compositeV3", c3, pub["compositeV3"]),
                ("compositeV1", c1, pub["compositeV1"]),
                ("p50", meas["p50"], measured[key]["p50Ms"]),
                ("p95", meas["p95"], measured[key]["p95Ms"]),
                ("cpu", meas["cpu"], measured[key]["appCpuPct"]),
                ("thr", meas["thr"], measured[key]["throughputRps"]),
                ("err", meas["err"], measured[key]["totalLossPct"]),
            ]
            for name, a, b in checks:
                if abs(a - b) > TOL:
                    print(f"mismatch {key} {name}: {a} vs {b}", file=sys.stderr)
                    mismatches += 1
            if bool(c3 >= 95) != pub["passes"]:
                print(f"mismatch {key} passes", file=sys.stderr)
                mismatches += 1
            for k in ("p50", "p95", "cpu", "thr", "err"):
                if abs(s3[k] - pub["scoresV3"][k]) > 1e-9:
                    print(f"mismatch {key} score {k}: {s3[k]} vs {pub['scoresV3'][k]}", file=sys.stderr)
                    mismatches += 1
            if m["metrics"]["appCpu0"]["count"] != 14 or m["metrics"]["appCpu1"]["count"] != 14:
                print(f"mismatch {key} monitoring count", file=sys.stderr)
                mismatches += 1
    if mismatches:
        print(f"{mismatches} mismatch(es)", file=sys.stderr)
        return 1
    print("recompute matches scores.json and measured.json (8 rungs)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
