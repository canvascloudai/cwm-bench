#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave1 stage reducer and delta calculator.

Reads one apply's raw footprint files and writes the structured stage collect
documents. Measurements only: nothing here scores or decides receipt
readiness across reps.

Definitions (frozen for the preregistration):
  node used MiB        median over the window of (MemTotal - MemAvailable) / 1024
  node CPU millicores  busy jiffies / total jiffies over the window x cpuCount
                       x 1000, where busy = total - idle - iowait
  image memoryRssMiB   median over the window of the summed process Rss
                       (smaps_rollup) of the container's processes / 1024
  image CPU            container cgroup cpu.stat usage_usec delta over the
                       window / window seconds / 1000 (millicores)
  k3s component        stage stock-k3s minus stage bare-os, same apply (node
                       used MiB and node CPU millicores), so the bare OS is
                       excluded
  argo-cd component    stage argo-cd minus stage stock-k3s, same apply
  LiteLLM idle/loaded  litellm-idle / litellm-loaded windows
  MiB                  bytes / 1,048,576 (KiB / 1024)

Usage:
  footprint-reduce.py --raw <dir> --out <dir> [--settle 300] [--window 600]
"""
import argparse
import hashlib
import json
import os
import statistics
import sys

STAGES = ["bare-os", "stock-k3s", "argo-cd", "litellm-idle", "litellm-loaded"]
K3S_COMPONENTS = ["k3s-server", "coredns", "traefik", "metrics-server", "local-path-provisioner", "klipper-lb", "klipper-helm"]
ARGOCD_COMPONENTS = ["argocd-server", "argocd-repo-server", "argocd-application-controller",
                     "argocd-applicationset-controller", "argocd-notifications-controller",
                     "argocd-dex-server", "argocd-redis"]
MIN_COVERAGE = 0.95
DRIVER_CPU_MAX_PCT = 70.0
MIB = 1048576.0


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_json(path):
    with open(path) as handle:
        return json.load(handle)


def read_jsonl(path):
    rows = []
    if not os.path.exists(path):
        return rows
    with open(path) as handle:
        for line in handle:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def median(values):
    values = [v for v in values if v is not None]
    return round(statistics.median(values), 3) if values else None


def kib_to_mib(value):
    return None if value is None else round(value / 1024.0, 3)


def bytes_to_mib(value):
    return None if value is None else round(value / MIB, 3)


def diff(a, b):
    return None if a is None or b is None else round(a - b, 3)


def node_cpu_millicores(samples):
    rows = [s for s in samples if s.get("node", {}).get("jiffies")]
    if len(rows) < 2:
        return None, None
    first, last = rows[0]["node"], rows[-1]["node"]
    keys = ["user", "nice", "system", "idle", "iowait", "irq", "softirq", "steal"]
    delta = {k: last["jiffies"][k] - first["jiffies"][k] for k in keys}
    total = sum(delta.values())
    if total <= 0:
        return None, None
    cpus = last.get("cpuCount") or first.get("cpuCount")
    busy = total - delta["idle"] - delta["iowait"]
    steal_pct = round(delta["steal"] / total * 100.0, 3)
    return round(busy / total * cpus * 1000.0, 3), steal_pct


def cgroup_cpu_millicores(samples, getter):
    points = [(s["ts"], getter(s)) for s in samples]
    points = [(t, v) for t, v in points if v is not None]
    if len(points) < 2:
        return None
    (t0, v0), (t1, v1) = points[0], points[-1]
    if t1 <= t0 or v1 < v0:
        return None
    return round((v1 - v0) / 1e6 / (t1 - t0) * 1000.0, 3)


def pod_in(sample, component):
    return [p for p in sample.get("pods") or [] if p.get("component") == component]


def component_breakdown(samples, components):
    out = {}
    for component in components:
        if component == "k3s-server":
            rows = [s.get("k3sService") for s in samples if s.get("k3sService")]
            out[component] = {
                "processRssMiB": kib_to_mib(median([r.get("processRssKiB") for r in rows])),
                "processPssMiB": kib_to_mib(median([r.get("processPssKiB") for r in rows])),
                "memoryCurrentMiB": bytes_to_mib(median([r.get("memoryCurrentBytes") for r in rows])),
                "workingSetMiB": bytes_to_mib(median([r.get("workingSetBytes") for r in rows])),
                "cpuMillicores": cgroup_cpu_millicores(samples, lambda s: (s.get("k3sService") or {}).get("cpuUsageUsec")),
                "pods": 1 if rows else 0,
            }
            continue
        rss, pss, current, ws = [], [], [], []
        counts = []
        for s in samples:
            pods = pod_in(s, component)
            if not pods:
                continue
            counts.append(len(pods))
            rss.append(sum(p["processRssKiB"] for p in pods) if all(p.get("processRssKiB") is not None for p in pods) else None)
            pss.append(sum(p["processPssKiB"] for p in pods) if all(p.get("processPssKiB") is not None for p in pods) else None)
            current.append(sum(p["memoryCurrentBytes"] for p in pods) if all(p.get("memoryCurrentBytes") is not None for p in pods) else None)
            ws.append(sum(p["workingSetBytes"] for p in pods) if all(p.get("workingSetBytes") is not None for p in pods) else None)

        def usage(s, component=component):
            pods = pod_in(s, component)
            if not pods or any(p.get("cpuUsageUsec") is None for p in pods):
                return None
            return sum(p["cpuUsageUsec"] for p in pods)

        out[component] = {
            "processRssMiB": kib_to_mib(median(rss)),
            "processPssMiB": kib_to_mib(median(pss)),
            "memoryCurrentMiB": bytes_to_mib(median(current)),
            "workingSetMiB": bytes_to_mib(median(ws)),
            "cpuMillicores": cgroup_cpu_millicores(samples, usage),
            "pods": max(counts) if counts else 0,
        }
    return out


def litellm_metrics(samples):
    rss, pss, current, ws, anon = [], [], [], [], []
    for s in samples:
        pods = pod_in(s, "litellm")
        if len(pods) != 1:
            continue
        containers = [c for c in pods[0].get("containers") or [] if c.get("name") in (None, "litellm")]
        source = containers[0] if len(containers) == 1 else pods[0]
        rss.append(source.get("processRssKiB"))
        pss.append(source.get("processPssKiB"))
        current.append(source.get("memoryCurrentBytes"))
        ws.append(source.get("workingSetBytes"))
        anon.append(source.get("memoryAnonBytes"))

    def usage(s):
        pods = pod_in(s, "litellm")
        if len(pods) != 1:
            return None
        containers = [c for c in pods[0].get("containers") or [] if c.get("name") in (None, "litellm")]
        source = containers[0] if len(containers) == 1 else pods[0]
        return source.get("cpuUsageUsec")

    return {
        "memoryRssMiB": kib_to_mib(median(rss)),
        "processPssMiB": kib_to_mib(median(pss)),
        "memoryCurrentMiB": bytes_to_mib(median(current)),
        "memoryAnonMiB": bytes_to_mib(median(anon)),
        "workingSetMiB": bytes_to_mib(median(ws)),
        "cpuMillicores": cgroup_cpu_millicores(samples, usage),
        "samplesWithPod": len(rss),
    }


def pod_health(pods_rows, start, end):
    rows = [r for r in pods_rows if r.get("pods") is not None and start <= r["ts"] <= end]
    restarts = {}
    not_ready = set()
    images = {}
    for r in rows:
        for pod in r["pods"]:
            # Completed install Jobs (klipper-helm) are not running pods.
            if pod.get("phase") == "Succeeded":
                continue
            key = f"{pod['namespace']}/{pod['name']}"
            for c in pod.get("containers") or []:
                rc = c.get("restartCount")
                if rc is not None:
                    restarts[key] = max(restarts.get(key, 0), rc)
                if c.get("ready") is False and pod.get("component") != "klipper-helm":
                    not_ready.add(key)
                if c.get("image"):
                    images.setdefault(c["image"], set()).add(c.get("imageId"))
    return {
        "podListPolls": len(rows),
        "maxRestartCount": max(restarts.values()) if restarts else 0,
        "podsNotReady": sorted(not_ready),
        "images": {k: sorted(v for v in vals if v) for k, vals in sorted(images.items())},
    }


def _restart_counts(row):
    """restartCount per (namespace, pod uid, container) for pods that are not completed Jobs."""
    counts = {}
    for pod in row.get("pods") or []:
        if pod.get("phase") == "Succeeded":
            continue
        meta_name = pod.get("name")
        uid = pod.get("uid") or f"name:{meta_name}"
        for c in pod.get("containers") or []:
            rc = c.get("restartCount")
            if rc is None:
                continue
            key = (pod.get("namespace"), uid, c.get("name"))
            counts[key] = (rc, f"{pod.get('namespace')}/{meta_name}")
    return counts


def window_restarts(pods_rows, start, end):
    """Restarts that happened inside [start, end].

    restartCount is cumulative since the container was created, so restarts during
    an install before the window (for example argocd-dex-server) must not fail the
    window. A container counts as restarted in the window when its restartCount
    rises above its baseline (its value in the last poll at or before the window
    start, or in the first poll it appears in), or when a pod uid that was not in
    the baseline appears inside the window with restartCount > 0.
    """
    rows = sorted((r for r in pods_rows if r.get("pods") is not None), key=lambda r: r["ts"])
    before = [r for r in rows if r["ts"] <= start]
    inside = [r for r in rows if start <= r["ts"] <= end]
    baseline = {}
    baseline_known = set()
    if before:
        for key, (rc, _) in _restart_counts(before[-1]).items():
            baseline[key] = rc
            baseline_known.add(key)
    restarted = set()
    pre_window = max((rc for rc, _ in _restart_counts(before[-1]).values()), default=0) if before else 0
    for row in inside:
        for key, (rc, label) in _restart_counts(row).items():
            if key in baseline_known:
                if rc > baseline[key]:
                    restarted.add(label)
                    baseline[key] = rc
            else:
                # First sighting: baseline for a uid already present at window start is
                # its first observed value; a uid that appears later with restarts counts.
                baseline_known.add(key)
                baseline[key] = rc
                if rc > 0 and (before or row is not inside[0]):
                    restarted.add(label)
    if not before and inside:
        # No poll at or before window start: the first in-window poll is the baseline.
        pre_window = max((rc for rc, _ in _restart_counts(inside[0]).values()), default=0)
    return {
        "restartsInWindow": len(restarted),
        "podsRestartedInWindow": sorted(restarted),
        "preWindowMaxRestartCount": pre_window,
        "baselinePollBeforeWindow": bool(before),
    }


def kernel_oom_lines(path):
    if not os.path.exists(path):
        return None
    with open(path, errors="replace") as handle:
        return [line.rstrip("\n") for line in handle if "Out of memory" in line or "oom-kill" in line or "Killed process" in line]


def driver_cpu_pct(path, start, end):
    rows = []
    if not os.path.exists(path):
        return None
    with open(path) as handle:
        header = None
        for line in handle:
            parts = line.strip().split(",")
            if header is None:
                header = parts
                continue
            row = dict(zip(header, parts))
            try:
                ts = float(row["ts"])
            except (KeyError, ValueError):
                continue
            if start <= ts <= end:
                rows.append({k: int(row[k]) for k in ("user", "nice", "system", "idle", "iowait", "irq", "softirq", "steal") if row.get(k)})
    if len(rows) < 2:
        return None
    first, last = rows[0], rows[-1]
    total = sum(last[k] - first[k] for k in first)
    if total <= 0:
        return None
    busy = total - (last["idle"] - first["idle"]) - (last["iowait"] - first["iowait"])
    return round(busy / total * 100.0, 3)


def summarize_stage(stage, marker, samples, pods_rows, window_s, raw_dir):
    start, end = marker["windowStartEpochS"], marker["windowEndEpochS"]
    window = [s for s in samples if start <= s["ts"] <= end and s.get("stage") in (stage, None)]
    cpu, steal = node_cpu_millicores(window)
    expected = max(1, int(round(end - start)))
    summary = {
        "stage": stage,
        "windowStartEpochS": start,
        "windowEndEpochS": end,
        "windowSeconds": round(end - start, 3),
        "samples": len(window),
        "expectedSamples": expected,
        "sampleCoverage": round(len(window) / expected, 4),
        "node": {
            "usedMiBMedian": median([s["node"].get("usedMiB") for s in window]),
            "memTotalMiB": kib_to_mib(median([s["node"].get("memTotalKiB") for s in window])),
            "memAvailableMiBMedian": kib_to_mib(median([s["node"].get("memAvailableKiB") for s in window])),
            "cpuMillicores": cpu,
            "cpuStealPct": steal,
            "cpuCount": median([s["node"].get("cpuCount") for s in window]),
        },
        "components": component_breakdown(window, K3S_COMPONENTS + ARGOCD_COMPONENTS + ["litellm"]),
        "podHealth": pod_health(pods_rows, start, end),
    }
    summary["podHealth"].update(window_restarts(pods_rows, start, end))
    if stage in ("litellm-idle", "litellm-loaded"):
        summary["litellm"] = litellm_metrics(window)
    summary["validityChecks"] = {
        "coverageOk": summary["sampleCoverage"] >= MIN_COVERAGE,
        "windowLengthOk": abs((end - start) - window_s) <= max(5.0, 0.02 * window_s),
        "noPodRestarts": summary["podHealth"]["restartsInWindow"] == 0,
        "allPodsReady": not summary["podHealth"]["podsNotReady"],
    }
    return summary


def build(raw_dir, settle_s, window_s):
    markers_path = os.path.join(raw_dir, "stages.json")
    markers = read_json(markers_path)
    samples = read_jsonl(os.path.join(raw_dir, "samples.jsonl"))
    pods_rows = read_jsonl(os.path.join(raw_dir, "pods.jsonl"))
    problems = []
    stage_docs = {}
    for stage in STAGES:
        marker = (markers.get("stages") or {}).get(stage)
        if not marker or marker.get("windowStartEpochS") is None or marker.get("windowEndEpochS") is None:
            problems.append(f"stage {stage} missing")
            continue
        stage_docs[stage] = summarize_stage(stage, marker, samples, pods_rows, window_s, raw_dir)

    raw_hashes = {}
    for name in sorted(os.listdir(raw_dir)):
        full = os.path.join(raw_dir, name)
        if os.path.isfile(full):
            raw_hashes[name] = sha256_file(full)

    def node_metric(stage, key):
        doc = stage_docs.get(stage)
        return None if doc is None else doc["node"][key]

    components = None
    litellm = None
    if all(s in stage_docs for s in ("bare-os", "stock-k3s", "argo-cd")):
        components = {
            "k3s": {
                "memoryMiB": diff(node_metric("stock-k3s", "usedMiBMedian"), node_metric("bare-os", "usedMiBMedian")),
                "cpuMillicores": diff(node_metric("stock-k3s", "cpuMillicores"), node_metric("bare-os", "cpuMillicores")),
                "method": "stock-k3s minus bare-os, same apply; node used = MemTotal - MemAvailable",
                "excludesNodeReservation": True,
            },
            "argo-cd": {
                "memoryMiB": diff(node_metric("argo-cd", "usedMiBMedian"), node_metric("stock-k3s", "usedMiBMedian")),
                "cpuMillicores": diff(node_metric("argo-cd", "cpuMillicores"), node_metric("stock-k3s", "cpuMillicores")),
                "method": "argo-cd minus stock-k3s, same apply; node used = MemTotal - MemAvailable",
                "excludesNodeReservation": True,
            },
        }
    if all(s in stage_docs for s in ("litellm-idle", "litellm-loaded")):
        idle = stage_docs["litellm-idle"]["litellm"]
        loaded = stage_docs["litellm-loaded"]["litellm"]
        litellm = {
            "idle": {"memoryRssMiB": idle["memoryRssMiB"], "cpuMillicores": idle["cpuMillicores"]},
            "loaded": {"memoryRssMiB": loaded["memoryRssMiB"], "cpuMillicores": loaded["cpuMillicores"]},
            "crossCheck": {"idle": idle, "loaded": loaded},
        }

    loaded_marker = (markers.get("stages") or {}).get("litellm-loaded") or {}
    driver_cpu = None
    if loaded_marker.get("windowStartEpochS") is not None:
        driver_cpu = driver_cpu_pct(os.path.join(raw_dir, "driver-cpu.csv"),
                                    loaded_marker["windowStartEpochS"], loaded_marker["windowEndEpochS"])
    oom = kernel_oom_lines(os.path.join(raw_dir, "kernel.log"))
    k6 = None
    k6_path = os.path.join(raw_dir, "k6-summary.json")
    if os.path.exists(k6_path):
        try:
            summary = read_json(k6_path)
            metrics = summary.get("metrics", {})
            reqs = metrics.get("http_reqs", {})
            failed = metrics.get("http_req_failed", {})
            dur = metrics.get("http_req_duration", {})
            k6 = {
                "requests": reqs.get("count"),
                "requestsPerSecond": reqs.get("rate"),
                "failedRate": failed.get("value", failed.get("fails")),
                "durationMs": {k: dur.get(k) for k in ("med", "p(95)", "p(99)", "avg", "max")},
                "checksRate": (metrics.get("checks") or {}).get("value"),
            }
        except (ValueError, AttributeError):
            k6 = {"error": "k6-summary.json is not valid JSON"}

    checks = {
        "allStagesCollected": len(stage_docs) == len(STAGES),
        "stageCoverageOk": all(d["validityChecks"]["coverageOk"] for d in stage_docs.values()) and len(stage_docs) == len(STAGES),
        "stageWindowLengthOk": all(d["validityChecks"]["windowLengthOk"] for d in stage_docs.values()) and len(stage_docs) == len(STAGES),
        "noPodRestarts": all(d["validityChecks"]["noPodRestarts"] for d in stage_docs.values()),
        "allPodsReady": all(d["validityChecks"]["allPodsReady"] for d in stage_docs.values()),
        "cgroupV2": markers.get("cgroupV2") is True,
        "noKernelOom": oom is not None and len(oom) == 0,
        "driverCpuBelow70Pct": driver_cpu is not None and driver_cpu < DRIVER_CPU_MAX_PCT,
        "pinsMatch": markers.get("pinsMatch") is True,
    }
    validity = dict(checks)
    validity["valid"] = all(checks.values())
    validity["problems"] = problems + [k for k, v in checks.items() if not v]

    apply_doc = {
        "schemaVersion": "k8s-footprint-wave1-apply/1",
        "campaign": "k8s-footprint-wave1",
        "stages": STAGES,
        "timing": {"settleSeconds": settle_s, "windowSeconds": window_s, "sampleIntervalSeconds": 1},
        "stageSummaries": {s: stage_docs[s] for s in STAGES if s in stage_docs},
        "components": components,
        "litellm": litellm,
        "loadedStage": {"driverCpuPct": driver_cpu, "driverCpuMaxPct": DRIVER_CPU_MAX_PCT, "k6": k6},
        "kernelOomLines": oom,
        "pins": markers.get("pins"),
        "covariates": markers.get("covariates"),
        "validity": validity,
        "rawFiles": {"sha256": raw_hashes},
    }
    return stage_docs, apply_doc


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--raw", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--settle", type=float, default=300)
    parser.add_argument("--window", type=float, default=600)
    args = parser.parse_args()
    stage_docs, apply_doc = build(args.raw, args.settle, args.window)
    os.makedirs(args.out, exist_ok=True)
    for stage, doc in stage_docs.items():
        doc = dict(doc, ok=True, validity={"valid": all(doc["validityChecks"].values()), "checks": doc["validityChecks"]})
        with open(os.path.join(args.out, f"stage-{stage}.json"), "w") as handle:
            json.dump(doc, handle, indent=2, sort_keys=True)
            handle.write("\n")
    apply_doc["ok"] = True
    with open(os.path.join(args.out, "apply.json"), "w") as handle:
        json.dump(apply_doc, handle, indent=2, sort_keys=True)
        handle.write("\n")
    json.dump({"ok": True, "valid": apply_doc["validity"]["valid"], "problems": apply_doc["validity"]["problems"]}, sys.stdout)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
