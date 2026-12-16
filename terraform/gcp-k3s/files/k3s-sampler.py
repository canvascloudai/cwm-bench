#!/usr/bin/env python3
"""cwm-bench k3s-burst guest sampler. Runs on the K3s node as a systemd unit.

Every second it appends one CSV row to <out>/samples.csv:
  node memory (/proc/meminfo), CPU jiffies incl. steal (/proc/stat), CPU and
  memory pressure (/proc/pressure, PSI), load average and run queue, and the
  app pod's cgroup v2 memory.current, memory.peak and oom_kill count.
Every 5 seconds it appends the app pod's restart count and last termination
reason to <out>/pods.jsonl. It never changes anything on the node, and it
records missing values as empty fields, never as zero. Standard library only.
"""
import argparse
import csv
import glob
import json
import os
import subprocess
import time

NAMESPACE = "cwm-k3s-burst"
SELECTOR = "app=k3s-burst"
FIELDS = [
    "ts", "mem_total_kib", "mem_available_kib", "mem_free_kib", "buffers_kib", "cached_kib",
    "swap_used_kib", "cpu_user", "cpu_nice", "cpu_system", "cpu_idle", "cpu_iowait", "cpu_irq",
    "cpu_softirq", "cpu_steal", "procs_running", "procs_blocked", "load1",
    "psi_cpu_some_avg10", "psi_cpu_some_total_us", "psi_cpu_full_avg10", "psi_cpu_full_total_us",
    "psi_mem_some_avg10", "psi_mem_some_total_us", "psi_mem_full_avg10", "psi_mem_full_total_us",
    "pod_uid", "pod_mem_current_bytes", "pod_mem_peak_bytes", "pod_oom_kill",
]


def read(path):
    try:
        with open(path) as handle:
            return handle.read()
    except OSError:
        return None


def meminfo():
    text = read("/proc/meminfo") or ""
    values = {}
    for line in text.splitlines():
        key, _, rest = line.partition(":")
        parts = rest.split()
        if parts:
            values[key] = int(parts[0])
    swap = None
    if "SwapTotal" in values and "SwapFree" in values:
        swap = values["SwapTotal"] - values["SwapFree"]
    return {
        "mem_total_kib": values.get("MemTotal"), "mem_available_kib": values.get("MemAvailable"),
        "mem_free_kib": values.get("MemFree"), "buffers_kib": values.get("Buffers"),
        "cached_kib": values.get("Cached"), "swap_used_kib": swap,
    }


def procstat():
    out = {}
    for line in (read("/proc/stat") or "").splitlines():
        parts = line.split()
        if parts and parts[0] == "cpu":
            names = ["cpu_user", "cpu_nice", "cpu_system", "cpu_idle", "cpu_iowait", "cpu_irq", "cpu_softirq", "cpu_steal"]
            for name, value in zip(names, parts[1:9]):
                out[name] = int(value)
        elif parts and parts[0] in ("procs_running", "procs_blocked"):
            out[parts[0]] = int(parts[1])
    load = (read("/proc/loadavg") or "").split()
    out["load1"] = float(load[0]) if load else None
    return out


def psi(kind):
    out = {}
    for line in (read(f"/proc/pressure/{kind}") or "").splitlines():
        parts = line.split()
        if not parts:
            continue
        scope = parts[0]
        kv = dict(item.split("=", 1) for item in parts[1:] if "=" in item)
        out[f"psi_{'mem' if kind == 'memory' else kind}_{scope}_avg10"] = kv.get("avg10")
        out[f"psi_{'mem' if kind == 'memory' else kind}_{scope}_total_us"] = kv.get("total")
    return out


def pod_state():
    try:
        raw = subprocess.run(
            ["/usr/local/bin/kubectl", "-n", NAMESPACE, "get", "pod", "-l", SELECTOR, "-o", "json"],
            capture_output=True, text=True, timeout=10,
        ).stdout
        items = json.loads(raw).get("items", []) if raw else []
    except Exception:
        return None
    if not items:
        return None
    pod = items[0]
    status = (pod.get("status", {}).get("containerStatuses") or [{}])[0]
    last = (status.get("lastState") or {}).get("terminated") or {}
    return {
        "uid": pod.get("metadata", {}).get("uid"),
        "name": pod.get("metadata", {}).get("name"),
        "phase": pod.get("status", {}).get("phase"),
        "ready": status.get("ready"),
        "restartCount": status.get("restartCount"),
        "lastTerminatedReason": last.get("reason"),
        "lastTerminatedExitCode": last.get("exitCode"),
        "lastTerminatedAt": last.get("finishedAt"),
    }


def pod_cgroup(uid):
    if not uid:
        return None
    patterns = [
        f"/sys/fs/cgroup/kubepods*.slice/**/*pod{uid.replace('-', '_')}.slice",
        f"/sys/fs/cgroup/kubepods*/**/pod{uid}",
    ]
    for pattern in patterns:
        found = glob.glob(pattern, recursive=True)
        if found:
            return found[0]
    return None


def pod_memory(path):
    out = {"pod_mem_current_bytes": None, "pod_mem_peak_bytes": None, "pod_oom_kill": None}
    if not path:
        return out
    current = read(os.path.join(path, "memory.current"))
    peak = read(os.path.join(path, "memory.peak"))
    events = read(os.path.join(path, "memory.events")) or ""
    out["pod_mem_current_bytes"] = int(current) if current and current.strip().isdigit() else None
    out["pod_mem_peak_bytes"] = int(peak) if peak and peak.strip().isdigit() else None
    for line in events.splitlines():
        key, _, value = line.partition(" ")
        if key == "oom_kill":
            out["pod_oom_kill"] = int(value)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--interval", type=float, default=1.0)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    samples_path = os.path.join(args.out, "samples.csv")
    new_file = not os.path.exists(samples_path)
    samples = open(samples_path, "a", newline="")
    pods = open(os.path.join(args.out, "pods.jsonl"), "a")
    writer = csv.DictWriter(samples, fieldnames=FIELDS)
    if new_file:
        writer.writeheader()
    state, cgroup, last_pod_poll = None, None, 0.0
    next_tick = time.time()
    while True:
        now = time.time()
        if now - last_pod_poll >= 5.0:
            last_pod_poll = now
            state = pod_state()
            cgroup = pod_cgroup(state and state.get("uid"))
            pods.write(json.dumps({"ts": round(now, 3), "pod": state}, sort_keys=True) + "\n")
            pods.flush()
        row = {"ts": round(now, 3), "pod_uid": state and state.get("uid")}
        row.update(meminfo())
        row.update(procstat())
        row.update(psi("cpu"))
        row.update(psi("memory"))
        row.update(pod_memory(cgroup))
        writer.writerow({key: ("" if row.get(key) is None else row.get(key)) for key in FIELDS})
        samples.flush()
        next_tick += args.interval
        time.sleep(max(0.0, next_tick - time.time()))


if __name__ == "__main__":
    main()
