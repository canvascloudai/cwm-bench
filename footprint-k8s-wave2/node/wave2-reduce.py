#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave2 reducer. Measurements only, no scoring.

Reuses the k8s-footprint-wave1 reducer's definitions unchanged:
  node used MiB, node CPU, container CPU, coverage, window-scoped restarts,
  pod readiness, kernel OOM and driver CPU.
Image memory is the median over the window of the container's summed process
Rss, as in wave 1, except where images.json sets memoryMetric "pss"
(postgres): its many processes map the same shared_buffers, so summed Rss
counts that memory once per process. Summed Pss counts it once.
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wave1  # noqa: E402

base = wave1.wave1("footprint-reduce.py")
SPEC = wave1.spec()
STAGES = wave1.stages(SPEC)
IMAGES = {i["key"]: i for i in SPEC["images"]}
MAX_FAILED_RATE = 0.01
MIN_ACHIEVED = 0.95


def container_of(sample, key):
    pods = base.pod_in(sample, key)
    if len(pods) != 1:
        return None
    named = [c for c in pods[0].get("containers") or [] if c.get("name") == key]
    return named[0] if len(named) == 1 else None


def image_metrics(samples, key, metric):
    rows = [c for c in (container_of(s, key) for s in samples) if c is not None]

    def med(field, conv):
        return conv(base.median([r.get(field) for r in rows]))
    rss = med("processRssKiB", base.kib_to_mib)
    pss = med("processPssKiB", base.kib_to_mib)
    return {
        "memoryRssMiB": pss if metric == "pss" else rss,
        "memoryMetric": "summed process Pss" if metric == "pss" else "summed process Rss",
        "processRssMiB": rss,
        "processPssMiB": pss,
        "memoryCurrentMiB": med("memoryCurrentBytes", base.bytes_to_mib),
        "memoryAnonMiB": med("memoryAnonBytes", base.bytes_to_mib),
        "workingSetMiB": med("workingSetBytes", base.bytes_to_mib),
        "processes": base.median([r.get("processes") for r in rows]),
        "cpuMillicores": base.cgroup_cpu_millicores(samples, lambda s: (container_of(s, key) or {}).get("cpuUsageUsec")),
        "samplesWithPod": len(rows),
    }


def summarize(stage, marker, samples, pods_rows, window_s):
    start, end = marker["windowStartEpochS"], marker["windowEndEpochS"]
    window = [s for s in samples if start <= s["ts"] <= end and s.get("stage") == stage]
    cpu, steal = base.node_cpu_millicores(window)
    expected = max(1, int(round(end - start)))
    doc = {
        "stage": stage, "windowStartEpochS": start, "windowEndEpochS": end,
        "windowSeconds": round(end - start, 3), "samples": len(window), "expectedSamples": expected,
        "sampleCoverage": round(len(window) / expected, 4),
        "node": {
            "usedMiBMedian": base.median([s["node"].get("usedMiB") for s in window]),
            "memTotalMiB": base.kib_to_mib(base.median([s["node"].get("memTotalKiB") for s in window])),
            "memAvailableMiBMedian": base.kib_to_mib(base.median([s["node"].get("memAvailableKiB") for s in window])),
            "cpuMillicores": cpu, "cpuStealPct": steal,
            "cpuCount": base.median([s["node"].get("cpuCount") for s in window]),
        },
        "components": base.component_breakdown(window, base.K3S_COMPONENTS),
        "podHealth": base.pod_health(pods_rows, start, end),
    }
    doc["podHealth"].update(base.window_restarts(pods_rows, start, end))
    checks = {
        "coverageOk": doc["sampleCoverage"] >= base.MIN_COVERAGE,
        "windowLengthOk": abs((end - start) - window_s) <= max(5.0, 0.02 * window_s),
        "noPodRestarts": doc["podHealth"]["restartsInWindow"] == 0,
        "allPodsReady": not doc["podHealth"]["podsNotReady"],
    }
    key = stage.rsplit("-", 1)[0]
    if key in IMAGES:
        m = image_metrics(window, key, IMAGES[key]["memoryMetric"])
        doc["image"] = m
        others = {p.get("namespace") for s in window for p in s.get("pods") or []
                  if str(p.get("namespace") or "").startswith("cwm-fp-") and p.get("component") != key}
        checks["imageSampled"] = (m["samplesWithPod"] / expected >= base.MIN_COVERAGE
                                  and m["memoryRssMiB"] is not None and m["cpuMillicores"] is not None)
        checks["onlyThisImage"] = not others
    doc["validityChecks"] = checks
    return doc


def maybe_json(path):
    try:
        return base.read_json(path)
    except (OSError, ValueError):
        return None


def load_summary(raw, image):
    key, load = image["key"], image["load"]
    doc = maybe_json(os.path.join(raw, f"load-{key}.json"))
    if not isinstance(doc, dict):
        return None
    if load["tool"] == "db-load":
        out = {k: doc.get(k) for k in ("tool", "targetRate", "clients", "durationSeconds", "scheduled", "operations",
                                       "succeeded", "failed", "failedRate", "achievedRate", "maxScheduleLagSeconds",
                                       "latencyMs", "errors")}
        out["errors"] = [re.sub(r"(?i)password|://", "_", re.sub(r"[^A-Za-z0-9 .,:;()/_=-]", " ", str(e)))
                         for e in out.get("errors") or []]
    else:
        m = doc.get("metrics") or {}
        reqs = (m.get("http_reqs") or {}).get("count") or 0
        checks = m.get("checks") or {}
        ok = checks.get("passes") or 0
        dur = m.get("http_req_duration") or {}
        meta = maybe_json(os.path.join(raw, f"load-{key}.meta.json")) or {}
        seconds = meta.get("durationSeconds") or 0
        rate = load["rate"] / load.get("perSeconds", 1)
        out = {"tool": "k6", "targetRate": rate, "durationSeconds": seconds, "scheduled": int(round(rate * seconds)),
               "operations": reqs, "succeeded": ok, "failed": max(0, reqs - ok),
               "failedRate": round(1 - ok / reqs, 6) if reqs else 1.0,
               "achievedRate": round(ok / seconds, 3) if seconds else None,
               "droppedIterations": (m.get("dropped_iterations") or {}).get("count", 0),
               "latencyMs": {"med": dur.get("med"), "p95": dur.get("p(95)"), "p99": dur.get("p(99)"), "max": dur.get("max")}}
        if "scrapeTargets" in load:
            out["scrape"] = maybe_json(os.path.join(raw, f"exporter-{key}.json"))
    code = None
    try:
        with open(os.path.join(raw, f"load-{key}.exit")) as handle:
            code = int(handle.read().strip())
    except (OSError, ValueError):
        pass
    out["exitCode"] = code
    return out


def load_ok(summary, image):
    if not summary or summary.get("exitCode") != 0 or not summary.get("scheduled"):
        return False
    if summary.get("failedRate") is None or summary["failedRate"] > MAX_FAILED_RATE:
        return False
    if (summary.get("succeeded") or 0) < MIN_ACHIEVED * summary["scheduled"]:
        return False
    targets = image["load"].get("scrapeTargets")
    if targets and ((summary.get("scrape") or {}).get("activeTargets") or 0) < targets:
        return False
    return True


def build(raw, settle_s, window_s, warmup_s=60):
    markers = base.read_json(os.path.join(raw, "stages.json"))
    docs, problems = {}, []
    for stage in STAGES:
        marker = (markers.get("stages") or {}).get(stage)
        if not marker or marker.get("windowStartEpochS") is None or marker.get("windowEndEpochS") is None:
            problems.append(f"stage {stage} missing")
            continue
        docs[stage] = summarize(stage, marker, base.read_jsonl(os.path.join(raw, f"samples-{stage}.jsonl")),
                                base.read_jsonl(os.path.join(raw, f"pods-{stage}.jsonl")), window_s)

    def node(stage, k):
        return docs[stage]["node"][k] if stage in docs else None
    k3s = {
        "nodeUsedMiB": node("stock-k3s", "usedMiBMedian"),
        "nodeCpuMillicores": node("stock-k3s", "cpuMillicores"),
        "bareOsUsedMiB": node("bare-os", "usedMiBMedian"),
        "bareOsCpuMillicores": node("bare-os", "cpuMillicores"),
        "memoryMiB": base.diff(node("stock-k3s", "usedMiBMedian"), node("bare-os", "usedMiBMedian")),
        "cpuMillicores": base.diff(node("stock-k3s", "cpuMillicores"), node("bare-os", "cpuMillicores")),
        "method": "stock-k3s minus bare-os, same apply; node used = MemTotal - MemAvailable",
        "excludesNodeReservation": True,
    }
    images, driver_ok, loads_ok, gone_ok = {}, True, True, True
    for key, image in IMAGES.items():
        idle = (docs.get(f"{key}-idle") or {}).get("image") or {}
        ldoc = docs.get(f"{key}-loaded") or {}
        loaded = ldoc.get("image") or {}
        dcpu = base.driver_cpu_pct(os.path.join(raw, f"driver-cpu-{key}.csv"),
                                   ldoc["windowStartEpochS"], ldoc["windowEndEpochS"]) if ldoc else None
        summary = load_summary(raw, image)
        teardown = (markers.get("teardown") or {}).get(key)
        driver_ok &= dcpu is not None and dcpu < base.DRIVER_CPU_MAX_PCT
        loads_ok &= load_ok(summary, image)
        gone_ok &= bool(teardown and teardown.get("gone"))
        pick = lambda m: {"memoryRssMiB": m.get("memoryRssMiB"), "cpuMillicores": m.get("cpuMillicores")}  # noqa: E731
        both = idle.get("memoryRssMiB") is not None and loaded.get("memoryRssMiB") is not None
        images[key] = {
            "repository": image["repository"], "measuredVersion": image["version"],
            "measuredDigest": image["indexDigest"], "amd64Digest": image["amd64Digest"],
            "idle": pick(idle), "loaded": pick(loaded),
            "memoryMetric": idle.get("memoryMetric"),
            "loadedMemoryAtLeastIdle": (loaded["memoryRssMiB"] >= idle["memoryRssMiB"]) if both else None,
            "crossCheck": {"idle": idle or None, "loaded": loaded or None},
            "loadProfile": image["load"], "load": summary,
            "seed": maybe_json(os.path.join(raw, f"seed-{key}.json")),
            "driverCpuPct": dcpu, "driverCpuMaxPct": base.DRIVER_CPU_MAX_PCT,
            "teardown": teardown,
        }
        if "model" in image:
            images[key]["model"] = image["model"]
    oom = base.kernel_oom_lines(os.path.join(raw, "kernel.log"))
    complete = len(docs) == len(STAGES)

    def every(check):
        return all(d["validityChecks"].get(check, True) for d in docs.values())
    checks = {
        "allStagesCollected": complete,
        "stageCoverageOk": complete and every("coverageOk"),
        "stageWindowLengthOk": complete and every("windowLengthOk"),
        "imagesSampled": complete and every("imageSampled"),
        "oneImageAtATime": every("onlyThisImage"),
        "imagesRemoved": gone_ok,
        "noPodRestarts": every("noPodRestarts"),
        "allPodsReady": every("allPodsReady"),
        "cgroupV2": markers.get("cgroupV2") is True,
        "noKernelOom": oom is not None and len(oom) == 0,
        "driverCpuBelow70Pct": driver_ok,
        "loadDelivered": loads_ok,
        "pinsMatch": markers.get("pinsMatch") is True,
    }
    validity = dict(checks, valid=all(checks.values()), problems=problems + [k for k, v in checks.items() if not v])
    hashes = {n: base.sha256_file(os.path.join(raw, n)) for n in sorted(os.listdir(raw))
              if os.path.isfile(os.path.join(raw, n))}
    return docs, {
        "schemaVersion": "k8s-footprint-wave2-apply/1", "campaign": SPEC["campaign"], "stages": STAGES,
        "timing": {"settleSeconds": settle_s, "windowSeconds": window_s, "warmupSeconds": warmup_s,
                   "sampleIntervalSeconds": 1},
        "stageSummaries": docs, "k3sBaseline": k3s, "images": images, "kernelOomLines": oom,
        "pins": markers.get("pins"), "pinChecks": markers.get("pinChecks"),
        "covariates": markers.get("covariates"), "validity": validity, "rawFiles": {"sha256": hashes},
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--raw", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--settle", type=float, default=300)
    p.add_argument("--window", type=float, default=600)
    p.add_argument("--warmup", type=float, default=60)
    a = p.parse_args()
    docs, apply_doc = build(a.raw, a.settle, a.window, a.warmup)
    os.makedirs(a.out, exist_ok=True)
    for stage, doc in docs.items():
        doc = dict(doc, ok=True, validity={"valid": all(doc["validityChecks"].values()), "checks": doc["validityChecks"]})
        with open(os.path.join(a.out, f"stage-{stage}.json"), "w") as handle:
            json.dump(doc, handle, indent=2, sort_keys=True)
    apply_doc["ok"] = True
    with open(os.path.join(a.out, "apply.json"), "w") as handle:
        json.dump(apply_doc, handle, indent=2, sort_keys=True)
    print(json.dumps({"ok": True, "valid": apply_doc["validity"]["valid"], "problems": apply_doc["validity"]["problems"]}))


if __name__ == "__main__":
    main()
