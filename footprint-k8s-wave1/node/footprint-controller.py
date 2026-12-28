#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave1 node stage controller. Standard library only.

Runs detached on the node as root (started by the adapter with sudo) and
drives the five stages on one fresh apply:

  1 bare-os        fresh OS before K3s is installed
  2 stock-k3s      pinned K3s, default install, no workload
  3 argo-cd        pinned Argo CD default install.yaml in namespace argocd
  4 litellm-idle   pinned LiteLLM by digest, routed to the driver stub, idle
  5 litellm-loaded fixed k6 load from the driver against LiteLLM

Each stage waits until ready, settles (--settle, default 300 s) and then
records a measurement window (--window, default 600 s) sampled at 1 Hz by
footprint-sampler.py. Before stage 5 the controller writes
status "waiting-load"; the adapter starts the stub check, the driver CPU
sampler and k6 on the driver, then creates the load-started marker. The
controller waits --warmup (default 60 s) after that marker and records the
loaded window.

Files in --out: status.json, stages.json, samples.jsonl, pods.jsonl,
kernel.log, controller.log, stage markers. --fast is for local smoke tests
only: it skips installs and readiness waits and uses the given short timings.
"""
import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SAMPLER = os.path.join(HERE, "footprint-sampler.py")
ARGOCD_MANIFEST = os.path.join(ROOT, "manifests", "argocd-v3.6.7-install.yaml")
LITELLM_TEMPLATE = os.path.join(ROOT, "manifests", "litellm.yaml.tftpl")
KUBECTL = "/usr/local/bin/kubectl"
KUBECONFIG = "/etc/rancher/k3s/k3s.yaml"

PINS = {
    "k3sVersion": "v1.37.3+k3s1",
    "argocdVersion": "v3.6.7",
    "argocdManifestSha256": "d66136c93d0bb5af563e5dc784dfdf1276e13a2e2dbcd559454c84ebebcfbb04",
    "litellmVersion": "v1.115.1",
    "litellmImage": "docker.io/litellm/litellm:v1.115.1@sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110",
    "litellmIndexDigest": "sha256:77a5829661ef3bcf03ba661ce9e59668ceaab6e1d1dc6dc52b14811209c43110",
    "litellmAmd64Digest": "sha256:be859705e1b49f799f86802aa8a0408cbe1c559b9d6c91dc2ddcf48a93ba0cc9",
}
STAGES = ["bare-os", "stock-k3s", "argo-cd", "litellm-idle", "litellm-loaded"]


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class Controller:
    def __init__(self, args):
        self.args = args
        self.out = args.out
        os.makedirs(self.out, exist_ok=True)
        self.stage_file = os.path.join(self.out, "stage")
        self.stop_file = os.path.join(self.out, "sampler.stop")
        self.markers = {"stages": {}, "pins": dict(PINS), "pinsMatch": None, "cgroupV2": None, "covariates": {}}
        self.pin_checks = {}
        self.sampler = None
        self.log_handle = open(os.path.join(self.out, "controller.log"), "a")

    def log(self, message):
        line = f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {message}"
        self.log_handle.write(line + "\n")
        self.log_handle.flush()

    def status(self, state, stage=None, error=None):
        doc = {"state": state, "stage": stage, "error": error, "updatedEpochS": round(time.time(), 3)}
        tmp = os.path.join(self.out, "status.json.tmp")
        with open(tmp, "w") as handle:
            json.dump(doc, handle, sort_keys=True)
        os.replace(tmp, os.path.join(self.out, "status.json"))

    def write_markers(self):
        with open(os.path.join(self.out, "stages.json"), "w") as handle:
            json.dump(self.markers, handle, indent=2, sort_keys=True)

    def set_stage(self, stage):
        with open(self.stage_file, "w") as handle:
            handle.write(stage + "\n")

    def run(self, cmd, timeout=900, check=True, env=None):
        self.log(f"run: {' '.join(cmd)}")
        if self.args.fast:
            return subprocess.CompletedProcess(cmd, 0, "", "")
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
        if result.stdout:
            self.log(result.stdout.strip()[-4000:])
        if result.stderr:
            self.log(result.stderr.strip()[-4000:])
        if check and result.returncode != 0:
            raise RuntimeError(f"command failed ({result.returncode}): {' '.join(cmd)}")
        return result

    def kubectl(self, *args, **kwargs):
        env = dict(os.environ, KUBECONFIG=KUBECONFIG)
        return self.run([KUBECTL, *args], env=env, **kwargs)

    def wait_until(self, description, probe, timeout, interval=2):
        """Poll probe() until it returns (True, detail), bounded by timeout seconds.

        probe returns (ok, detail); detail is kept for the timeout error.
        """
        if self.args.fast:
            return
        deadline = time.monotonic() + timeout
        while True:
            ok, detail = probe()
            if ok:
                self.log(f"{description}: ready")
                return
            if time.monotonic() >= deadline:
                raise RuntimeError(f"{description} not ready after {timeout}s: {detail}")
            time.sleep(interval)

    def kubectl_json(self, *args):
        """Return (document, None) or (None, error text). Never raises on a failed get."""
        result = self.kubectl(*args, "-o", "json", check=False, timeout=60)
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or f"exit {result.returncode}").strip()
            return None, detail[-500:]
        try:
            return json.loads(result.stdout or ""), None
        except ValueError as err:
            return None, f"invalid json: {err}"

    def wait_for_resource(self, description, get_args, timeout=600, interval=2):
        """Poll until a named object exists.

        kubectl wait and kubectl rollout status fail immediately with NotFound
        when the object does not exist yet, so objects created asynchronously
        (the node after install.sh, Traefik from its HelmChart) are polled first.
        """
        def probe():
            doc, err = self.kubectl_json("get", *get_args)
            if doc is None:
                return False, err
            if isinstance(doc, dict) and doc.get("kind") == "List" and not doc.get("items"):
                return False, "no matching resources found"
            return True, None
        self.wait_until(f"{description} exists", probe, timeout, interval)

    def wait_for_kubeconfig(self, timeout=600, interval=2):
        def probe():
            try:
                if os.path.getsize(KUBECONFIG) > 0:
                    return True, None
            except OSError:
                pass
            return False, f"{KUBECONFIG} is not present"
        self.wait_until("kubeconfig", probe, timeout, interval)

    @staticmethod
    def workload_ready(item):
        kind = item.get("kind")
        spec = item.get("spec") or {}
        status = item.get("status") or {}
        meta = item.get("metadata") or {}
        if status.get("observedGeneration", 0) < meta.get("generation", 0):
            return False
        if kind == "DaemonSet":
            desired = status.get("desiredNumberScheduled", 0)
            return (desired > 0 and status.get("numberReady", 0) >= desired
                    and status.get("updatedNumberScheduled", 0) >= desired)
        replicas = spec.get("replicas", 1)
        if replicas is None:
            replicas = 1
        if replicas <= 0:
            return True
        if kind == "StatefulSet":
            return (status.get("readyReplicas", 0) >= replicas
                    and status.get("updatedReplicas", 0) >= replicas)
        return status.get("availableReplicas", 0) >= replicas

    def wait_workloads_ready(self, namespace, required=(), required_prefixes=(), timeout=900, interval=5):
        """Poll until every required workload exists and every Deployment,
        StatefulSet and DaemonSet in the namespace is rolled out and available.

        Unlike waiting for the pods that happen to exist, this cannot pass
        before a workload created asynchronously (Traefik, its svclb DaemonSet)
        has been created.
        """
        def probe():
            items = []
            for resource, kind in (("deployments", "Deployment"), ("statefulsets", "StatefulSet"),
                                   ("daemonsets", "DaemonSet")):
                doc, err = self.kubectl_json("get", resource, "-n", namespace)
                if doc is None:
                    return False, err
                for item in doc.get("items") or []:
                    item["kind"] = kind
                    items.append(item)
            names = [(item.get("metadata") or {}).get("name", "") for item in items]
            missing = [f"{kind}/{name}" for kind, name in required if name not in names]
            missing += [f"{prefix}*" for prefix in required_prefixes
                        if not any(name.startswith(prefix) for name in names)]
            if missing:
                return False, {"missing": missing}
            if not items:
                return False, "no workloads yet"
            pending = [(item.get("metadata") or {}).get("name") for item in items
                       if not self.workload_ready(item)]
            if pending:
                return False, {"pending": pending}
            return True, None
        self.wait_until(f"{namespace} workloads", probe, timeout, interval)

    def wait_pods_ready(self, namespace, timeout=900):
        if self.args.fast:
            return
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            result = self.kubectl("get", "pods", "-n", namespace, "-o", "json", check=False, timeout=60)
            try:
                items = json.loads(result.stdout).get("items", [])
            except ValueError:
                items = []
            pending = []
            active = 0
            for pod in items:
                phase = pod.get("status", {}).get("phase")
                if phase == "Succeeded":
                    continue
                active += 1
                statuses = pod.get("status", {}).get("containerStatuses") or []
                if phase != "Running" or not statuses or not all(c.get("ready") for c in statuses):
                    pending.append(pod.get("metadata", {}).get("name"))
            last = {"active": active, "pending": pending}
            if active > 0 and not pending:
                self.log(f"{namespace}: {active} pods ready")
                return
            time.sleep(5)
        raise RuntimeError(f"{namespace} pods not ready after {timeout}s: {last}")

    def measure(self, stage):
        self.set_stage(stage)
        self.status("running", stage)
        ready = time.time()
        self.log(f"{stage}: settle {self.args.settle}s")
        time.sleep(self.args.settle)
        start = time.time()
        self.log(f"{stage}: window {self.args.window}s")
        time.sleep(self.args.window)
        end = time.time()
        self.markers["stages"][stage] = {
            "readyEpochS": round(ready, 3),
            "settleSeconds": self.args.settle,
            "windowStartEpochS": round(start, 3),
            "windowEndEpochS": round(end, 3),
        }
        self.write_markers()

    def install_k3s(self):
        version = PINS["k3sVersion"]
        script = "/opt/cwm-k3s/install.sh"
        tag = version.replace("+", "%2B")
        self.run(["curl", "-fsSL", "-o", script, f"https://raw.githubusercontent.com/k3s-io/k3s/{tag}/install.sh"])
        if not self.args.fast:
            env = dict(os.environ, INSTALL_K3S_VERSION=version, INSTALL_K3S_SELINUX_WARN="true",
                       INSTALL_K3S_EXEC="server --write-kubeconfig-mode=0644 --node-name=cwm-k3s-node")
            self.run(["sh", script], env=env, timeout=900)
        # install.sh returns once k3s.service is started, before the API serves
        # and before the node registers: kubectl wait fails at once with
        # nodes "cwm-k3s-node" not found. Poll until the node exists first.
        self.wait_for_kubeconfig()
        self.wait_for_resource("node/cwm-k3s-node", ["node", "cwm-k3s-node"])
        self.kubectl("wait", "--for=condition=Ready", "node/cwm-k3s-node", "--timeout=600s")
        # Traefik (HelmChart -> helm-install Job) and its svclb DaemonSet are
        # created asynchronously after the other bundled add-ons.
        self.wait_workloads_ready("kube-system",
                                  required=(("deployment", "coredns"), ("deployment", "local-path-provisioner"),
                                            ("deployment", "metrics-server"), ("deployment", "traefik")),
                                  required_prefixes=("svclb-traefik-",))
        self.wait_pods_ready("kube-system")
        if not self.args.fast:
            got = self.run(["/usr/local/bin/k3s", "--version"]).stdout.split()
            self.pin_checks["k3sVersion"] = len(got) > 2 and got[2] == version
            self.markers["covariates"]["k3sVersion"] = " ".join(got[:3])

    def install_argocd(self):
        digest = sha256_file(ARGOCD_MANIFEST)
        self.pin_checks["argocdManifestSha256"] = digest == PINS["argocdManifestSha256"]
        if not self.pin_checks["argocdManifestSha256"]:
            raise RuntimeError(f"Argo CD manifest sha256 {digest} does not match the pin")
        self.kubectl("create", "namespace", "argocd")
        # Server-side apply: the applicationsets.argoproj.io CRD is too large for the
        # 262,144-byte last-applied-configuration annotation of client-side apply.
        self.kubectl("apply", "--server-side", "--force-conflicts", "-n", "argocd", "-f", ARGOCD_MANIFEST, timeout=600)
        self.wait_workloads_ready("argocd",
                                  required=(("deployment", "argocd-applicationset-controller"),
                                            ("deployment", "argocd-dex-server"),
                                            ("deployment", "argocd-notifications-controller"),
                                            ("deployment", "argocd-redis"),
                                            ("deployment", "argocd-repo-server"),
                                            ("deployment", "argocd-server"),
                                            ("statefulset", "argocd-application-controller")))
        self.wait_pods_ready("argocd")

    def deploy_litellm(self):
        with open(LITELLM_TEMPLATE) as handle:
            text = handle.read()
        if PINS["litellmImage"] not in text:
            raise RuntimeError("LiteLLM manifest does not pin the expected image digest")
        rendered = os.path.join(self.out, "litellm.rendered.yaml")
        with open(rendered, "w") as handle:
            handle.write(text.replace("DRIVER_IP", self.args.driver_ip))
        self.kubectl("apply", "-f", rendered, timeout=300)
        # rollout status fails at once if deploy/litellm is not found.
        self.wait_for_resource("deploy/litellm", ["-n", "cwm-footprint", "deploy", "litellm"], timeout=300)
        self.kubectl("-n", "cwm-footprint", "rollout", "status", "deploy/litellm", "--timeout=900s")
        self.wait_workloads_ready("cwm-footprint", required=(("deployment", "litellm"),))
        self.wait_pods_ready("cwm-footprint")
        if not self.args.fast:
            image_id = self.kubectl("-n", "cwm-footprint", "get", "pod", "-l", "app=litellm", "-o",
                                    "jsonpath={.items[0].status.containerStatuses[0].imageID}").stdout.strip()
            self.markers["covariates"]["litellmImageId"] = image_id
            # containerd reports either the index digest or the platform manifest digest.
            self.pin_checks["litellmDigest"] = (PINS["litellmIndexDigest"] in image_id
                                                or PINS["litellmAmd64Digest"] in image_id)
            deadline = time.time() + 300
            while True:
                probe = subprocess.run(["curl", "-fsS", "--max-time", "10", "http://127.0.0.1/health/liveliness"],
                                       capture_output=True, text=True)
                if probe.returncode == 0:
                    break
                if time.time() > deadline:
                    raise RuntimeError("LiteLLM /health/liveliness did not answer through Traefik")
                time.sleep(5)

    def start_sampler(self):
        self.sampler = subprocess.Popen(
            [sys.executable, SAMPLER, "--out", self.out, "--interval", "1",
             "--stage-file", self.stage_file, "--stop-file", self.stop_file],
            stdout=open(os.path.join(self.out, "sampler.log"), "a"), stderr=subprocess.STDOUT)

    def stop_sampler(self):
        with open(self.stop_file, "w") as handle:
            handle.write("stop\n")
        if self.sampler:
            try:
                self.sampler.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.sampler.terminate()

    def kernel_log(self):
        path = os.path.join(self.out, "kernel.log")
        if self.args.fast:
            open(path, "w").close()
            return
        result = subprocess.run(["journalctl", "-k", "--no-pager", "-o", "short-unix"], capture_output=True, text=True)
        if result.returncode != 0:
            result = subprocess.run(["dmesg"], capture_output=True, text=True)
        with open(path, "w") as handle:
            handle.write(result.stdout)

    def covariates(self):
        os_release = {}
        if os.path.exists("/etc/os-release"):
            for line in open("/etc/os-release"):
                if "=" in line:
                    k, v = line.rstrip("\n").split("=", 1)
                    os_release[k] = v.strip('"')
        self.markers["cgroupV2"] = os.path.exists("/sys/fs/cgroup/cgroup.controllers")
        self.markers["covariates"].update({
            "kernel": platform.release(),
            "os": f"{os_release.get('ID', '')} {os_release.get('VERSION_ID', '')}".strip(),
            "cpuCount": os.cpu_count(),
        })

    def execute(self):
        args = self.args
        self.status("running", "bare-os")
        self.covariates()
        if not args.fast and (shutil.which("k3s") or os.path.exists("/etc/systemd/system/k3s.service")):
            raise RuntimeError("K3s is already installed before the bare-os stage")
        self.start_sampler()
        time.sleep(2)
        self.measure("bare-os")

        self.status("running", "stock-k3s")
        self.install_k3s()
        self.measure("stock-k3s")

        self.status("running", "argo-cd")
        self.install_argocd()
        self.measure("argo-cd")

        self.status("running", "litellm-idle")
        self.deploy_litellm()
        self.measure("litellm-idle")

        self.status("waiting-load", "litellm-loaded")
        marker = os.path.join(self.out, "load-started")
        deadline = time.time() + args.load_wait
        while not os.path.exists(marker):
            if time.time() > deadline:
                raise RuntimeError("load-started marker was not created before the wait deadline")
            time.sleep(1)
        self.log(f"litellm-loaded: warm-up {args.warmup}s")
        time.sleep(args.warmup)
        self.measure_loaded()

        self.stop_sampler()
        self.kernel_log()
        checks = dict(self.pin_checks)
        self.markers["pinChecks"] = checks
        self.markers["pinsMatch"] = bool(checks) and all(checks.values()) if not args.fast else True
        self.write_markers()
        self.status("done", "litellm-loaded")

    def measure_loaded(self):
        stage = "litellm-loaded"
        self.set_stage(stage)
        self.status("running", stage)
        start = time.time()
        time.sleep(self.args.window)
        end = time.time()
        self.markers["stages"][stage] = {
            "warmupSeconds": self.args.warmup,
            "windowStartEpochS": round(start, 3),
            "windowEndEpochS": round(end, 3),
        }
        self.write_markers()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--driver-ip", required=True)
    parser.add_argument("--settle", type=float, default=300)
    parser.add_argument("--window", type=float, default=600)
    parser.add_argument("--warmup", type=float, default=60)
    parser.add_argument("--load-wait", type=float, default=900)
    parser.add_argument("--fast", action="store_true", help="local smoke test: skip installs and readiness waits")
    args = parser.parse_args()
    controller = Controller(args)
    try:
        controller.execute()
    except Exception as err:  # record the failure for the adapter
        controller.log("FAILED: " + "".join(traceback.format_exception_only(type(err), err)).strip())
        controller.stop_sampler()
        controller.write_markers()
        controller.status("failed", error=str(err))
        sys.exit(1)


if __name__ == "__main__":
    main()
