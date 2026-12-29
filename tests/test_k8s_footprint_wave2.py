"""Offline tests for the k8s-footprint-wave2 harness. All numbers are synthetic."""
import argparse
import ast
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
H = os.path.join(ROOT, "footprint-k8s-wave2")
sys.path.insert(0, os.path.join(H, "node"))
sys.dont_write_bytecode = True
import wave1  # noqa: E402

ctl = wave1.load("w2ctl", os.path.join(H, "node", "wave2-controller.py"))
red = wave1.load("w2red", os.path.join(H, "node", "wave2-reduce.py"))
smp = wave1.load("w2smp", os.path.join(H, "node", "wave2-sampler.py"))
dbl = wave1.load("w2db", os.path.join(H, "driver", "db-load.py"))
exp = wave1.load("w2exp", os.path.join(H, "driver", "metrics-exporter.py"))
REMOTE = os.path.join(ROOT, "scripts", "lib", "adapter", "footprint_wave2_remote.py")
SPEC = wave1.spec()
KEYS = [i["key"] for i in SPEC["images"]]


def put(d, name, content):
    with open(os.path.join(d, name), "w") as f:
        f.write(content if isinstance(content, str) else json.dumps(content))


def lines(d, name, rows):
    put(d, name, "".join(json.dumps(r) + "\n" for r in rows))


def synth_raw(d, window=600, restart=False, extra_pod=False, driver_busy=False, load_exit=0):
    os.makedirs(d, exist_ok=True)
    t = 1_800_000_000
    markers = {"stages": {}, "pins": ctl.pins(), "pinChecks": {"k3sVersion": True}, "pinsMatch": True,
               "cgroupV2": True, "covariates": {}, "teardown": {}}
    for stage in wave1.stages():
        key, _, phase = stage.rpartition("-")
        used = 700 if stage == "bare-os" else 1600
        rows = []
        for i in range(window):
            j = {"user": i * 20, "nice": 0, "system": 0, "idle": i * 180, "iowait": 0, "irq": 0, "softirq": 0, "steal": 0}
            pods = []
            if key in KEYS:
                mib = 100 if phase == "idle" else 150
                cpu = 10 if phase == "idle" else 200
                c = {"name": key, "containerId": "c", "processRssKiB": mib * 1024, "processPssKiB": (mib - 20) * 1024,
                     "memoryCurrentBytes": mib << 20, "memoryAnonBytes": mib << 20, "workingSetBytes": mib << 20,
                     "cpuUsageUsec": i * cpu * 1000, "processes": 1}
                pods.append(dict(c, uid="u-" + key, namespace="cwm-fp-" + key, name=key + "-x", component=key,
                                 containers=[{"name": None, "containerId": "pause"}, c]))
                if extra_pod and key == "redis":
                    pods.append({"uid": "z", "namespace": "cwm-fp-postgres", "component": "postgres", "containers": []})
            rows.append({"ts": t + i + 0.5, "stage": stage, "k3sService": None, "pods": pods,
                         "node": {"usedMiB": used, "memTotalKiB": 8 << 20, "memAvailableKiB": 6 << 20, "jiffies": j, "cpuCount": 2}})
        lines(d, f"samples-{stage}.jsonl", rows)
        polls = []
        for i in range(0, window, 60):
            rc = 1 if restart and stage == "mongo-loaded" and i else 0
            pl = [] if key not in KEYS else [{"namespace": "cwm-fp-" + key, "name": key + "-x", "uid": "u-" + key,
                                               "phase": "Running", "component": key,
                                               "containers": [{"name": key, "ready": True, "restartCount": rc}]}]
            polls.append({"ts": t + i, "stage": stage, "pods": pl})
        lines(d, f"pods-{stage}.jsonl", polls)
        markers["stages"][stage] = {"windowStartEpochS": t, "windowEndEpochS": t + window}
        if phase == "loaded":
            busy, idle = (90, 10) if driver_busy else (5, 95)
            put(d, f"driver-cpu-{key}.csv", "ts,user,nice,system,idle,iowait,irq,softirq,steal\n"
                f"{t},0,0,0,0,0,0,0,0\n{t + window},{busy},0,0,{idle},0,0,0,0\n")
            load = red.IMAGES[key]["load"]
            if load["tool"] == "db-load":
                n = load["rate"] * 690
                put(d, f"load-{key}.json", {"tool": "db-load.py", "scheduled": n, "operations": n, "succeeded": n,
                                            "failed": 0, "failedRate": 0.0, "errors": []})
            else:
                n = int(load["rate"] / load["perSeconds"] * 690)
                put(d, f"load-{key}.json", {"metrics": {"http_reqs": {"count": n}, "checks": {"passes": n}}})
                put(d, f"load-{key}.meta.json", {"durationSeconds": 690})
            if "scrapeTargets" in load:
                put(d, f"exporter-{key}.json", {"activeTargets": load["scrapeTargets"]})
            put(d, f"load-{key}.exit", f"{load_exit}\n")
            markers["teardown"][key] = {"gone": True, "returned": True}
        t += window + 100
    put(d, "stages.json", markers)
    put(d, "status.json", {"state": "done"})
    put(d, "kernel.log", "")


class Tmp(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d, True)


class SpecTests(unittest.TestCase):
    def test_pins_and_manifests(self):
        self.assertEqual(KEYS, ["postgres", "redis", "mongo", "prometheus", "grafana", "ollama"])
        self.assertEqual(len(wave1.stages()), 14)
        self.assertEqual(SPEC["k3sVersion"], ctl.base.PINS["k3sVersion"])
        for i in SPEC["images"]:
            self.assertRegex(i["version"], r"^v?\d+(\.\d+)+$")
            for k in ("indexDigest", "amd64Digest"):
                self.assertRegex(i[k], r"^sha256:[0-9a-f]{64}$")
            self.assertEqual(i["image"], f"{i['repository']}:{i['version']}@{i['indexDigest']}")
            text = open(os.path.join(H, i["manifest"])).read()
            self.assertIn(f"image: {i['image']}\n", text)
            self.assertIn(f"name: cwm-fp-{i['key']}\n", text)
            self.assertIn(f"nodePort: {SPEC['nodePort']}", text)
            self.assertNotIn("resources:", text)
            self.assertNotIn("exec:", text)
            self.assertEqual(smp.base.component_for(f"cwm-fp-{i['key']}", f"{i['key']}-abc"), i["key"])
        self.assertEqual(smp.base.component_for("kube-system", "coredns-1"), "coredns")

    def test_startup_settings(self):
        need = {"postgres": "POSTGRES_PASSWORD", "mongo": "MONGO_INITDB_ROOT_PASSWORD", "grafana": "GF_SECURITY_ADMIN_PASSWORD"}
        for k, v in need.items():
            text = open(os.path.join(H, "manifests", k + ".yaml")).read()
            self.assertIn(v, text)
            self.assertIn(dbl.BENCH_SECRET, text)
        self.assertIn("mountPath: /var/lib/postgresql\n", open(os.path.join(H, "manifests/postgres.yaml")).read())
        prom = open(os.path.join(H, "manifests/prometheus.yaml")).read()
        self.assertEqual(prom.count(f"DRIVER_IP:{SPEC['exporterPort']}"), red.IMAGES["prometheus"]["load"]["scrapeTargets"])

    def test_model_and_k6_agree(self):
        o = red.IMAGES["ollama"]
        raw = open(os.path.join(H, o["model"]["manifest"]), "rb").read()
        self.assertEqual("sha256:" + hashlib.sha256(raw).hexdigest(), o["model"]["manifestDigest"])
        self.assertEqual(json.loads(raw)["layers"][0]["digest"], o["model"]["weightsDigest"])
        js = open(os.path.join(H, "driver/http-load.js")).read()
        self.assertIn(o["model"]["name"], js)
        for k, js_k in (("numPredict", "num_predict"), ("numThread", "num_thread"), ("numCtx", "num_ctx")):
            self.assertIn(f"{js_k}: {o['load'][k]}", js)

    def test_python39_syntax(self):
        for f in glob.glob(os.path.join(H, "*", "*.py")) + [REMOTE]:
            ast.parse(open(f).read(), f, feature_version=(3, 9))


class ReduceTests(Tmp):
    def build(self, **kw):
        synth_raw(self.d, window=120, **kw)
        return red.build(self.d, 300, 120)

    def test_valid(self):
        docs, a = self.build()
        self.assertTrue(a["validity"]["valid"], a["validity"])
        self.assertEqual(len(docs), 14)
        self.assertEqual(a["k3sBaseline"]["memoryMiB"], 900)
        self.assertEqual(a["images"]["redis"]["idle"], {"memoryRssMiB": 100, "cpuMillicores": 10})
        self.assertEqual(a["images"]["redis"]["loaded"], {"memoryRssMiB": 150, "cpuMillicores": 200})
        self.assertEqual(a["images"]["postgres"]["idle"]["memoryRssMiB"], 80)
        self.assertEqual(a["images"]["postgres"]["crossCheck"]["idle"]["processRssMiB"], 100)
        self.assertEqual(a["images"]["ollama"]["load"]["targetRate"], 0.1)

    def test_failures(self):
        for kw, check in (({"restart": True}, "noPodRestarts"), ({"extra_pod": True}, "oneImageAtATime"),
                          ({"driver_busy": True}, "driverCpuBelow70Pct"), ({"load_exit": 99}, "loadDelivered")):
            _, a = self.build(**kw)
            self.assertFalse(a["validity"]["valid"])
            self.assertIn(check, a["validity"]["problems"])

    def test_missing_stage_and_scrapes(self):
        synth_raw(self.d, window=60)
        os.remove(os.path.join(self.d, "samples-grafana-idle.jsonl"))
        put(self.d, "exporter-prometheus.json", {"activeTargets": 3})
        _, a = red.build(self.d, 300, 60)
        self.assertIn("imagesSampled", a["validity"]["problems"])
        self.assertIn("loadDelivered", a["validity"]["problems"])


class ControllerTests(Tmp):
    def make(self, fast=False):
        c = ctl.Controller(argparse.Namespace(out=self.d, driver_ip="10.0.0.3", settle=0, window=0, warmup=0,
                                              load_wait=0.1, fast=fast, auto_handshake=False))
        self.addCleanup(c.log_handle.close)
        return c

    def test_deploy_order_and_digest(self):
        c, calls, img = self.make(), [], SPEC["images"][1]
        c.run = lambda cmd, **kw: calls.append(cmd) or subprocess.CompletedProcess(cmd, 0, "", "")
        c.wait_for_resource = lambda *a, **k: calls.append(["exists"])
        c.wait_workloads_ready = lambda *a, **k: calls.append(["ready"])
        c.wait_pods_ready = lambda *a, **k: None
        c.kubectl_json = lambda *a: ({"items": [{"metadata": {"uid": "U"}, "status": {"containerStatuses": [
            {"imageID": img["repository"] + "@" + img["indexDigest"]}]}}]}, None)
        self.assertEqual(c.deploy(img), "U")
        self.assertEqual(calls[0][1:3], ["crictl", "pull"])
        self.assertEqual(calls[1][1:4], ["apply", "--server-side", "--force-conflicts"])
        self.assertEqual(calls[2:], [["exists"], ["ready"]])
        self.assertTrue(c.pin_checks["redisDigest"])

    def test_teardown_waits_for_cgroup(self):
        c, img = self.make(), SPEC["images"][0]
        c.run = lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, "", "")
        seq = [{"U": "/x"}, {}]
        orig, orig_du = ctl.sampler_base.find_pod_cgroups, ctl.shutil.disk_usage
        ctl.sampler_base.find_pod_cgroups = lambda: seq.pop(0)
        ctl.shutil.disk_usage = lambda p: orig_du("/")
        self.addCleanup(setattr, ctl.sampler_base, "find_pod_cgroups", orig)
        self.addCleanup(setattr, ctl.shutil, "disk_usage", orig_du)
        real = c.wait_until
        c.wait_until = lambda d, p, t, i: real(d, p, t, 0)
        c.node_used = lambda: 1700.0
        c.teardown(img, "U", 1600.0)
        self.assertEqual(seq, [])
        self.assertTrue(c.markers["teardown"]["postgres"]["returned"])

    def test_handshake_timeout(self):
        with self.assertRaises(RuntimeError):
            self.make(fast=True).handshake("waiting-seed", "redis-idle", "seed-done-redis")

    def test_model_staging_rejects_bad_blob(self):
        src = os.path.join(self.d, "src")
        put(self.d, "src", "hello")
        good = "sha256:" + hashlib.sha256(b"hello").hexdigest()
        ctl.fetch_blob("file://" + src, os.path.join(self.d, "ok"), good)
        self.assertTrue(os.path.exists(os.path.join(self.d, "ok")))
        orig = ctl.time.sleep
        ctl.time.sleep = lambda s: None
        self.addCleanup(setattr, ctl.time, "sleep", orig)
        with self.assertRaises(RuntimeError):
            ctl.fetch_blob("file://" + src, os.path.join(self.d, "bad"), "sha256:" + "0" * 64, attempts=1)

    def test_fast_smoke(self):
        subprocess.run([sys.executable, os.path.join(H, "node/wave2-controller.py"), "--out", self.d, "--driver-ip",
                        "10.0.0.3", "--settle", "0", "--window", "1.1", "--warmup", "0", "--fast", "--auto-handshake"],
                       check=True, timeout=120)
        self.assertEqual(json.load(open(os.path.join(self.d, "status.json")))["state"], "done")
        m = json.load(open(os.path.join(self.d, "stages.json")))
        order = sorted(m["stages"], key=lambda s: m["stages"][s]["windowStartEpochS"])
        self.assertEqual(order, wave1.stages())
        self.assertEqual(sorted(m["teardown"]), sorted(KEYS))


class LoadTests(Tmp):
    def test_scram_rfc7677(self):
        s = dbl.Scram("user", "pencil", nonce="rOprNGfwEbeRWgbNEkqO")
        final = s.final(b"r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096")
        self.assertTrue(final.endswith(b"p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ="))
        s.verify(b"v=6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=")

    def test_bson_roundtrip(self):
        doc = {"a": 1, "b": "x", "c": [1, {"d": True}], "e": b"\x00\x01", "f": 2.5, "g": None}
        self.assertEqual(dbl.bson_decode(dbl.bson_encode(doc)), doc)

    def test_resp(self):
        self.assertEqual(dbl.resp("GET", "k"), b"*2\r\n$3\r\nGET\r\n$1\r\nk\r\n")

    def test_fixed_rate_and_failures(self):
        class C:
            def __init__(self, h, p): pass
            def close(self): pass

        class P:
            connect = C
            fail = False
            def op(self, c, rng, i):
                if self.fail and i % 2:
                    raise RuntimeError("boom")
        p = P()
        s = dbl.run_load(p, "h", 1, 100, 4, 1)
        self.assertEqual(s["succeeded"], 100)
        self.assertTrue(dbl.load_ok(s))
        p.fail = True
        s = dbl.run_load(p, "h", 1, 100, 4, 1)
        self.assertEqual(s["failed"], 50)
        self.assertFalse(dbl.load_ok(s))

    def test_exporter(self):
        active = os.path.join(self.d, "active")
        srv = ThreadingHTTPServer(("127.0.0.1", 0), exp.make_handler(active, 10))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        get = lambda p: urllib.request.urlopen(f"http://127.0.0.1:{srv.server_port}{p}").read().decode()  # noqa: E731
        self.assertNotIn("cwm_bench_value", get("/metrics/a"))
        put(self.d, "active", "")
        self.assertEqual(len([l for l in get("/metrics/a").splitlines() if "route=" in l]), 10)
        self.assertEqual(json.loads(get("/stats"))["activeTargets"], 1)

    def test_remote_helper(self):
        env = dict(os.environ, CWM_W2_REPO=ROOT)
        run = lambda *a: subprocess.run([sys.executable, REMOTE, *a], capture_output=True, text=True, env=env)  # noqa: E731
        put(self.d, "load-redis.exit", "0\n")
        put(self.d, "stage", "x")
        put(self.d, "sampler.stop", "x")
        body = lambda r: json.loads(re.search(r"---K3S_JSON---\n(.*)\n", r.stdout).group(1))  # noqa: E731
        self.assertEqual(body(run("list", self.d))["files"], ["load-redis.exit"])
        self.assertIn("load-redis.exit", body(run("fetch", self.d, "load-redis.exit"))["files"])
        self.assertEqual(body(run("driver-load-status", self.d, "redis")), {"complete": True, "exitCode": 0})
        self.assertNotEqual(run("driver-load-status", self.d, "nope").returncode, 0)
        self.assertTrue(body(run("driver-status"))["loadScriptsPresent"])


if __name__ == "__main__":
    unittest.main()
