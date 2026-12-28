#!/usr/bin/env python3
"""Offline tests for the k8s-footprint-wave1 sampler, reducer, controller and stub.

Synthetic inputs only: every number is invented to exercise the code paths.
"""
import hashlib
import importlib.util
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FP = os.path.join(ROOT, "footprint-k8s-wave1")
NODE = os.path.join(FP, "node")
DRIVER = os.path.join(FP, "driver")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


sampler = load("footprint_sampler", os.path.join(NODE, "footprint-sampler.py"))
reduce_mod = load("footprint_reduce", os.path.join(NODE, "footprint-reduce.py"))
controller_mod = load("footprint_controller", os.path.join(NODE, "footprint-controller.py"))

T0 = 1798400000.0
WINDOW = 600
STAGES = ["bare-os", "stock-k3s", "argo-cd", "litellm-idle", "litellm-loaded"]
# Synthetic node used memory (MiB) and busy CPU share per stage.
NODE_USED = {"bare-os": 600.0, "stock-k3s": 1500.0, "argo-cd": 2300.0, "litellm-idle": 2900.0, "litellm-loaded": 3100.0}
BUSY = {"bare-os": 0.01, "stock-k3s": 0.03, "argo-cd": 0.05, "litellm-idle": 0.05, "litellm-loaded": 0.25}
LITELLM_RSS_KIB = {"litellm-idle": 400 * 1024, "litellm-loaded": 520 * 1024}
LITELLM_CPU_CORES = {"litellm-idle": 0.01, "litellm-loaded": 0.45}


def pod(component, rss_kib, cpu_usec, name=None):
    return {
        "uid": f"uid-{component}", "namespace": "x", "name": name or f"{component}-abc", "component": component,
        "memoryCurrentBytes": (rss_kib + 20 * 1024) * 1024, "memoryPeakBytes": None,
        "memoryAnonBytes": rss_kib * 1024, "memoryFileBytes": 0, "memoryInactiveFileBytes": 10 * 1024 * 1024,
        "workingSetBytes": (rss_kib + 10 * 1024) * 1024, "cpuUsageUsec": int(cpu_usec), "oomKill": 0,
        "processRssKiB": rss_kib, "processPssKiB": rss_kib - 1024, "processes": 1,
        "containers": [{
            "containerId": "c" * 64, "name": component, "processRssKiB": rss_kib, "processPssKiB": rss_kib - 1024,
            "memoryCurrentBytes": (rss_kib + 20 * 1024) * 1024, "memoryAnonBytes": rss_kib * 1024,
            "memoryInactiveFileBytes": 10 * 1024 * 1024, "workingSetBytes": (rss_kib + 10 * 1024) * 1024,
            "cpuUsageUsec": int(cpu_usec),
        }],
    }


def synth_raw(directory, drop_stage=None, driver_busy=0.2, restarts=0):
    os.makedirs(directory, exist_ok=True)
    markers = {"stages": {}, "pinsMatch": True, "cgroupV2": True, "pins": {}, "covariates": {"kernel": "synthetic"}}
    samples = []
    pods_rows = []
    t = T0
    cpu_total = 0
    cpu_busy = 0
    usage = 0.0
    lite_usage = 0.0
    for stage in STAGES:
        t += 120  # install / readiness gap
        t += 300  # settle
        start = t
        for i in range(WINDOW + 1):
            ts = start + i
            total = int(cpu_total)
            busy = int(cpu_busy)
            idle = total - busy
            row = {
                "ts": ts, "stage": stage,
                "node": {"memTotalKiB": 8 * 1024 * 1024, "memAvailableKiB": int((8 * 1024 - NODE_USED[stage]) * 1024),
                         "usedMiB": NODE_USED[stage], "cpuCount": 2,
                         "jiffies": {"user": busy, "nice": 0, "system": 0, "idle": idle, "iowait": 0, "irq": 0,
                                     "softirq": 0, "steal": 0}},
                "k3sService": None, "pods": [],
            }
            if stage != "bare-os":
                row["k3sService"] = {"cpuUsageUsec": int(usage), "processRssKiB": 300 * 1024, "processPssKiB": 290 * 1024,
                                     "memoryCurrentBytes": 320 * 1024 * 1024, "workingSetBytes": 310 * 1024 * 1024}
                row["pods"].append(pod("coredns", 20 * 1024, usage / 4))
                row["pods"].append(pod("traefik", 60 * 1024, usage / 4))
            if stage in ("argo-cd", "litellm-idle", "litellm-loaded"):
                for comp in reduce_mod.ARGOCD_COMPONENTS:
                    row["pods"].append(pod(comp, 50 * 1024, usage / 8))
            if stage in LITELLM_RSS_KIB:
                row["pods"].append(pod("litellm", LITELLM_RSS_KIB[stage], lite_usage))
            samples.append(row)
            if i % 5 == 0:
                pods_rows.append({"ts": ts, "stage": stage, "pods": [
                    {"namespace": p["namespace"], "name": p["name"], "component": p["component"],
                     "containers": [{"name": p["component"], "ready": True, "restartCount": restarts,
                                     "image": f"example/{p['component']}:v1", "imageId": "sha256:" + "0" * 64}]}
                    for p in row["pods"]]})
            cpu_total += 200  # 2 CPUs x 100 Hz
            cpu_busy += 200 * BUSY[stage]
            usage += 1e6 * BUSY[stage] * 2
            lite_usage += 1e6 * LITELLM_CPU_CORES.get(stage, 0.0)
        end = start + WINDOW
        if stage != drop_stage:
            markers["stages"][stage] = {"windowStartEpochS": start, "windowEndEpochS": end}
        t = end
    with open(os.path.join(directory, "samples.jsonl"), "w") as handle:
        for row in samples:
            handle.write(json.dumps(row) + "\n")
    with open(os.path.join(directory, "pods.jsonl"), "w") as handle:
        for row in pods_rows:
            handle.write(json.dumps(row) + "\n")
    with open(os.path.join(directory, "stages.json"), "w") as handle:
        json.dump(markers, handle)
    with open(os.path.join(directory, "status.json"), "w") as handle:
        json.dump({"state": "done", "stage": "litellm-loaded", "error": None}, handle)
    with open(os.path.join(directory, "kernel.log"), "w") as handle:
        handle.write("[1.0] synthetic kernel log\n")
    loaded = markers["stages"].get("litellm-loaded")
    with open(os.path.join(directory, "driver-cpu.csv"), "w") as handle:
        handle.write("ts,user,nice,system,idle,iowait,irq,softirq,steal\n")
        total = 0
        busy = 0
        base = loaded["windowStartEpochS"] if loaded else T0
        for i in range(WINDOW + 1):
            handle.write(f"{base + i},{busy},0,0,{total - busy},0,0,0,0\n")
            total += 100
            busy += int(100 * driver_busy)
    with open(os.path.join(directory, "k6-summary.json"), "w") as handle:
        json.dump({"metrics": {"http_reqs": {"count": 6600, "rate": 10.0}, "http_req_failed": {"value": 0.0},
                               "http_req_duration": {"med": 60.0, "p(95)": 80.0}, "checks": {"value": 1.0}}}, handle)
    return markers


class ReducerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="footprint-reduce-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def reduce(self, raw):
        out = os.path.join(self.tmp, "out")
        result = subprocess.run([sys.executable, os.path.join(NODE, "footprint-reduce.py"), "--raw", raw, "--out", out],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return out, json.loads(result.stdout)

    def test_component_deltas_and_litellm_values(self):
        raw = os.path.join(self.tmp, "raw")
        synth_raw(raw)
        out, status = self.reduce(raw)
        self.assertTrue(status["ok"])
        apply = json.load(open(os.path.join(out, "apply.json")))
        self.assertTrue(apply["ok"])
        self.assertEqual(apply["components"]["k3s"]["memoryMiB"], 900.0)
        self.assertEqual(apply["components"]["argo-cd"]["memoryMiB"], 800.0)
        # busy share delta x 2 CPUs x 1000
        self.assertAlmostEqual(apply["components"]["k3s"]["cpuMillicores"], 40.0, delta=0.5)
        self.assertAlmostEqual(apply["components"]["argo-cd"]["cpuMillicores"], 40.0, delta=0.5)
        self.assertTrue(apply["components"]["k3s"]["excludesNodeReservation"])
        self.assertEqual(apply["litellm"]["idle"], {"memoryRssMiB": 400.0, "cpuMillicores": apply["litellm"]["idle"]["cpuMillicores"]})
        self.assertEqual(apply["litellm"]["loaded"]["memoryRssMiB"], 520.0)
        self.assertGreaterEqual(apply["litellm"]["loaded"]["memoryRssMiB"], apply["litellm"]["idle"]["memoryRssMiB"])
        self.assertAlmostEqual(apply["litellm"]["idle"]["cpuMillicores"], 10.0, delta=0.5)
        self.assertAlmostEqual(apply["litellm"]["loaded"]["cpuMillicores"], 450.0, delta=2.0)
        self.assertTrue(apply["validity"]["valid"], apply["validity"])
        for stage in STAGES:
            doc = json.load(open(os.path.join(out, f"stage-{stage}.json")))
            self.assertTrue(doc["ok"])
            self.assertTrue(doc["validity"]["valid"])
            self.assertEqual(doc["samples"], WINDOW + 1)
        stock = json.load(open(os.path.join(out, "stage-stock-k3s.json")))
        self.assertEqual(stock["components"]["coredns"]["processRssMiB"], 20.0)
        self.assertEqual(stock["components"]["k3s-server"]["processRssMiB"], 300.0)
        argo = json.load(open(os.path.join(out, "stage-argo-cd.json")))
        for comp in reduce_mod.ARGOCD_COMPONENTS:
            self.assertEqual(argo["components"][comp]["pods"], 1, comp)
        for name, digest in apply["rawFiles"]["sha256"].items():
            with open(os.path.join(raw, name), "rb") as handle:
                self.assertEqual(hashlib.sha256(handle.read()).hexdigest(), digest)

    def test_missing_stage_is_invalid(self):
        raw = os.path.join(self.tmp, "raw")
        synth_raw(raw, drop_stage="argo-cd")
        out, status = self.reduce(raw)
        apply = json.load(open(os.path.join(out, "apply.json")))
        self.assertFalse(apply["validity"]["valid"])
        self.assertFalse(apply["validity"]["allStagesCollected"])
        self.assertIn("stage argo-cd missing", apply["validity"]["problems"])
        self.assertIsNone(apply["components"])

    def test_driver_cpu_gate_and_restarts(self):
        raw = os.path.join(self.tmp, "raw")
        synth_raw(raw, driver_busy=0.75, restarts=1)
        out, _ = self.reduce(raw)
        apply = json.load(open(os.path.join(out, "apply.json")))
        self.assertFalse(apply["validity"]["driverCpuBelow70Pct"])
        # restartCount 1 from the first poll on is a pre-window restart: it no longer fails noPodRestarts.
        self.assertTrue(apply["validity"]["noPodRestarts"])
        self.assertFalse(apply["validity"]["valid"])
        self.assertAlmostEqual(apply["loadedStage"]["driverCpuPct"], 75.0, delta=0.1)


class SamplerTests(unittest.TestCase):
    def test_pod_directory_names(self):
        uid = "12345678-1234-1234-1234-123456789abc"
        self.assertEqual(sampler.pod_uid_from_dirname("kubepods-burstable-pod12345678_1234_1234_1234_123456789abc.slice"), uid)
        self.assertEqual(sampler.pod_uid_from_dirname("kubepods-pod12345678_1234_1234_1234_123456789abc.slice"), uid)
        self.assertIsNone(sampler.pod_uid_from_dirname("kubepods.slice"))
        self.assertEqual(sampler.cgroupfs_pod_uid("pod" + uid, "/sys/fs/cgroup/kubepods/burstable"), uid)
        self.assertIsNone(sampler.cgroupfs_pod_uid("pod" + uid, "/sys/fs/cgroup/system.slice"))
        self.assertEqual(sampler.container_id_from_dirname("cri-containerd-" + "a" * 64 + ".scope"), "a" * 64)

    def test_component_mapping(self):
        cases = {
            ("kube-system", "coredns-ccb96694c-abcde"): "coredns",
            ("kube-system", "traefik-5cbd6f8b7c-abcde"): "traefik",
            ("kube-system", "svclb-traefik-abcde"): "klipper-lb",
            ("kube-system", "helm-install-traefik-abcde"): "klipper-helm",
            ("argocd", "argocd-application-controller-0"): "argocd-application-controller",
            ("argocd", "argocd-applicationset-controller-abc"): "argocd-applicationset-controller",
            ("argocd", "argocd-server-abc"): "argocd-server",
            ("cwm-footprint", "litellm-abc"): "litellm",
            ("default", "other"): "other",
        }
        for (ns, name), expected in cases.items():
            self.assertEqual(sampler.component_for(ns, name), expected, name)

    def test_once_outputs_node_memory(self):
        result = subprocess.run([sys.executable, os.path.join(NODE, "footprint-sampler.py"), "--once"],
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        row = json.loads(result.stdout)
        node = row["node"]
        self.assertGreater(node["memTotalKiB"], 0)
        self.assertAlmostEqual(node["usedMiB"], (node["memTotalKiB"] - node["memAvailableKiB"]) / 1024.0, places=2)
        self.assertIn("steal", node["jiffies"])


class StubTests(unittest.TestCase):
    def test_stub_returns_fixed_reply_after_delay(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        proc = subprocess.Popen([sys.executable, os.path.join(DRIVER, "stub-upstream.py"), "--host", "127.0.0.1",
                                 "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            url = f"http://127.0.0.1:{port}/v1/chat/completions"
            body = None
            for _ in range(50):
                try:
                    req = urllib.request.Request(url, data=b"{}", headers={"Content-Type": "application/json"})
                    started = time.time()
                    body = urllib.request.urlopen(req, timeout=5).read()
                    elapsed = time.time() - started
                    break
                except OSError:
                    time.sleep(0.1)
            self.assertIsNotNone(body)
            doc = json.loads(body)
            self.assertEqual(doc["usage"]["completion_tokens"], 512)
            self.assertEqual(len(doc["choices"][0]["message"]["content"].split()), 512)
            self.assertGreaterEqual(elapsed, 0.045)
            req = urllib.request.Request(url, data=b"{}", headers={"Content-Type": "application/json"})
            self.assertEqual(urllib.request.urlopen(req, timeout=5).read(), body)
        finally:
            proc.terminate()
            proc.wait(timeout=10)


class ControllerFastTests(unittest.TestCase):
    def test_fast_controller_runs_five_stages_in_order(self):
        tmp = tempfile.mkdtemp(prefix="footprint-controller-")
        try:
            proc = subprocess.Popen([sys.executable, os.path.join(NODE, "footprint-controller.py"), "--out", tmp,
                                     "--driver-ip", "10.0.0.2", "--settle", "1", "--window", "2", "--warmup", "1",
                                     "--fast"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            deadline = time.time() + 60
            status = {}
            while time.time() < deadline:
                try:
                    status = json.load(open(os.path.join(tmp, "status.json")))
                except (OSError, ValueError):
                    status = {}
                if status.get("state") == "waiting-load":
                    open(os.path.join(tmp, "load-started"), "w").close()
                if status.get("state") in ("done", "failed"):
                    break
                time.sleep(0.5)
            proc.wait(timeout=30)
            self.assertEqual(status.get("state"), "done", status)
            markers = json.load(open(os.path.join(tmp, "stages.json")))
            self.assertEqual(sorted(markers["stages"]), sorted(STAGES))
            starts = [markers["stages"][s]["windowStartEpochS"] for s in STAGES]
            self.assertEqual(starts, sorted(starts))
            rendered = open(os.path.join(tmp, "litellm.rendered.yaml")).read()
            self.assertIn("http://10.0.0.2:18080/v1", rendered)
            self.assertNotIn("DRIVER_IP", rendered)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class FakeClock:
    """Deterministic stand-in for the time module inside the controller."""

    def __init__(self):
        self.now = 0.0
        self.sleeps = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds

    def __getattr__(self, name):
        return getattr(time, name)


def not_found(kind, name):
    return subprocess.CompletedProcess([], 1, "", f'Error from server (NotFound): {kind} "{name}" not found')


def ok_json(doc):
    return subprocess.CompletedProcess([], 0, json.dumps(doc), "")


def workload(kind, name, ready=True, generation=1):
    item = {"kind": kind, "metadata": {"name": name, "generation": generation}, "spec": {"replicas": 1},
            "status": {"observedGeneration": generation}}
    if kind == "DaemonSet":
        item["status"].update({"desiredNumberScheduled": 1, "numberReady": 1 if ready else 0,
                              "updatedNumberScheduled": 1})
    elif kind == "StatefulSet":
        item["status"].update({"readyReplicas": 1 if ready else 0, "updatedReplicas": 1})
    else:
        item["status"]["availableReplicas"] = 1 if ready else 0
    return item


class ReadinessWaitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="footprint-wait-")
        args = controller_mod.argparse.Namespace(out=self.tmp, driver_ip="10.0.0.2", settle=1, window=1,
                                                 warmup=1, load_wait=1, fast=False)
        self.controller = controller_mod.Controller(args)
        self.clock = FakeClock()
        self.real_time = controller_mod.time
        controller_mod.time = self.clock
        self.calls = []

    def tearDown(self):
        controller_mod.time = self.real_time
        self.controller.log_handle.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def fake_kubectl(self, responses):
        """Answer kubectl calls from a list of responses, repeating the last one."""
        queue = list(responses)

        kinds = {"deployments": "Deployment", "statefulsets": "StatefulSet", "daemonsets": "DaemonSet"}

        def kubectl(*args, **kwargs):
            self.calls.append(args)
            response = queue.pop(0) if len(queue) > 1 else queue[0]
            # The controller lists each workload kind separately; serve only that kind.
            if response.returncode == 0 and args[0] == "get" and args[1] in kinds:
                doc = json.loads(response.stdout)
                if doc.get("kind") == "List":
                    items = [item for item in doc.get("items", []) if item.get("kind") == kinds[args[1]]]
                    return ok_json({"kind": "List", "items": items})
            return response
        self.controller.kubectl = kubectl

    def test_wait_for_resource_retries_transient_not_found_then_succeeds(self):
        node = {"kind": "Node", "metadata": {"name": "cwm-k3s-node"}}
        refused = subprocess.CompletedProcess([], 1, "", "The connection to the server 127.0.0.1:6443 was refused")
        self.fake_kubectl([not_found("nodes", "cwm-k3s-node"), refused, ok_json(node)])
        self.controller.wait_for_resource("node/cwm-k3s-node", ["node", "cwm-k3s-node"], timeout=600)
        self.assertEqual(len(self.calls), 3)
        self.assertEqual(self.calls[0], ("get", "node", "cwm-k3s-node", "-o", "json"))
        self.assertEqual(self.clock.sleeps, [2, 2])

    def test_wait_for_resource_treats_empty_list_as_missing(self):
        self.fake_kubectl([ok_json({"kind": "List", "items": []}),
                           ok_json({"kind": "List", "items": [{"kind": "Deployment"}]})])
        self.controller.wait_for_resource("deploy/traefik", ["-n", "kube-system", "deploy", "traefik"])
        self.assertEqual(len(self.calls), 2)

    def test_wait_for_resource_times_out_while_not_found(self):
        self.fake_kubectl([not_found("nodes", "cwm-k3s-node")])
        with self.assertRaises(RuntimeError) as caught:
            self.controller.wait_for_resource("node/cwm-k3s-node", ["node", "cwm-k3s-node"], timeout=10)
        self.assertIn("node/cwm-k3s-node exists not ready after 10s", str(caught.exception))
        self.assertIn("not found", str(caught.exception))
        self.assertLessEqual(self.clock.now, 10 + 2)
        self.assertGreaterEqual(len(self.calls), 5)

    def test_install_k3s_waits_for_node_existence_before_kubectl_wait(self):
        order = []
        node = {"kind": "Node", "metadata": {"name": "cwm-k3s-node"}}
        gets = [not_found("nodes", "cwm-k3s-node"), ok_json(node)]

        def kubectl(*args, **kwargs):
            order.append(args[:2])
            if args[0] == "get" and args[1] == "node":
                return gets.pop(0)
            if args[0] == "wait":
                self.assertFalse(gets, "kubectl wait ran before the node existed")
            return subprocess.CompletedProcess([], 0, "", "")
        self.controller.kubectl = kubectl
        self.controller.run = lambda cmd, **kwargs: subprocess.CompletedProcess(cmd, 0, "k3s version v1.37.3+k3s1", "")
        self.controller.wait_for_kubeconfig = lambda *a, **k: order.append(("kubeconfig",))
        self.controller.wait_workloads_ready = lambda *a, **k: order.append(("workloads",) + a)
        self.controller.wait_pods_ready = lambda *a, **k: order.append(("pods",) + a)
        self.controller.install_k3s()
        self.assertEqual(order, [("kubeconfig",), ("get", "node"), ("get", "node"), ("wait", "--for=condition=Ready"),
                                 ("workloads", "kube-system"), ("pods", "kube-system")])

    def test_workloads_wait_for_async_traefik_and_svclb_then_availability(self):
        base = [workload("Deployment", "coredns"), workload("Deployment", "local-path-provisioner"),
                workload("Deployment", "metrics-server")]
        # Cluster snapshots over time: namespace missing, Traefik not yet created by its
        # HelmChart, Traefik created but not available, svclb DaemonSet not yet created, ready.
        snapshots = [
            not_found("namespaces", "kube-system"),
            ok_json({"kind": "List", "items": base}),
            ok_json({"kind": "List", "items": base + [workload("Deployment", "traefik", ready=False)]}),
            ok_json({"kind": "List", "items": base + [workload("Deployment", "traefik")]}),
            ok_json({"kind": "List", "items": base + [workload("Deployment", "traefik"),
                                                     workload("DaemonSet", "svclb-traefik-1a2b3c4d")]}),
        ]
        kinds = {"deployments": "Deployment", "statefulsets": "StatefulSet", "daemonsets": "DaemonSet"}
        polls = []

        def kubectl(*args, **kwargs):
            self.calls.append(args)
            if args[1] == "deployments":
                polls.append(len(polls))
            snapshot = snapshots[min(len(polls) - 1, len(snapshots) - 1)]
            if snapshot.returncode != 0:
                return snapshot
            items = [item for item in json.loads(snapshot.stdout)["items"] if item["kind"] == kinds[args[1]]]
            return ok_json({"kind": "List", "items": items})
        self.controller.kubectl = kubectl
        self.controller.wait_workloads_ready(
            "kube-system",
            required=(("deployment", "coredns"), ("deployment", "local-path-provisioner"),
                      ("deployment", "metrics-server"), ("deployment", "traefik")),
            required_prefixes=("svclb-traefik-",))
        self.assertEqual(len(polls), len(snapshots))
        # The namespace-missing poll stops after its first failed get: 1 + 3 x 4 calls.
        self.assertEqual(len(self.calls), 1 + 3 * (len(snapshots) - 1))

    def test_workloads_time_out_when_required_workload_never_appears(self):
        base = [workload("Deployment", "coredns"), workload("Deployment", "argocd-server")]
        self.fake_kubectl([ok_json({"kind": "List", "items": base})])
        with self.assertRaises(RuntimeError) as caught:
            self.controller.wait_workloads_ready("argocd", required=(("statefulset", "argocd-application-controller"),),
                                                 timeout=30)
        self.assertIn("argocd-application-controller", str(caught.exception))

    def test_workload_ready_requires_observed_generation_and_ready_replicas(self):
        ready = controller_mod.Controller.workload_ready
        self.assertTrue(ready(workload("Deployment", "a")))
        self.assertFalse(ready(workload("Deployment", "a", ready=False)))
        stale = workload("Deployment", "a", generation=2)
        stale["status"]["observedGeneration"] = 1
        self.assertFalse(ready(stale))
        self.assertTrue(ready(workload("StatefulSet", "s")))
        self.assertFalse(ready(workload("StatefulSet", "s", ready=False)))
        self.assertTrue(ready(workload("DaemonSet", "d")))
        self.assertFalse(ready(workload("DaemonSet", "d", ready=False)))

    def test_fast_mode_skips_new_waits(self):
        self.controller.args.fast = True

        def kubectl(*args, **kwargs):
            raise AssertionError("fast mode must not call kubectl")
        self.controller.kubectl = kubectl
        self.controller.wait_for_resource("node/cwm-k3s-node", ["node", "cwm-k3s-node"])
        self.controller.wait_for_kubeconfig()
        self.controller.wait_workloads_ready("kube-system", required=(("deployment", "traefik"),))



def rewrite_pods(raw, mutate):
    path = os.path.join(raw, "pods.jsonl")
    with open(path) as handle:
        rows = [json.loads(line) for line in handle if line.strip()]
    for row in rows:
        mutate(row)
    with open(path, "w") as handle:
        for row in rows:
            handle.write(json.dumps(row) + "\n")


def dex(uid, restarts):
    return {"namespace": "argocd", "name": "argocd-dex-server-abc", "uid": uid, "phase": "Running",
            "component": "argocd-dex-server",
            "containers": [{"name": "dex", "ready": True, "restartCount": restarts,
                            "image": "example/dex:v1", "imageId": "sha256:" + "0" * 64}]}


ARGO_AND_LATER = ("argo-cd", "litellm-idle", "litellm-loaded")


class WindowRestartTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="footprint-restarts-")
        self.raw = os.path.join(self.tmp, "raw")
        self.markers = synth_raw(self.raw)
        self.argo = self.markers["stages"]["argo-cd"]

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def reduce_apply(self):
        out = os.path.join(self.tmp, "out")
        result = subprocess.run([sys.executable, os.path.join(NODE, "footprint-reduce.py"), "--raw", self.raw, "--out", out],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        with open(os.path.join(out, "apply.json")) as handle:
            apply = json.load(handle)
        with open(os.path.join(out, "stage-argo-cd.json")) as handle:
            stage = json.load(handle)
        return apply, stage

    def test_restarts_before_window_pass_no_pod_restarts(self):
        start = self.argo["windowStartEpochS"]

        def mutate(row):
            if row["stage"] not in ARGO_AND_LATER:
                return
            # Two install restarts before the argo-cd window opens, none afterwards.
            row["pods"].append(dex("uid-dex-1", 0 if row["ts"] < start - 200 else 2))
        rewrite_pods(self.raw, mutate)
        apply, stage = self.reduce_apply()
        self.assertTrue(stage["validityChecks"]["noPodRestarts"], stage["podHealth"])
        self.assertEqual(stage["podHealth"]["restartsInWindow"], 0)
        self.assertEqual(stage["podHealth"]["maxRestartCount"], 2)
        self.assertEqual(stage["podHealth"]["preWindowMaxRestartCount"], 2)
        self.assertTrue(apply["validity"]["noPodRestarts"], apply["validity"])

    def test_restart_inside_window_fails_no_pod_restarts(self):
        start = self.argo["windowStartEpochS"]

        def mutate(row):
            if row["stage"] not in ARGO_AND_LATER:
                return
            restarts = 0 if row["ts"] < start - 200 else 2
            if row["ts"] >= start + 100:
                restarts = 3
            row["pods"].append(dex("uid-dex-1", restarts))
        rewrite_pods(self.raw, mutate)
        apply, stage = self.reduce_apply()
        self.assertFalse(stage["validityChecks"]["noPodRestarts"])
        self.assertEqual(stage["podHealth"]["podsRestartedInWindow"], ["argocd/argocd-dex-server-abc"])
        self.assertFalse(apply["validity"]["noPodRestarts"])
        self.assertIn("noPodRestarts", apply["validity"]["problems"])

    def test_recreated_pod_uid_with_restarts_mid_window_fails(self):
        start = self.argo["windowStartEpochS"]

        def mutate(row):
            if row["stage"] not in ARGO_AND_LATER:
                return
            row["pods"].append(dex("uid-dex-1", 0) if row["ts"] < start + 100 else dex("uid-dex-2", 1))
        rewrite_pods(self.raw, mutate)
        apply, stage = self.reduce_apply()
        self.assertFalse(stage["validityChecks"]["noPodRestarts"])
        self.assertFalse(apply["validity"]["noPodRestarts"])

    def test_new_clean_pod_mid_window_passes(self):
        start = self.argo["windowStartEpochS"]

        def mutate(row):
            if row["stage"] in ARGO_AND_LATER and row["ts"] >= start + 100:
                row["pods"].append(dex("uid-dex-new", 0))
        rewrite_pods(self.raw, mutate)
        apply, stage = self.reduce_apply()
        self.assertTrue(stage["validityChecks"]["noPodRestarts"], stage["podHealth"])


class RehearsalFixTests(unittest.TestCase):
    def test_argocd_uses_server_side_apply(self):
        tmp = tempfile.mkdtemp(prefix="footprint-argocd-")
        try:
            args = controller_mod.argparse.Namespace(out=tmp, driver_ip="10.0.0.2", settle=1, window=1,
                                                     warmup=1, load_wait=1, fast=False)
            controller = controller_mod.Controller(args)
            calls = []

            def kubectl(*a, **k):
                calls.append(a)
                return subprocess.CompletedProcess(a, 0, "", "")
            controller.kubectl = kubectl
            controller.wait_workloads_ready = lambda *a, **k: None
            controller.wait_pods_ready = lambda *a, **k: None
            controller.install_argocd()
            controller.log_handle.close()
            applies = [c for c in calls if c and c[0] == "apply"]
            self.assertEqual(len(applies), 1)
            self.assertIn("--server-side", applies[0])
            self.assertIn("--force-conflicts", applies[0])
            self.assertIn("argocd", applies[0])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_litellm_template_permits_unset_master_key(self):
        with open(os.path.join(FP, "manifests", "litellm.yaml.tftpl")) as handle:
            text = handle.read()
        self.assertRegex(text, r'- name: LITELLM_DANGEROUSLY_PERMIT_WEAK_OR_UNSET_MASTER_KEY\n\s+value: "true"')
        self.assertIn("- name: LITELLM_TELEMETRY", text)

    def test_driver_status_matches_driver_startup_files(self):
        with open(os.path.join(ROOT, "scripts", "lib", "adapter", "footprint_remote.py")) as handle:
            remote = handle.read()
        self.assertIn('"driver-status"', remote)
        for needle in ("/opt/cwm-bench/results/raw", "/opt/cwm-bench/TARGET.env", "CWM_MEASUREMENT_SHA"):
            self.assertIn(needle, remote)


class PinTests(unittest.TestCase):
    def test_pinned_manifests(self):
        manifest = os.path.join(FP, "manifests", "argocd-v3.6.7-install.yaml")
        with open(manifest, "rb") as handle:
            self.assertEqual(hashlib.sha256(handle.read()).hexdigest(),
                             "d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04")
        litellm = open(os.path.join(FP, "manifests", "litellm.yaml.tftpl")).read()
        self.assertIn("docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110", litellm)


if __name__ == "__main__":
    unittest.main()
