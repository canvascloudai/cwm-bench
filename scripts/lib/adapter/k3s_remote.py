#!/usr/bin/env python3
"""Read-only helpers the adapter runs on the k3s-burst VMs over gcloud ssh.

The adapter copies this file to /tmp on the K3s node or the driver and runs one
subcommand. Every subcommand prints one JSON object between markers. Only
node-restart changes anything: it restarts the app Deployment between rungs,
as the preregistration's baseline gate requires. Standard library only.
"""
from __future__ import annotations

import base64
import gzip
import json
import os
import statistics
import subprocess
import sys
import time
import urllib.request

KUBECTL = "/usr/local/bin/kubectl"
KUBECONFIG = "/etc/rancher/k3s/k3s.yaml"
NAMESPACE = "cwm-k3s-burst"
DEPLOYMENT = "k3s-burst"
NODE_NAME = "cwm-k3s-node"
SAMPLER_DIR = "/var/lib/cwm-k3s-sampler"
OOM_WORDS = ("out of memory", "oom-kill", "oom_kill", "oom_reaper", "killed process", "memory cgroup out of memory")
EVENT_FIELDS = ("Evicted", "EvictionThresholdMet", "OOMKilling", "SystemOOM", "Killing",
                "NodeNotReady", "BackOff", "Unhealthy", "Started", "Pulled", "Created")


def emit(payload):
    sys.stdout.write("---K3S_JSON---\n" + json.dumps(payload, sort_keys=True) + "\n---END_K3S_JSON---\n")


def run(args, timeout=60):
    env = dict(os.environ, KUBECONFIG=KUBECONFIG)
    try:
        done = subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env)
        return done.returncode, done.stdout, done.stderr
    except Exception as err:  # noqa: BLE001
        return 127, "", str(err)


def kube_json(*args):
    code, out, _ = run([KUBECTL, *args, "-o", "json"])
    if code != 0 or not out:
        return None
    try:
        return json.loads(out)
    except ValueError:
        return None


def b64gz(data: bytes) -> str:
    return base64.b64encode(gzip.compress(data, mtime=0)).decode()


def tail_lines(path, max_lines):
    try:
        with open(path, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            size = handle.tell()
            handle.seek(max(0, size - 65536))
            data = handle.read().decode(errors="replace")
    except OSError:
        return [], None
    lines = data.splitlines()
    try:
        with open(path) as handle:
            header = handle.readline().strip()
    except OSError:
        header = None
    return lines[-max_lines:], header


def memory_now():
    lines, header = tail_lines(os.path.join(SAMPLER_DIR, "samples.csv"), 30)
    if not header:
        return {"usedMiBMedian30s": None, "memTotalMiB": None, "samples": 0, "latestTs": None}
    cols = header.split(",")
    used, total, latest = [], [], None
    for line in lines:
        parts = line.split(",")
        if len(parts) != len(cols) or parts[0] == "ts":
            continue
        row = dict(zip(cols, parts))
        try:
            t, a = float(row["mem_total_kib"]), float(row["mem_available_kib"])
            latest = float(row["ts"])
        except (KeyError, ValueError):
            continue
        used.append((t - a) / 1024.0)
        total.append(t / 1024.0)
    return {
        "usedMiBMedian30s": round(statistics.median(used), 1) if used else None,
        "memTotalMiB": round(statistics.median(total), 1) if total else None,
        "samples": len(used),
        "latestTs": latest,
    }


def app_pods():
    data = kube_json("-n", NAMESPACE, "get", "pod", "-l", "app=k3s-burst")
    items = (data or {}).get("items", [])
    return [p for p in items if not p.get("metadata", {}).get("deletionTimestamp")]


def pod_summary(pod):
    status = (pod.get("status", {}).get("containerStatuses") or [{}])[0]
    env = {e.get("name"): e.get("value") for e in (pod.get("spec", {}).get("containers") or [{}])[0].get("env", [])}
    return {"ready": bool(status.get("ready")), "restartCount": status.get("restartCount"),
            "gitSha": env.get("GIT_SHA")}


def k3s_restarts():
    code, out, _ = run(["systemctl", "show", "-p", "NRestarts", "--value", "k3s"])
    try:
        return int(out.strip()) if code == 0 else None
    except ValueError:
        return None


def node_ready():
    node = kube_json("get", "node", NODE_NAME) or {}
    conditions = node.get("status", {}).get("conditions", [])
    node_ok = any(c.get("type") == "Ready" and c.get("status") == "True" for c in conditions)
    traefik = kube_json("-n", "kube-system", "get", "deploy", "traefik") or {}
    want = traefik.get("spec", {}).get("replicas")
    have = traefik.get("status", {}).get("availableReplicas")
    pods = app_pods()
    pod = pod_summary(pods[0]) if len(pods) == 1 else None
    code, out, _ = run(["systemctl", "is-active", "cwm-k3s-sampler"])
    mem = memory_now()
    fresh = mem["latestTs"] is not None and time.time() - mem["latestTs"] < 10
    try:
        with open("/opt/cwm-k3s/READY.json") as handle:
            ready_info = json.load(handle)
    except (OSError, ValueError):
        ready_info = None
    return {
        "nodeReady": node_ok,
        "traefikReady": bool(want) and have == want,
        "appPods": len(pods),
        "pod": pod,
        "samplerActive": out.strip() == "active" and fresh,
        "readyInfo": ready_info,
        "memory": mem,
        "k3sServiceRestarts": k3s_restarts(),
    }


def node_restart():
    code, _, err = run([KUBECTL, "-n", NAMESPACE, "rollout", "restart", f"deploy/{DEPLOYMENT}"])
    if code != 0:
        return {"ok": False, "step": "rollout restart", "detail": err[-300:]}
    code, _, err = run([KUBECTL, "-n", NAMESPACE, "rollout", "status", f"deploy/{DEPLOYMENT}", "--timeout=300s"], timeout=330)
    if code != 0:
        return {"ok": False, "step": "rollout status", "detail": err[-300:]}
    deadline = time.time() + 120
    while time.time() < deadline:
        data = kube_json("-n", NAMESPACE, "get", "pod", "-l", "app=k3s-burst")
        items = (data or {}).get("items", [])
        if len(items) == 1 and pod_summary(items[0])["ready"]:
            return {"ok": True, "restartedAt": round(time.time(), 3)}
        time.sleep(2)
    return {"ok": False, "step": "old pod still terminating"}


def filter_since(path, since, is_csv):
    try:
        with open(path) as handle:
            lines = handle.read().splitlines()
    except OSError:
        return None
    out = []
    for index, line in enumerate(lines):
        if is_csv and index == 0:
            out.append(line)
            continue
        try:
            ts = float(line.split(",", 1)[0]) if is_csv else float(json.loads(line).get("ts"))
        except (ValueError, AttributeError):
            continue
        if ts >= since:
            out.append(line)
    return "\n".join(out) + "\n"


def event_ts(ev):
    from datetime import datetime
    for key in ("eventTime", "lastTimestamp", "firstTimestamp"):
        value = ev.get(key) or (ev.get("metadata", {}).get("creationTimestamp") if key == "firstTimestamp" else None)
        if value:
            try:
                return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
            except ValueError:
                continue
    return None


def node_fetch(since):
    files = {}
    samples = filter_since(os.path.join(SAMPLER_DIR, "samples.csv"), since, True)
    pods = filter_since(os.path.join(SAMPLER_DIR, "pods.jsonl"), since, False)
    if samples is not None:
        files["samples.csv"] = b64gz(samples.encode())
    if pods is not None:
        files["pods.jsonl"] = b64gz(pods.encode())
    code, out, _ = run(["sudo", "-n", "journalctl", "-k", "--no-pager", "-o", "short-unix", f"--since=@{int(since)}"], timeout=120)
    kernel_source = "journalctl -k"
    if code != 0:
        out, kernel_source = "", None
    kernel = [l for l in out.splitlines() if any(w in l.lower() for w in OOM_WORDS)]
    files["kernel-oom.log"] = b64gz(("\n".join(kernel) + ("\n" if kernel else "")).encode())
    events = []
    data = kube_json("get", "events", "-A") or {}
    for ev in data.get("items", []):
        ts = event_ts(ev)
        if ev.get("reason") in EVENT_FIELDS and ts is not None and ts >= since:
            obj = ev.get("involvedObject", {})
            events.append({"ts": ts, "reason": ev.get("reason"), "type": ev.get("type"),
                           "namespace": obj.get("namespace"), "kind": obj.get("kind"),
                           "name": obj.get("name"), "count": ev.get("count"),
                           "message": (ev.get("message") or "")[:300]})
    files["events.json"] = b64gz(json.dumps(events, sort_keys=True).encode())
    try:
        with open("/opt/cwm-k3s/READY.json", "rb") as handle:
            files["ready.json"] = b64gz(handle.read())
    except OSError:
        pass
    return {"files": files, "kernelLogSource": kernel_source, "k3sServiceRestarts": k3s_restarts()}


def target():
    try:
        with open("/opt/cwm-bench/TARGET.env") as handle:
            for line in handle:
                line = line.strip()
                if line.startswith("export TARGET="):
                    return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return None


def get(url, timeout):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as res:
            return res.status, res.read()
    except Exception:  # noqa: BLE001
        return None, b""


def driver_gate(seconds, interval, timeout):
    base = target()
    if not base:
        return {"ok": False, "detail": "TARGET missing"}
    status, body = get(base.rstrip("/") + "/healthz", timeout)
    try:
        git_sha = json.loads(body).get("gitSha") if status == 200 else None
    except ValueError:
        git_sha = None
    attempts = failures = 0
    end = time.time() + seconds
    next_tick = time.time()
    while time.time() < end:
        attempts += 1
        status, _ = get(base.rstrip("/") + "/status", timeout)
        if status != 200:
            failures += 1
        next_tick += interval
        time.sleep(max(0.0, next_tick - time.time()))
    try:
        import hashlib
        with open("/opt/cwm-bench/workload.json", "rb") as handle:
            workload_sha = hashlib.sha256(handle.read()).hexdigest()
    except OSError:
        workload_sha = None
    return {"ok": attempts > 0 and failures == 0, "attempts": attempts, "failures": failures,
            "healthGitSha": git_sha, "workloadSha256": workload_sha}


def driver_cpu(out):
    with open(out, "a") as handle:
        if handle.tell() == 0:
            handle.write("ts,busy,total\n")
        while True:
            with open("/proc/stat") as stat:
                parts = stat.readline().split()
            values = [int(v) for v in parts[1:9]]
            total = sum(values)
            busy = total - values[3] - values[4]
            handle.write(f"{time.time():.3f},{busy},{total}\n")
            handle.flush()
            time.sleep(1.0)


def driver_fetch(directory):
    files = {}
    for name in ("k6.json.gz", "jobs.json", "metrics-end.txt", "driver-cpu.csv", "exit.code", "started_at",
                 "completed_at", "identity.json"):
        path = os.path.join(directory, name)
        try:
            with open(path, "rb") as handle:
                data = handle.read()
        except OSError:
            continue
        files[name] = base64.b64encode(data).decode() if name.endswith(".gz") else b64gz(data)
    return {"files": files}


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "node-ready":
        emit(node_ready())
    elif cmd == "node-memory":
        emit({"memory": memory_now()})
    elif cmd == "node-restart":
        emit(node_restart())
    elif cmd == "node-fetch":
        emit(node_fetch(float(argv[2])))
    elif cmd == "driver-gate":
        emit(driver_gate(float(argv[2]), float(argv[3]), float(argv[4])))
    elif cmd == "driver-cpu":
        driver_cpu(argv[2])
    elif cmd == "driver-fetch":
        emit(driver_fetch(argv[2]))
    else:
        print(f"unknown subcommand {cmd!r}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
