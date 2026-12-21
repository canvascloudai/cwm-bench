#!/usr/bin/env python3
"""Derive one k3s-burst rung's measurements from its raw files. No scoring.

Used by the adapter's k3s-burst collect (on the runner, after the raw files
are retrieved) and by scripts/k3s_burst_score.py, so a collect and a later
recompute read the raw archive the same way. Standard library only.

Input directory (one rung of one rep):
  k6.json.gz      raw k6 JSON output from the driver (required)
  samples.csv     1 s guest samples from the K3s node (required)
  pods.jsonl      5 s pod state from the K3s node
  jobs.json       per-job log from GET /jobs/log at the end of the rung
  metrics-end.txt GET /metrics read once at the end of the rung
  kernel-oom.log  kernel log lines mentioning OOM, "<epoch_s> <text>"
  events.json     Kubernetes events (trimmed) at collect
  driver-cpu.csv  1 s driver CPU jiffies (ts,busy,total)
  meta.json       rung constants written by the adapter

Windows (prereg "Rung timing"): t0 is the burst start. baseline [t0-120 s, t0),
scored [t0, t0+600 s), recovery [t0+600 s, t0+1200 s), start <= t < end.
Probe phases come from the k6 script's own phase tag. Percentiles are
nearest-rank. A missing value is null, never zero.
"""
from __future__ import annotations

import csv
import gzip
import json
import math
import re
import statistics
import sys
from pathlib import Path

BASELINE_S = 120
SCORED_S = 600
RECOVERY_S = 600
DRIVER_CPU_INVALID_PCT = 70.0


class RawIncomplete(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def nearest_rank(values, pct):
    data = sorted(v for v in values if v is not None)
    if not data:
        return None
    rank = max(1, math.ceil(pct / 100.0 * len(data)))
    return data[rank - 1]


def rnd(value, digits=3):
    return None if value is None else round(float(value), digits)


def num(text):
    if text is None or text == "":
        return None
    try:
        return float(text)
    except ValueError:
        return None


def parse_time(text):
    # k6 JSON time, e.g. 2026-12-20T10:00:00.123456789Z or with an offset.
    from datetime import datetime
    m = re.match(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$", text)
    if not m:
        raise ValueError(f"unparseable k6 time {text!r}")
    base, frac, zone = m.groups()
    zone = "+00:00" if zone == "Z" else zone
    seconds = datetime.fromisoformat(base + zone).timestamp()
    return seconds + (float(frac) if frac else 0.0)


def read_k6(path: Path):
    if not path.exists():
        raise RawIncomplete("K6_RAW_MISSING", "k6.json.gz is missing")
    probes = {"baseline": [], "scored": [], "recovery": []}
    ok_ms = {"baseline": [], "scored": [], "recovery": []}
    timeouts = {"baseline": 0, "scored": 0, "recovery": 0}
    non2xx = {"baseline": 0, "scored": 0, "recovery": 0}
    non2xx_status = {"baseline": {}, "scored": {}, "recovery": {}}
    burst = []
    completed_gauge = []
    with gzip.open(path, "rt") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            if row.get("type") != "Point":
                continue
            data = row.get("data") or {}
            tags = data.get("tags") or {}
            metric = row.get("metric")
            role = tags.get("cwm_role")
            phase = tags.get("phase")
            if metric == "http_req_duration" and role == "probe" and phase in probes:
                probes[phase].append(float(data["value"]))
            elif metric == "http_req_duration" and role == "burst":
                end_s = parse_time(data["time"])
                burst.append({"endS": end_s, "durationMs": float(data["value"]),
                              "status": tags.get("status")})
            elif metric == "k3s_probe_ok_duration" and phase in ok_ms:
                ok_ms[phase].append(float(data["value"]))
            elif metric == "k3s_probe_timeouts" and phase in timeouts:
                timeouts[phase] += int(data["value"])
            elif metric == "k3s_probe_non2xx" and phase in non2xx:
                count_val = int(data["value"])
                non2xx[phase] += count_val
                st_key = str(tags.get("status") or "unknown")
                non2xx_status[phase][st_key] = non2xx_status[phase].get(st_key, 0) + count_val
            elif metric == "k3s_jobs_completed" and phase in ("scored", "recovery"):
                completed_gauge.append((parse_time(data["time"]), phase, float(data["value"])))
    return probes, ok_ms, timeouts, non2xx, non2xx_status, burst, completed_gauge


def probe_block(probes, ok_ms, timeouts, non2xx, non2xx_status, phase, timeout_s):
    count = len(probes[phase])
    failures = timeouts[phase] + non2xx[phase]
    ok = ok_ms[phase]
    block = {
        "count": count,
        "ok": len(ok),
        "timeouts": timeouts[phase],
        "non2xx": non2xx[phase],
        "non2xxByStatus": dict(sorted(non2xx_status[phase].items())),
        "failureRatePct": rnd(100.0 * failures / count) if count else None,
        "okP50Ms": rnd(nearest_rank(ok, 50)),
        "okP95Ms": rnd(nearest_rank(ok, 95)),
        "okP99Ms": rnd(nearest_rank(ok, 99)),
        "okMaxMs": rnd(max(ok)) if ok else None,
    }
    if phase == "scored":
        # Offline sensitivity only (prereg): a completed probe slower than the
        # threshold counts as failed. Above the client timeout it cannot be
        # recomputed, because a timed-out probe's true latency is unknown.
        sens = {}
        for threshold_s in (2, 10):
            if threshold_s >= timeout_s:
                sens[f"{threshold_s}s"] = None
            else:
                slow = sum(1 for v in ok if v > threshold_s * 1000)
                sens[f"{threshold_s}s"] = rnd(100.0 * (failures + slow) / count) if count else None
        block["sensitivityFailureRatePct"] = sens
    return block


def read_samples(path: Path):
    if not path.exists():
        raise RawIncomplete("GUEST_SAMPLES_MISSING", "samples.csv is missing")
    rows = []
    with path.open(newline="") as handle:
        for raw in csv.DictReader(handle):
            ts = num(raw.get("ts"))
            if ts is None:
                continue
            row = {key: num(value) for key, value in raw.items() if key != "pod_uid"}
            row["ts"] = ts
            row["pod_uid"] = raw.get("pod_uid") or None
            total, avail = row.get("mem_total_kib"), row.get("mem_available_kib")
            row["used_mib"] = (total - avail) / 1024.0 if total is not None and avail is not None else None
            cur = row.get("pod_mem_current_bytes")
            row["pod_cur_mib"] = cur / 1048576.0 if cur is not None else None
            rows.append(row)
    rows.sort(key=lambda r: r["ts"])
    return rows


def window(rows, start, end):
    return [r for r in rows if start <= r["ts"] < end]


def cpu_window(rows):
    keys = ["cpu_user", "cpu_nice", "cpu_system", "cpu_idle", "cpu_iowait", "cpu_irq", "cpu_softirq", "cpu_steal"]
    usable = [r for r in rows if all(r.get(k) is not None for k in keys)]
    if len(usable) < 2:
        return None

    def delta(a, b):
        d = {k: b[k] - a[k] for k in keys}
        total = sum(d.values())
        if total <= 0:
            return None
        busy = total - d["cpu_idle"] - d["cpu_iowait"]
        return 100.0 * busy / total, 100.0 * d["cpu_steal"] / total

    whole = delta(usable[0], usable[-1])
    peaks = []
    j = 0
    for i in range(len(usable)):
        while j < len(usable) and usable[j]["ts"] - usable[i]["ts"] < 10.0:
            j += 1
        if j < len(usable):
            d = delta(usable[i], usable[j])
            if d:
                peaks.append(d[0])
    return {
        "meanBusyPct": rnd(whole[0]) if whole else None,
        "meanStealPct": rnd(whole[1]) if whole else None,
        "peak10sBusyPct": rnd(max(peaks)) if peaks else None,
    }


def max_of(rows, key):
    values = [r.get(key) for r in rows if r.get(key) is not None]
    return max(values) if values else None


def node_block(rows, t0, gate_margin_mib, pod_limit_mib):
    base = window(rows, t0 - BASELINE_S, t0)
    scored = window(rows, t0, t0 + SCORED_S)
    after = window(rows, t0, t0 + SCORED_S + RECOVERY_S)
    if not scored:
        raise RawIncomplete("GUEST_SAMPLES_MISSING", "no guest samples in the scored window")
    total_mib = statistics.median(r["mem_total_kib"] / 1024.0 for r in scored if r.get("mem_total_kib") is not None)
    idle = [r["used_mib"] for r in base if r["used_mib"] is not None]
    idle_mib = statistics.median(idle) if idle else None
    used = [r for r in scored if r["used_mib"] is not None]
    peak_row = max(used, key=lambda r: r["used_mib"]) if used else None
    back = None
    if peak_row is not None and idle_mib is not None:
        for r in after:
            if r["ts"] >= peak_row["ts"] and r["used_mib"] is not None and r["used_mib"] <= idle_mib + gate_margin_mib:
                back = r["ts"] - t0
                break
    pod_peaks = [r.get("pod_mem_peak_bytes") for r in scored if r.get("pod_mem_peak_bytes") is not None]
    pod_cur = [r["pod_cur_mib"] for r in scored if r["pod_cur_mib"] is not None]
    if pod_peaks:
        pod_peak_mib, pod_source = max(pod_peaks) / 1048576.0, "memory.peak"
    elif pod_cur:
        pod_peak_mib, pod_source = max(pod_cur), "memory.current max"
    else:
        pod_peak_mib, pod_source = None, None
    idle_overhead = [r["used_mib"] - r["pod_cur_mib"] for r in base
                     if r["used_mib"] is not None and r["pod_cur_mib"] is not None]
    peak_overhead = None
    if peak_row is not None and peak_row["pod_cur_mib"] is not None:
        peak_overhead = peak_row["used_mib"] - peak_row["pod_cur_mib"]
    return {
        "sampleCount": {"baseline": len(base), "scored": len(scored),
                        "recovery": len(after) - len(scored)},
        "scoredCoveragePct": rnd(100.0 * len(scored) / SCORED_S, 1),
        "memory": {
            "memTotalMiB": rnd(total_mib, 1),
            "idleUsedMiB": rnd(idle_mib, 1),
            "idleUsedSource": "median MemTotal-MemAvailable over the 120 s baseline before t0",
            "peakUsedMiB": rnd(peak_row["used_mib"], 1) if peak_row else None,
            "peakUsedPct": rnd(100.0 * peak_row["used_mib"] / total_mib, 3) if peak_row else None,
            "peakAtS": rnd(peak_row["ts"] - t0, 1) if peak_row else None,
            "backToBaselineS": rnd(back, 1),
            "backToBaselineRule": f"first sample at or after the peak within scored+recovery at or below idleUsedMiB + {gate_margin_mib:g} MiB",
            "hostOverheadIdleMiB": rnd(statistics.median(idle_overhead), 1) if idle_overhead else None,
            "hostOverheadAtPeakMiB": rnd(peak_overhead, 1),
            "swapUsedMaxKiB": max_of(scored, "swap_used_kib"),
        },
        "pod": {
            "peakMiB": rnd(pod_peak_mib, 1),
            "peakSource": pod_source,
            "limitMiB": pod_limit_mib,
            "peakPctOfLimit": rnd(100.0 * pod_peak_mib / pod_limit_mib, 3) if pod_peak_mib is not None else None,
            "idleMiB": rnd(statistics.median([r["pod_cur_mib"] for r in base if r["pod_cur_mib"] is not None]), 1)
            if any(r["pod_cur_mib"] is not None for r in base) else None,
        },
        "cpuBaseline": cpu_window(base) or {"meanBusyPct": None, "meanStealPct": None, "peak10sBusyPct": None},
        "cpu": {
            **(cpu_window(scored) or {"meanBusyPct": None, "meanStealPct": None, "peak10sBusyPct": None}),
            "psiCpuSomeAvg10Max": rnd(max_of(scored, "psi_cpu_some_avg10")),
            "psiMemSomeAvg10Max": rnd(max_of(scored, "psi_mem_some_avg10")),
            "psiMemFullAvg10Max": rnd(max_of(scored, "psi_mem_full_avg10")),
            "procsRunningMax": max_of(scored, "procs_running"),
            "load1Max": rnd(max_of(scored, "load1")),
        },
    }


def oom_block(rows, pods_path: Path, kernel_path: Path, events_path: Path, t0, k3s_restarts):
    start, end = t0, t0 + SCORED_S + RECOVERY_S
    span = window(rows, start, end)
    before = [r for r in rows if r["ts"] < start and r.get("pod_oom_kill") is not None]
    # memory.events oom_kill of the pod cgroup counts kills inside the pod.
    cg_kills = 0
    by_uid = {}
    for r in span:
        if r.get("pod_oom_kill") is not None and r.get("pod_uid"):
            by_uid.setdefault(r["pod_uid"], []).append(r["pod_oom_kill"])
    for uid, values in by_uid.items():
        prior = [r["pod_oom_kill"] for r in before if r.get("pod_uid") == uid]
        first = prior[-1] if prior else values[0]
        cg_kills += int(max(values) - first)
    pod_rows = []
    if pods_path.exists():
        for line in pods_path.read_text().splitlines():
            if line.strip():
                pod_rows.append(json.loads(line))
    restarts = 0
    reasons = []
    uids_seen = []
    prev = {}
    for row in pod_rows:
        pod = row.get("pod") or {}
        ts = row.get("ts")
        uid = pod.get("uid")
        if uid is None or ts is None:
            continue
        count = pod.get("restartCount")
        if ts < start:
            if count is not None:
                prev[uid] = count
            continue
        if ts >= end:
            continue
        if uid not in uids_seen:
            uids_seen.append(uid)
        if count is not None:
            if uid in prev and count > prev[uid]:
                restarts += count - prev[uid]
                if pod.get("lastTerminatedReason"):
                    reasons.append(pod.get("lastTerminatedReason"))
            prev[uid] = count
    kernel_lines = []
    if kernel_path.exists():
        for line in kernel_path.read_text().splitlines():
            stamp, _, text = line.partition(" ")
            ts = num(stamp)
            if ts is not None and start <= ts < end:
                kernel_lines.append(text[:300])
    evictions = []
    if events_path.exists():
        data = json.loads(events_path.read_text() or "[]")
        for ev in data if isinstance(data, list) else []:
            when = ev.get("ts")
            if when is not None and start <= when < end and ev.get("reason") in (
                "Evicted", "EvictionThresholdMet", "OOMKilling", "SystemOOM", "Killing", "NodeNotReady",
            ):
                evictions.append({"reason": ev.get("reason"), "atS": rnd(when - t0, 1),
                                  "kind": ev.get("kind"), "name": ev.get("name")})
    node_level = [line for line in kernel_lines if "memory cgroup" not in line.lower()]
    oom_killed_count = sum(1 for r in reasons if r == "OOMKilled")
    liveness_or_error_count = sum(1 for r in reasons if r == "Error")
    evicted_count = sum(1 for e in evictions if e["reason"] == "Evicted")
    causes = []
    if oom_killed_count > 0 or cg_kills > 0:
        causes.append("oom_killed")
    if evicted_count > 0:
        causes.append("evicted")
    if len(node_level) > 0 or any(e["reason"] in ("OOMKilling", "SystemOOM") for e in evictions):
        causes.append("node_oom")
    if liveness_or_error_count > 0:
        causes.append("liveness_or_error")
    restart_cause = "none" if not causes else (causes[0] if len(causes) == 1 else "mixed")
    any_event = cg_kills > 0 or restarts > 0 or bool(kernel_lines) or any(
        e["reason"] in ("Evicted", "OOMKilling", "SystemOOM") for e in evictions)
    return {
        "window": "scored+recovery [t0, t0+1200 s)",
        "podCgroupOomKills": cg_kills,
        "podRestarts": restarts,
        "podRestartReasons": reasons,
        "oomKilledCount": oom_killed_count,
        "evictedCount": evicted_count,
        "livenessOrErrorRestartCount": liveness_or_error_count,
        "restartCause": restart_cause,
        "podUidsSeen": len(uids_seen),
        "kernelOomLines": kernel_lines,
        "nodeLevelOomLines": len(node_level),
        "kubeEvents": evictions,
        "k3sServiceRestarts": k3s_restarts,
        "oomOrRestart": bool(any_event),
    }


def jobs_block(path: Path, t0, burst_n, concurrency):
    regime = "concurrency_ge_n" if concurrency >= burst_n else "concurrency_lt_n"
    if not path.exists():
        return {"available": False, "regime": regime, "jobs": [], "startLagMs": None}
    data = json.loads(path.read_text())
    jobs = data.get("jobs") if isinstance(data, dict) else None
    if not isinstance(jobs, list):
        return {"available": False, "regime": regime, "jobs": [], "startLagMs": None}
    out, lags = [], []
    for job in jobs:
        q, s, c, f = (job.get(k) for k in ("queuedAt", "startedAt", "completedAt", "failedAt"))
        rel = lambda v: None if v is None else rnd(v / 1000.0 - t0, 3)
        lag = None if q is None or s is None else s - q
        if lag is not None:
            lags.append(lag)
        out.append({"id": job.get("id"), "queuedAtMs": q, "startedAtMs": s, "completedAtMs": c,
                    "failedAtMs": f, "queuedS": rel(q), "startedS": rel(s), "completedS": rel(c),
                    "startLagMs": lag})
    completed = [j for j in out if j["completedS"] is not None]
    return {
        "available": True,
        "clock": "epoch_ms from the pod; *S fields are seconds after t0 (driver clock)",
        "regime": regime,
        "concurrency": concurrency,
        "burstN": burst_n,
        "accepted": len(out),
        "completed": len(completed),
        "failed": sum(1 for j in out if j["failedAtMs"] is not None),
        "completedInScoredWindow": sum(1 for j in completed if j["completedS"] < SCORED_S),
        "allCompletedS": rnd(max(j["completedS"] for j in completed), 3) if out and len(completed) == len(out) else None,
        "firstQueuedS": rnd(min(j["queuedS"] for j in out if j["queuedS"] is not None), 3) if out else None,
        "startLagMs": {
            "p50": nearest_rank(lags, 50), "p95": nearest_rank(lags, 95), "max": max(lags) if lags else None,
        } if lags else None,
        "jobs": out,
    }


def event_loop_block(path: Path):
    out = {"p99Ms": None, "maxMs": None,
           "window": "pod start (or the last /metrics read) to the end of the rung; read once by the driver after k6",
           "note": "Reported, not scored."}
    if not path.exists():
        return out
    for line in path.read_text().splitlines():
        key, _, value = line.partition(" ")
        if key == "event_loop_delay_p99_ms":
            out["p99Ms"] = num(value)
        elif key == "event_loop_delay_max_ms":
            out["maxMs"] = num(value)
    return out


def driver_block(path: Path, t0):
    if not path.exists():
        return {"meanBusyPct": None, "peak10sBusyPct": None, "invalidAbovePct": DRIVER_CPU_INVALID_PCT}
    rows = []
    with path.open(newline="") as handle:
        for raw in csv.DictReader(handle):
            ts, busy, total = num(raw.get("ts")), num(raw.get("busy")), num(raw.get("total"))
            if None not in (ts, busy, total) and t0 <= ts < t0 + SCORED_S:
                rows.append((ts, busy, total))
    mean = peak = None
    if len(rows) >= 2 and rows[-1][2] > rows[0][2]:
        mean = 100.0 * (rows[-1][1] - rows[0][1]) / (rows[-1][2] - rows[0][2])
        peaks = []
        j = 0
        for i in range(len(rows)):
            while j < len(rows) and rows[j][0] - rows[i][0] < 10.0:
                j += 1
            if j < len(rows) and rows[j][2] > rows[i][2]:
                peaks.append(100.0 * (rows[j][1] - rows[i][1]) / (rows[j][2] - rows[i][2]))
        peak = max(peaks) if peaks else None
    return {"meanBusyPct": rnd(mean), "peak10sBusyPct": rnd(peak), "invalidAbovePct": DRIVER_CPU_INVALID_PCT}


def derive(directory: Path) -> dict:
    meta = json.loads((directory / "meta.json").read_text())
    burst_n = int(meta["burstN"])
    probes, ok_ms, timeouts, non2xx, non2xx_status, burst, gauge = read_k6(directory / "k6.json.gz")
    if len(burst) != burst_n:
        raise RawIncomplete("K6_RAW_INCOMPLETE", f"expected {burst_n} burst requests in raw k6, found {len(burst)}")
    if not probes["scored"]:
        raise RawIncomplete("K6_RAW_INCOMPLETE", "no probes in the scored window")
    t0 = min(b["endS"] - b["durationMs"] / 1000.0 for b in burst)
    rows = read_samples(directory / "samples.csv")
    statuses = [b["status"] for b in burst]
    burst_ms = [b["durationMs"] for b in burst]
    last_scored = [v for (ts, ph, v) in sorted(gauge) if ph == "scored"]
    last_any = [v for (ts, ph, v) in sorted(gauge)]
    driver = driver_block(directory / "driver-cpu.csv", t0)
    node = node_block(rows, t0, float(meta["gateMarginMiB"]), float(meta["podLimitMiB"]))
    reasons = []
    if driver["meanBusyPct"] is not None and driver["meanBusyPct"] > DRIVER_CPU_INVALID_PCT:
        reasons.append("DRIVER_CPU_ABOVE_70_PCT")
    return {
        "t0": {"epochS": rnd(t0, 3),
               "source": "earliest burst request: raw k6 sample time minus http_req_duration"},
        "probe": {
            "intervalS": meta["probeIntervalS"], "timeoutS": meta["probeTimeoutS"],
            **{phase: probe_block(probes, ok_ms, timeouts, non2xx, non2xx_status, phase, float(meta["probeTimeoutS"]))
               for phase in ("baseline", "scored", "recovery")},
        },
        "burst": {
            "requests": len(burst),
            "accepted": statuses.count("202"),
            "rejected": statuses.count("503"),
            "other": len(statuses) - statuses.count("202") - statuses.count("503"),
            "p50Ms": rnd(nearest_rank(burst_ms, 50)), "maxMs": rnd(max(burst_ms)),
        },
        "jobsFromProbe": {
            "completedAtEndOfScored": last_scored[-1] if last_scored else None,
            "completedAtEndOfRung": last_any[-1] if last_any else None,
        },
        "jobs": jobs_block(directory / "jobs.json", t0, burst_n, int(meta["jobConcurrency"])),
        "node": node,
        "oom": oom_block(rows, directory / "pods.jsonl", directory / "kernel-oom.log",
                         directory / "events.json", t0, meta.get("k3sServiceRestarts")),
        "driver": driver,
        "eventLoopDelay": event_loop_block(directory / "metrics-end.txt"),
        "validity": {"valid": not reasons, "reasons": reasons},
    }


def main(argv):
    if len(argv) != 2:
        print("usage: k3s_metrics.py <rung-raw-dir>", file=sys.stderr)
        return 2
    try:
        out = derive(Path(argv[1]))
    except RawIncomplete as err:
        print(json.dumps({"error": {"code": err.code, "message": str(err)}}))
        return 3
    print(json.dumps(out, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
