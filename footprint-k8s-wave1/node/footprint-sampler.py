#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave1 guest sampler (1 Hz). Standard library only.

Runs on the node as root (started by the footprint controller with sudo) and
appends one JSON object per second to <out>/samples.jsonl:

  node      /proc/meminfo (MemTotal, MemAvailable, MemFree, Buffers, Cached),
            used = MemTotal - MemAvailable, /proc/stat CPU jiffies including
            steal, CPU count, and memory/CPU PSI.
  k3sService the k3s.service cgroup (present from stage 2): memory.current,
            memory.peak, memory.stat anon/file/inactive_file, cpu.stat
            usage_usec, and the summed process Rss/Pss of its processes.
  pods      every pod cgroup below kubepods (cgroup v2 systemd or cgroupfs
            layout): the same cgroup counters, per-container cgroup counters,
            summed process Rss/Pss per pod and per container, and pod
            identity (namespace, name, uid, component) from the Kubernetes
            pod list, refreshed every 5 s.

Every 5 s it appends the pod list (images, image ids, readiness, restart
counts) to <out>/pods.jsonl. Missing values are null, never zero. It never
changes anything on the node. --once prints a single sample (smoke tests).
"""
import argparse
import glob
import json
import os
import subprocess
import sys
import time

CGROUP_ROOT = "/sys/fs/cgroup"
KUBECTL = "/usr/local/bin/kubectl"
KUBECONFIG = "/etc/rancher/k3s/k3s.yaml"

# Pod-name prefixes -> component keys used in the raw receipts.
COMPONENT_PREFIXES = [
    ("kube-system", "coredns-", "coredns"),
    ("kube-system", "traefik-", "traefik"),
    ("kube-system", "metrics-server-", "metrics-server"),
    ("kube-system", "local-path-provisioner-", "local-path-provisioner"),
    ("kube-system", "svclb-", "klipper-lb"),
    ("kube-system", "helm-install-", "klipper-helm"),
    ("argocd", "argocd-applicationset-controller-", "argocd-applicationset-controller"),
    ("argocd", "argocd-application-controller-", "argocd-application-controller"),
    ("argocd", "argocd-notifications-controller-", "argocd-notifications-controller"),
    ("argocd", "argocd-repo-server-", "argocd-repo-server"),
    ("argocd", "argocd-server-", "argocd-server"),
    ("argocd", "argocd-dex-server-", "argocd-dex-server"),
    ("argocd", "argocd-redis-", "argocd-redis"),
    ("cwm-footprint", "litellm-", "litellm"),
]


def read(path):
    try:
        with open(path) as handle:
            return handle.read()
    except OSError:
        return None


def read_int(path):
    text = read(path)
    if text is None:
        return None
    text = text.strip()
    return int(text) if text.isdigit() else None


def component_for(namespace, name):
    for ns, prefix, component in COMPONENT_PREFIXES:
        if namespace == ns and name.startswith(prefix):
            return component
    return "other"


def meminfo():
    values = {}
    for line in (read("/proc/meminfo") or "").splitlines():
        key, _, rest = line.partition(":")
        parts = rest.split()
        if parts:
            values[key] = int(parts[0])
    total = values.get("MemTotal")
    avail = values.get("MemAvailable")
    used_mib = None
    if total is not None and avail is not None:
        used_mib = round((total - avail) / 1024.0, 3)
    return {
        "memTotalKiB": total,
        "memAvailableKiB": avail,
        "memFreeKiB": values.get("MemFree"),
        "buffersKiB": values.get("Buffers"),
        "cachedKiB": values.get("Cached"),
        "usedMiB": used_mib,
    }


def procstat():
    out = {"jiffies": None, "cpuCount": os.cpu_count()}
    for line in (read("/proc/stat") or "").splitlines():
        parts = line.split()
        if parts and parts[0] == "cpu":
            names = ["user", "nice", "system", "idle", "iowait", "irq", "softirq", "steal"]
            out["jiffies"] = {name: int(value) for name, value in zip(names, parts[1:9])}
    return out


def psi():
    out = {}
    for kind in ("cpu", "memory"):
        for line in (read(f"/proc/pressure/{kind}") or "").splitlines():
            parts = line.split()
            if not parts:
                continue
            kv = dict(item.split("=", 1) for item in parts[1:] if "=" in item)
            out[f"{kind}_{parts[0]}_avg10"] = float(kv["avg10"]) if "avg10" in kv else None
    return out


def memory_stat(path):
    out = {"anon": None, "file": None, "inactiveFile": None}
    for line in (read(os.path.join(path, "memory.stat")) or "").splitlines():
        key, _, value = line.partition(" ")
        if key == "anon":
            out["anon"] = int(value)
        elif key == "file":
            out["file"] = int(value)
        elif key == "inactive_file":
            out["inactiveFile"] = int(value)
    return out


def cpu_usage_usec(path):
    for line in (read(os.path.join(path, "cpu.stat")) or "").splitlines():
        key, _, value = line.partition(" ")
        if key == "usage_usec":
            return int(value)
    return None


def cgroup_counters(path):
    stat = memory_stat(path)
    current = read_int(os.path.join(path, "memory.current"))
    working_set = None
    if current is not None and stat["inactiveFile"] is not None:
        working_set = max(0, current - stat["inactiveFile"])
    events = {}
    for line in (read(os.path.join(path, "memory.events")) or "").splitlines():
        key, _, value = line.partition(" ")
        if key in ("oom", "oom_kill"):
            events[key] = int(value)
    return {
        "memoryCurrentBytes": current,
        "memoryPeakBytes": read_int(os.path.join(path, "memory.peak")),
        "memoryAnonBytes": stat["anon"],
        "memoryFileBytes": stat["file"],
        "memoryInactiveFileBytes": stat["inactiveFile"],
        "workingSetBytes": working_set,
        "cpuUsageUsec": cpu_usage_usec(path),
        "oomKill": events.get("oom_kill"),
    }


def proc_rss_pss(pid):
    rss = pss = None
    text = read(f"/proc/{pid}/smaps_rollup")
    if text:
        for line in text.splitlines():
            if line.startswith("Rss:"):
                rss = int(line.split()[1])
            elif line.startswith("Pss:"):
                pss = int(line.split()[1])
    if rss is None:
        for line in (read(f"/proc/{pid}/status") or "").splitlines():
            if line.startswith("VmRSS:"):
                rss = int(line.split()[1])
    return rss, pss


def cgroup_pids_recursive(path):
    pids = []
    for root, _dirs, files in os.walk(path):
        if "cgroup.procs" in files:
            for line in (read(os.path.join(root, "cgroup.procs")) or "").split():
                pids.append(line)
    return pids


def process_sums(path):
    rss_total = pss_total = 0
    counted = 0
    pss_complete = True
    for pid in cgroup_pids_recursive(path):
        rss, pss = proc_rss_pss(pid)
        if rss is None:
            continue
        counted += 1
        rss_total += rss
        if pss is None:
            pss_complete = False
        else:
            pss_total += pss
    if counted == 0:
        return {"processRssKiB": None, "processPssKiB": None, "processes": 0}
    return {
        "processRssKiB": rss_total,
        "processPssKiB": pss_total if pss_complete else None,
        "processes": counted,
    }


def find_k3s_service_cgroup():
    for candidate in (
        os.path.join(CGROUP_ROOT, "system.slice", "k3s.service"),
        os.path.join(CGROUP_ROOT, "system.slice", "k3s.service.d"),
    ):
        if os.path.isdir(candidate):
            return candidate
    found = glob.glob(os.path.join(CGROUP_ROOT, "**", "k3s.service"), recursive=True)
    return found[0] if found else None


def cgroupfs_pod_uid(name, parent):
    """cgroupfs layout: <kubepods dir>/pod<uid>."""
    if "kubepods" not in parent or not name.startswith("pod"):
        return None
    rest = name[3:]
    if len(rest.replace("-", "")) == 32 and all(c in "0123456789abcdef-" for c in rest):
        return rest
    return None


def pod_uid_from_dirname(name):
    base = name
    if base.endswith(".slice"):
        base = base[: -len(".slice")]
    for prefix in ("kubepods-burstable-", "kubepods-besteffort-", "kubepods-"):
        if base.startswith(prefix) and base != prefix.rstrip("-"):
            rest = base[len(prefix):]
            if rest.startswith("pod"):
                rest = rest[3:]
            if len(rest.replace("_", "").replace("-", "")) == 32:
                return rest.replace("_", "-")
    return None


def find_pod_cgroups():
    pods = {}
    for root, dirs, _files in os.walk(CGROUP_ROOT):
        for d in list(dirs):
            uid = pod_uid_from_dirname(d) or cgroupfs_pod_uid(d, root)
            if uid and uid not in pods:
                pods[uid] = os.path.join(root, d)
        # do not descend into pod cgroups while searching
        dirs[:] = [d for d in dirs if pod_uid_from_dirname(d) is None and cgroupfs_pod_uid(d, root) is None]
    return pods


def container_id_from_dirname(name):
    base = name[: -len(".scope")] if name.endswith(".scope") else name
    for prefix in ("cri-containerd-", "crio-", "docker-"):
        if base.startswith(prefix):
            base = base[len(prefix):]
    if len(base) == 64 and all(c in "0123456789abcdef" for c in base):
        return base
    return None


def container_cgroups(pod_path):
    out = {}
    try:
        entries = os.listdir(pod_path)
    except OSError:
        return out
    for entry in entries:
        full = os.path.join(pod_path, entry)
        cid = container_id_from_dirname(entry)
        if cid and os.path.isdir(full):
            out[cid] = full
    return out


def kubectl_pods():
    if not os.path.exists(KUBECTL) or not os.path.exists(KUBECONFIG):
        return None
    env = dict(os.environ, KUBECONFIG=KUBECONFIG)
    try:
        raw = subprocess.run([KUBECTL, "get", "pods", "-A", "-o", "json"], capture_output=True,
                             text=True, timeout=15, env=env).stdout
        items = json.loads(raw).get("items", []) if raw else []
    except Exception:
        return None
    pods = []
    for pod in items:
        meta = pod.get("metadata", {})
        status = pod.get("status", {})
        containers = []
        for cs in status.get("containerStatuses") or []:
            cid = cs.get("containerID") or ""
            cid = cid.split("://", 1)[1] if "://" in cid else cid
            containers.append({
                "name": cs.get("name"),
                "containerId": cid or None,
                "image": cs.get("image"),
                "imageId": cs.get("imageID"),
                "ready": cs.get("ready"),
                "restartCount": cs.get("restartCount"),
            })
        pods.append({
            "namespace": meta.get("namespace"),
            "name": meta.get("name"),
            "uid": meta.get("uid"),
            "phase": status.get("phase"),
            "component": component_for(meta.get("namespace") or "", meta.get("name") or ""),
            "containers": containers,
        })
    return pods


def kubectl_top():
    if not os.path.exists(KUBECTL) or not os.path.exists(KUBECONFIG):
        return None
    env = dict(os.environ, KUBECONFIG=KUBECONFIG)
    try:
        raw = subprocess.run([KUBECTL, "top", "pods", "-A", "--containers", "--no-headers"],
                             capture_output=True, text=True, timeout=20, env=env)
    except Exception:
        return None
    if raw.returncode != 0:
        return None
    rows = []
    for line in raw.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 5:
            rows.append({"namespace": parts[0], "pod": parts[1], "container": parts[2],
                         "cpu": parts[3], "memory": parts[4]})
    return rows


class Sampler:
    def __init__(self):
        self.pods = None
        self.last_refresh = 0.0

    def refresh(self, now, force=False):
        if force or now - self.last_refresh >= 5.0:
            self.last_refresh = now
            pods = kubectl_pods()
            if pods is not None or self.pods is None:
                self.pods = pods
            return True
        return False

    def sample(self, stage=None):
        now = time.time()
        refreshed = self.refresh(now)
        row = {"ts": round(now, 3), "stage": stage}
        row["node"] = meminfo()
        row["node"].update(procstat())
        row["psi"] = psi()
        k3s_path = find_k3s_service_cgroup()
        if k3s_path:
            row["k3sService"] = cgroup_counters(k3s_path)
            row["k3sService"].update(process_sums(k3s_path))
        else:
            row["k3sService"] = None
        pod_paths = find_pod_cgroups()
        by_uid = {p["uid"]: p for p in (self.pods or [])}
        pods_out = []
        for uid, path in sorted(pod_paths.items()):
            info = by_uid.get(uid) or {}
            entry = {
                "uid": uid,
                "namespace": info.get("namespace"),
                "name": info.get("name"),
                "component": info.get("component", "unknown"),
            }
            entry.update(cgroup_counters(path))
            entry.update(process_sums(path))
            containers = []
            ccg = container_cgroups(path)
            names = {c["containerId"]: c["name"] for c in info.get("containers", []) if c.get("containerId")}
            for cid, cpath in sorted(ccg.items()):
                centry = {"containerId": cid, "name": names.get(cid)}
                centry.update(cgroup_counters(cpath))
                centry.update(process_sums(cpath))
                containers.append(centry)
            entry["containers"] = containers
            pods_out.append(entry)
        row["pods"] = pods_out
        return row, refreshed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out")
    parser.add_argument("--interval", type=float, default=1.0)
    parser.add_argument("--stage-file", default=None, help="file whose content names the current stage")
    parser.add_argument("--stop-file", default=None, help="exit when this file exists")
    parser.add_argument("--once", action="store_true", help="print one sample and exit")
    args = parser.parse_args()
    sampler = Sampler()
    if args.once:
        sampler.refresh(time.time(), force=True)
        row, _ = sampler.sample()
        json.dump(row, sys.stdout, sort_keys=True)
        sys.stdout.write("\n")
        return
    if not args.out:
        parser.error("--out is required unless --once is given")
    os.makedirs(args.out, exist_ok=True)
    samples = open(os.path.join(args.out, "samples.jsonl"), "a")
    pods_log = open(os.path.join(args.out, "pods.jsonl"), "a")
    next_tick = time.time()
    while True:
        if args.stop_file and os.path.exists(args.stop_file):
            break
        stage = None
        if args.stage_file:
            stage = (read(args.stage_file) or "").strip() or None
        row, refreshed = sampler.sample(stage)
        samples.write(json.dumps(row, sort_keys=True) + "\n")
        samples.flush()
        if refreshed:
            pods_log.write(json.dumps({"ts": row["ts"], "stage": stage, "pods": sampler.pods,
                                       "kubectlTop": kubectl_top()}, sort_keys=True) + "\n")
            pods_log.flush()
        next_tick += args.interval
        time.sleep(max(0.0, next_tick - time.time()))


if __name__ == "__main__":
    main()
