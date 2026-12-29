#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave2 node stage controller. Standard library only.

Subclasses the unchanged k8s-footprint-wave1 controller, reusing its K3s
install, readiness polling, stage timing, covariates and kernel log capture.

  bare-os -> stock-k3s -> for each image in images.json, one at a time:
    pull image -> apply manifest -> ready -> [waiting-seed] driver prepares
    -> <image>-idle (settle + window) -> [waiting-load] -> warm-up
    -> <image>-loaded (window) -> [waiting-load-stop] -> delete namespace
    -> wait until the pod and its cgroup are gone -> memory return check.

Each waiting-* state is released by the adapter creating
<out>/<marker>-<image>. --fast is for offline smoke tests only.
"""
import argparse
import hashlib
import json
import os
import shutil
import statistics
import subprocess
import sys
import time
import traceback
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wave1  # noqa: E402

base = wave1.wave1("footprint-controller.py")
sampler_base = wave1.wave1("footprint-sampler.py")
SAMPLER = os.path.join(wave1.HERE, "wave2-sampler.py")
SPEC = wave1.spec()
STAGES = wave1.stages(SPEC)
MODEL_DIR = "/opt/cwm-k3s/ollama-models"
MODEL_REGISTRY = "https://registry.ollama.ai"
K3S = "/usr/local/bin/k3s"
# Node memory may drift upward over a long run. Image values come from the
# container itself, so a missed return is recorded and does not fail the run.
RETURN_TOLERANCE_MIB = 512.0
RETURN_WAIT_S = 120


def pins():
    out = {"k3sVersion": SPEC["k3sVersion"], "images": {}}
    for image in SPEC["images"]:
        entry = {k: image[k] for k in ("repository", "version", "image", "indexDigest", "amd64Digest")}
        if "model" in image:
            entry["model"] = {k: image["model"][k] for k in ("name", "manifestDigest", "weightsDigest")}
        out["images"][image["key"]] = entry
    return out


def http_json(url, timeout=15):
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return json.loads(resp.read().decode())


def fetch_blob(url, dest, digest, attempts=5):
    want = digest.split(":", 1)[1]
    last = None
    for attempt in range(attempts):
        try:
            h = hashlib.sha256()
            req = urllib.request.Request(url, headers={"User-Agent": "cwm-bench"})
            with urllib.request.urlopen(req, timeout=120) as resp, open(dest + ".part", "wb") as out:
                for chunk in iter(lambda: resp.read(1 << 20), b""):
                    h.update(chunk)
                    out.write(chunk)
            if h.hexdigest() != want:
                raise RuntimeError(f"sha256 mismatch for {digest}")
            os.replace(dest + ".part", dest)
            return
        except Exception as err:
            last = err
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"could not fetch {digest}: {last}")


def stage_model(model, root=MODEL_DIR):
    """Place the pinned model in Ollama's on-disk layout, verifying every digest."""
    path = os.path.join(wave1.ROOT, model["manifest"])
    if "sha256:" + base.sha256_file(path) != model["manifestDigest"]:
        raise RuntimeError("model manifest does not match the pinned digest")
    with open(path, "rb") as handle:
        raw = handle.read()
    manifest = json.loads(raw)
    shutil.rmtree(root, ignore_errors=True)
    os.makedirs(os.path.join(root, "blobs"))
    for blob in [manifest["config"]] + manifest["layers"]:
        fetch_blob(f"{MODEL_REGISTRY}/v2/{model['repository']}/blobs/{blob['digest']}",
                   os.path.join(root, "blobs", blob["digest"].replace(":", "-")), blob["digest"])
    mdir = os.path.join(root, "manifests", "registry.ollama.ai", model["repository"])
    os.makedirs(mdir)
    with open(os.path.join(mdir, model["tag"]), "wb") as out:
        out.write(raw)


class Controller(base.Controller):
    def __init__(self, args):
        super().__init__(args)
        self.markers["pins"] = pins()
        self.markers["teardown"] = {}
        self.markers["covariates"]["imageIds"] = {}
        self.current = None

    def status(self, state, stage=None, error=None):
        self.current = stage or self.current
        super().status(state, self.current, error)

    def idle_sampler(self):
        self.set_stage("")

    def start_sampler(self):
        self.idle_sampler()
        self.sampler = subprocess.Popen(
            [sys.executable, SAMPLER, "--out", self.out, "--interval", "1",
             "--stage-file", self.stage_file, "--stop-file", self.stop_file],
            stdout=open(os.path.join(self.out, "sampler.log"), "a"), stderr=subprocess.STDOUT)

    def handshake(self, state, stage, marker):
        self.status(state, stage)
        path = os.path.join(self.out, marker)
        if self.args.fast and self.args.auto_handshake:
            open(path, "w").close()
        deadline = time.time() + self.args.load_wait
        while not os.path.exists(path):
            if time.time() > deadline:
                raise RuntimeError(f"{marker} marker was not created before the wait deadline")
            time.sleep(0.2 if self.args.fast else 1)

    def measure_loaded(self, stage):
        self.set_stage(stage)
        self.status("running", stage)
        start = time.time()
        time.sleep(self.args.window)
        end = time.time()
        self.markers["stages"][stage] = {"warmupSeconds": self.args.warmup,
                                         "windowStartEpochS": round(start, 3), "windowEndEpochS": round(end, 3)}
        self.write_markers()

    def pull(self, image):
        if self.args.fast:
            return
        ref = f"{image['repository']}@{image['indexDigest']}"
        for attempt in range(3):
            try:
                if self.run([K3S, "crictl", "pull", ref], timeout=1500, check=False).returncode == 0:
                    return
            except subprocess.TimeoutExpired:
                self.log(f"pull of {ref} timed out")
            time.sleep(15 * (attempt + 1))
        # Not fatal: kubelet pulls the same digest itself when the pod starts.
        self.log(f"pre-pull of {ref} failed; leaving the pull to kubelet")

    def pod_url(self, path):
        return f"http://{self.pod_addr}{path}"

    def deploy(self, image):
        key, ns = image["key"], wave1.namespace(image["key"])
        with open(os.path.join(wave1.ROOT, image["manifest"])) as handle:
            text = handle.read()
        if f"image: {image['image']}\n" not in text:
            raise RuntimeError(f"{key} manifest does not pin the expected image digest")
        if "model" in image and not self.args.fast:
            stage_model(image["model"])
        self.pull(image)
        rendered = os.path.join(self.out, f"{key}.rendered.yaml")
        with open(rendered, "w") as handle:
            handle.write(text.replace("DRIVER_IP", self.args.driver_ip))
        self.kubectl("apply", "--server-side", "--force-conflicts", "-f", rendered, timeout=300)
        self.wait_for_resource(f"deploy/{key}", ["-n", ns, "deploy", key], timeout=300)
        try:
            self.wait_workloads_ready(ns, required=(("deployment", key),), timeout=1500)
            self.wait_pods_ready(ns, timeout=300)
        except RuntimeError:
            self.kubectl("-n", ns, "describe", "pods", check=False, timeout=60)
            self.kubectl("-n", ns, "logs", f"deploy/{key}", "--tail=60", check=False, timeout=60)
            raise
        if self.args.fast:
            return None
        doc, err = self.kubectl_json("-n", ns, "get", "pods", "-l", f"app={key}")
        if doc is None or len(doc.get("items") or []) != 1:
            raise RuntimeError(f"expected one {key} pod: {err}")
        pod = doc["items"][0]
        image_id = pod["status"]["containerStatuses"][0].get("imageID", "")
        self.markers["covariates"]["imageIds"][key] = image_id
        self.pin_checks[f"{key}Digest"] = image["indexDigest"] in image_id or image["amd64Digest"] in image_id
        if "model" in image:
            self.pod_addr = f"{pod['status']['podIP']}:{image['port']}"
            self.check_model(image)
        return pod["metadata"]["uid"]

    def check_model(self, image):
        model = image["model"]
        found = {}

        def probe():
            try:
                found["models"] = http_json(self.pod_url("/api/tags")).get("models") or []
                return True, None
            except Exception as err:
                return False, str(err)
        self.wait_until("ollama /api/tags", probe, 120, 3)
        got = [m for m in found["models"] if m.get("name") == model["name"]]
        digest = "sha256:" + got[0].get("digest", "").replace("sha256:", "") if got else None
        self.markers["covariates"]["ollamaModelDigest"] = digest
        self.pin_checks["ollamaModelDigest"] = digest == model["manifestDigest"]
        if not self.pin_checks["ollamaModelDigest"]:
            raise RuntimeError(f"ollama reports model digest {digest}, expected {model['manifestDigest']}")
        loaded = http_json(self.pod_url("/api/ps")).get("models") or []
        if loaded:
            raise RuntimeError("ollama model is already loaded before the idle window")

    def node_used(self, n=5):
        values = []
        for _ in range(n):
            values.append(sampler_base.meminfo()["usedMiB"])
            time.sleep(1)
        return round(statistics.median(values), 3)

    def baseline(self):
        marker = self.markers["stages"]["stock-k3s"]
        values = []
        with open(os.path.join(self.out, "samples-stock-k3s.jsonl")) as handle:
            for line in handle:
                row = json.loads(line)
                if marker["windowStartEpochS"] <= row["ts"] <= marker["windowEndEpochS"]:
                    values.append(row["node"]["usedMiB"])
        return round(statistics.median(values), 3) if values else None

    def teardown(self, image, uid, baseline):
        key, ns = image["key"], wave1.namespace(image["key"])
        self.status("running", f"{key}-teardown")
        started = time.time()
        record = {"baselineUsedMiB": baseline, "toleranceMiB": RETURN_TOLERANCE_MIB}
        if self.args.fast:
            record.update(gone=True, returned=True, usedMiB=baseline, waitedSeconds=0)
            self.markers["teardown"][key] = record
            return
        self.kubectl("delete", "namespace", ns, "--wait=false", timeout=120)

        def gone():
            result = self.kubectl("get", "namespace", ns, "--ignore-not-found", "-o", "name", check=False, timeout=60)
            if result.returncode != 0:
                return False, result.stderr.strip()[-200:]
            if result.stdout.strip():
                return False, "namespace still present"
            if uid in sampler_base.find_pod_cgroups():
                return False, "pod cgroup still present"
            return True, None
        self.wait_until(f"{key} removed", gone, 600, 3)
        record["gone"] = True
        # Free disk for the next image (the Ollama image alone is several GiB).
        self.run([K3S, "crictl", "rmi", f"{image['repository']}@{image['indexDigest']}"], timeout=300, check=False)
        if "model" in image:
            shutil.rmtree(MODEL_DIR, ignore_errors=True)
        deadline = time.time() + RETURN_WAIT_S
        while True:
            used = self.node_used()
            returned = baseline is None or used <= baseline + RETURN_TOLERANCE_MIB
            if returned or time.time() >= deadline:
                break
            time.sleep(5)
        record.update(usedMiB=used, returned=returned, waitedSeconds=round(time.time() - started, 1),
                      diskFreeGiB=round(shutil.disk_usage("/var/lib/rancher").free / 2**30, 2))
        self.log(f"{key} teardown: {json.dumps(record, sort_keys=True)}")
        self.markers["teardown"][key] = record
        self.write_markers()

    def execute(self):
        args = self.args
        self.status("running", "bare-os")
        self.covariates()
        if not args.fast and (shutil.which("k3s") or os.path.exists("/etc/systemd/system/k3s.service")):
            raise RuntimeError("K3s is already installed before the bare-os stage")
        self.start_sampler()
        time.sleep(2)
        self.measure("bare-os")
        self.idle_sampler()
        self.status("running", "stock-k3s")
        self.install_k3s()
        self.measure("stock-k3s")
        self.idle_sampler()
        baseline = self.baseline()
        for image in SPEC["images"]:
            key = image["key"]
            idle, loaded = f"{key}-idle", f"{key}-loaded"
            self.status("running", idle)
            uid = self.deploy(image)
            self.handshake("waiting-seed", idle, f"seed-done-{key}")
            self.measure(idle)
            self.idle_sampler()
            # Sample through the warm-up so a pod poll precedes the loaded window.
            self.set_stage(loaded)
            self.handshake("waiting-load", loaded, f"load-started-{key}")
            self.status("running", loaded)
            time.sleep(args.warmup)
            self.measure_loaded(loaded)
            self.idle_sampler()
            self.handshake("waiting-load-stop", loaded, f"load-done-{key}")
            self.teardown(image, uid, baseline)
        self.stop_sampler()
        self.kernel_log()
        self.markers["pinChecks"] = dict(self.pin_checks)
        self.markers["pinsMatch"] = True if args.fast else (bool(self.pin_checks) and all(self.pin_checks.values()))
        self.write_markers()
        self.status("done", STAGES[-1])


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--driver-ip", required=True)
    p.add_argument("--settle", type=float, default=300)
    p.add_argument("--window", type=float, default=600)
    p.add_argument("--warmup", type=float, default=60)
    p.add_argument("--load-wait", type=float, default=1500)
    p.add_argument("--fast", action="store_true", help="offline smoke test: skip installs and readiness waits")
    p.add_argument("--auto-handshake", action="store_true", help="with --fast, release handshakes automatically")
    args = p.parse_args()
    controller = Controller(args)
    try:
        controller.execute()
    except Exception as err:
        controller.log("FAILED: " + "".join(traceback.format_exception_only(type(err), err)).strip())
        controller.stop_sampler()
        controller.write_markers()
        controller.status("failed", error=str(err))
        sys.exit(1)


if __name__ == "__main__":
    main()
