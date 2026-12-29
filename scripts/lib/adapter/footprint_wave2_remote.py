#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave2 remote helper (sent over IAP SSH by the adapter).

  node-status | node-start <dir> <driver-ip> <settle> <window> <warmup>
  node-controller-status <dir> | node-mark <dir> <seed-done|load-started|load-done> <image>
  driver-info | driver-status
  driver-seed <dir> <image> <node-ip>      seed or probe the image from the driver
  driver-load-start <dir> <image> <node-ip> <duration>
  driver-load-status <dir> <image>
  list <dir> | fetch <dir> <name>...       raw files, fetched in small batches
Standard library only.
"""
import base64
import gzip
import json
import os
import re
import signal
import subprocess
import sys
import time
import urllib.request

REPO = os.environ.get("CWM_W2_REPO", "/opt/cwm-bench-src")
SRC = os.path.join(REPO, "footprint-k8s-wave2")
CPU_SAMPLER = os.path.join(REPO, "footprint-k8s-wave1", "driver", "driver-cpu-sampler.py")
CONTROLLER = os.path.join(SRC, "node", "wave2-controller.py")
DB_LOAD = os.path.join(SRC, "driver", "db-load.py")
HTTP_LOAD = os.path.join(SRC, "driver", "http-load.js")
EXPORTER = os.path.join(SRC, "driver", "metrics-exporter.py")
MARKERS = ("seed-done", "load-started", "load-done")
NAME_RE = re.compile(r"^[A-Za-z0-9._-]+$")
PROBES = {"prometheus": ("/-/ready", "Ready"), "grafana": ("/api/dashboards/uid/cwm-bench", "cwm bench dashboard"),
          "ollama": ("/api/tags", "qwen2.5:0.5b")}


def clean(text):
    """Keep free text safe for the adapter's redaction pass over JSON."""
    return re.sub(r"(?i)password|postgres(ql)?://|mysql://", "_", re.sub(r"[^A-Za-z0-9 .,:;()/_=-]", " ", text or ""))[-600:]


def emit(payload):
    if payload.get("error"):
        payload["error"] = clean(payload["error"])
    status = payload.get("status")
    if isinstance(status, dict) and status.get("error"):
        status["error"] = clean(status["error"])
    print("---K3S_JSON---")
    print(json.dumps(payload, sort_keys=True))
    print("---END_K3S_JSON---")


def read_json(path):
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def write_json(path, doc):
    with open(path, "w") as handle:
        json.dump(doc, handle, indent=2, sort_keys=True)


def tail(path, n=1500):
    try:
        with open(path, errors="replace") as handle:
            return handle.read()[-n:]
    except OSError:
        return ""


def spec():
    with open(os.path.join(SRC, "images.json")) as handle:
        return json.load(handle)


def image(key):
    doc = spec()
    for item in doc["images"]:
        if item["key"] == key:
            return doc, item
    raise SystemExit(f"unknown image {key!r}")


def get(url, timeout=10):
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return resp.read().decode(errors="replace")


def detach(cmd, log):
    return subprocess.Popen(["nohup", *cmd], stdout=open(log, "a"), stderr=subprocess.STDOUT,
                            stdin=subprocess.DEVNULL, start_new_session=True)


def node_status():
    return {
        "footprintReady": read_json("/opt/cwm-k3s/FOOTPRINT_READY.json"),
        "k3sBinaryPresent": os.path.exists("/usr/local/bin/k3s"),
        "k3sUnitPresent": os.path.exists("/etc/systemd/system/k3s.service"),
        "controllerPresent": os.path.exists(CONTROLLER),
        "cgroupV2": os.path.exists("/sys/fs/cgroup/cgroup.controllers"),
    }


def node_start(d, driver_ip, settle, window, warmup):
    if os.path.exists(d):
        return {"ok": False, "error": "footprint directory exists; refusing to reuse an apply"}
    subprocess.run(["sudo", "-n", "install", "-d", "-m", "0777", d], check=True)
    proc = detach(["sudo", "-n", "python3", CONTROLLER, "--out", d, "--driver-ip", driver_ip,
                   "--settle", settle, "--window", window, "--warmup", warmup], "/tmp/cwm-footprint-w2-controller.out")
    time.sleep(2)
    return {"ok": True, "pid": proc.pid, "status": read_json(os.path.join(d, "status.json"))}


def node_mark(d, marker, key):
    image(key)
    if marker not in MARKERS:
        raise SystemExit(f"unknown marker {marker!r}")
    subprocess.run(["sudo", "-n", "touch", os.path.join(d, f"{marker}-{key}")], check=True)
    return {"ok": True}


def list_files(d):
    out = subprocess.run(["ls", "-1", d], capture_output=True, text=True).stdout.split()
    return {"files": [n for n in out if NAME_RE.match(n) and "." in n and not n.endswith((".tmp", ".stop", ".pid"))]}


def fetch(d, names):
    files = {}
    for name in names:
        if not NAME_RE.match(name):
            continue
        path = os.path.join(d, name)
        for reader in (["cat", path], ["sudo", "-n", "cat", path]):
            result = subprocess.run(reader, capture_output=True)
            if result.returncode == 0:
                files[name] = base64.b64encode(gzip.compress(result.stdout, mtime=0)).decode()
                break
    return {"files": files}


def driver_status():
    raw = "/opt/cwm-bench/results/raw"
    sha = None
    for line in tail("/opt/cwm-bench/TARGET.env", 100000).splitlines():
        if line.strip().startswith("export CWM_MEASUREMENT_SHA="):
            sha = line.split("=", 1)[1].strip().strip('"')
    present = os.path.isdir(raw)
    return {
        "optCwmBenchPresent": os.path.isdir("/opt/cwm-bench"),
        "resultsRawPresent": present,
        "resultsRawWritable": present and os.access(raw, os.W_OK | os.X_OK),
        "loadScriptsPresent": all(os.path.exists(p) for p in (DB_LOAD, HTTP_LOAD, EXPORTER, CPU_SAMPLER)),
        "k6Present": os.path.exists("/usr/local/bin/k6"),
        "targetEnvPresent": os.path.exists("/opt/cwm-bench/TARGET.env"),
        "measurementSha": sha,
    }


def port_of(doc):
    return int(os.environ.get("CWM_W2_PORT") or doc["nodePort"])


def start_exporter(d, doc, item):
    url = f"http://127.0.0.1:{doc['exporterPort']}/health"
    try:
        get(url, 3)
        return True
    except Exception:
        pass
    proc = detach(["python3", EXPORTER, "--port", str(doc["exporterPort"]), "--active-file",
                   os.path.join(d, "exporter.active"), "--series", str(item["load"]["seriesPerTarget"])],
                  os.path.join(d, "exporter.log"))
    with open(os.path.join(d, "exporter.pid"), "w") as handle:
        handle.write(str(proc.pid))
    for _ in range(20):
        time.sleep(0.5)
        try:
            get(url, 3)
            return True
        except Exception:
            pass
    return False


def driver_seed(d, key, host):
    doc, item = image(key)
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, f"seed-{key}.json")
    if os.path.exists(out):
        return {"ok": True, "seed": read_json(out)}
    port = port_of(doc)
    if item["load"]["tool"] == "db-load":
        log = os.path.join(d, f"seed-{key}.log")
        with open(log, "a") as handle:
            code = subprocess.run(["python3", DB_LOAD, "seed", "--image", key, "--host", host, "--port", str(port),
                                   "--out", out], stdout=handle, stderr=subprocess.STDOUT, timeout=900).returncode
        return {"ok": code == 0, "seed": read_json(out), "error": None if code == 0 else tail(log)}
    if "scrapeTargets" in item["load"] and not start_exporter(d, doc, item):
        return {"ok": False, "error": "metrics exporter did not start: " + tail(os.path.join(d, "exporter.log"))}
    path, want = PROBES[key]
    deadline, last = time.time() + 180, ""
    while time.time() < deadline:
        try:
            if want in get(f"http://{host}:{port}{path}"):
                write_json(out, {"image": key, "probe": path, "atEpochS": round(time.time(), 3)})
                return {"ok": True, "seed": read_json(out)}
            last = f"{path} answered without {want!r}"
        except Exception as err:
            last = str(err)
        time.sleep(3)
    return {"ok": False, "error": last}


def load_command(d, doc, item, host, duration):
    key, load, port = item["key"], item["load"], port_of(doc)
    out = os.path.join(d, f"load-{key}.json")
    if load["tool"] == "db-load":
        return ["python3", DB_LOAD, "load", "--image", key, "--host", host, "--port", str(port),
                "--duration", str(duration), "--out", out]
    return ["k6", "run", "--quiet", f"--summary-export={out}", "-e", f"IMAGE={key}", "-e", f"TARGET=http://{host}:{port}",
            "-e", f"RATE={load['rate']}", "-e", f"PER_S={load.get('perSeconds', 1)}", "-e", f"DURATION_S={duration}",
            HTTP_LOAD]


def driver_load_start(d, key, host, duration):
    doc, item = image(key)
    meta = os.path.join(d, f"load-{key}.meta.json")
    if os.path.exists(meta):
        return {"ok": True, "alreadyStarted": True}
    os.makedirs(d, exist_ok=True)
    write_json(meta, {"image": key, "durationSeconds": int(duration), "startedEpochS": round(time.time(), 3)})
    detach(["python3", os.path.abspath(__file__), "driver-load-run", d, key, host, duration],
           os.path.join(d, f"load-{key}.log"))
    return {"ok": True}


def driver_load_run(d, key, host, duration):
    doc, item = image(key)
    active = os.path.join(d, "exporter.active")
    scrape = "scrapeTargets" in item["load"]
    cpu = subprocess.Popen(["python3", CPU_SAMPLER, os.path.join(d, f"driver-cpu-{key}.csv")])
    code = -1
    try:
        if scrape:
            open(active, "w").close()
        code = subprocess.run(load_command(d, doc, item, host, int(duration)), timeout=int(duration) + 300).returncode
        if scrape:
            write_json(os.path.join(d, f"exporter-{key}.json"),
                       json.loads(get(f"http://127.0.0.1:{doc['exporterPort']}/stats")))
    except Exception as err:
        print(f"load runner error: {err}", flush=True)
        code = code or -1
    finally:
        cpu.send_signal(signal.SIGTERM)
        if scrape:
            if os.path.exists(active):
                os.remove(active)
            try:
                os.killpg(int(tail(os.path.join(d, "exporter.pid"))), signal.SIGTERM)
            except (OSError, ValueError):
                pass
        tmp = os.path.join(d, f"load-{key}.exit.tmp")
        with open(tmp, "w") as handle:
            handle.write(f"{code}\n")
        os.replace(tmp, os.path.join(d, f"load-{key}.exit"))


def driver_load_status(d, key):
    image(key)
    text = tail(os.path.join(d, f"load-{key}.exit")).strip()
    if not text:
        return {"complete": False}
    return {"complete": True, "exitCode": int(text)}


def main(argv):
    cmd, a = (argv[1] if len(argv) > 1 else ""), argv[2:]
    if cmd == "driver-load-run":
        driver_load_run(*a)
        return 0
    table = {
        "node-status": node_status, "node-start": node_start, "node-mark": node_mark,
        "node-controller-status": lambda d: {"status": read_json(os.path.join(d, "status.json"))},
        "list": list_files, "fetch": lambda d, *names: fetch(d, names),
        "driver-info": lambda: {"addresses": subprocess.run(["hostname", "-I"], capture_output=True, text=True).stdout.split()},
        "driver-status": driver_status, "driver-seed": driver_seed,
        "driver-load-start": driver_load_start, "driver-load-status": driver_load_status,
    }
    if cmd not in table:
        print(f"unknown subcommand {cmd!r}", file=sys.stderr)
        return 2
    emit(table[cmd](*a))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
