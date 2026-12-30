#!/usr/bin/env python3
"""cwm-bench k8s-footprint-litellm-refresh remote helper (sent over IAP SSH by the adapter).

Same subcommands as the k8s-footprint-wave1 helper, except node-start, which
also takes the LiteLLM version, index digest and amd64 digest and starts the
refresh controller (footprint-k8s-litellm-refresh/node/refresh-controller.py).
The driver subcommands use the unchanged wave 1 stub, k6 script and CPU sampler.


Subcommands (each prints one JSON document between markers):
  node-status                         bare-OS marker, K3s absence, controller status
  node-start <dir> <driver-ip> <settle> <window> <warmup> <version> <index> <amd64>
                                      start the refresh controller detached (sudo)
  node-controller-status <dir>        controller status.json
  node-load-started <dir>             create the load-started marker
  node-fetch <dir>                    node raw files (gzip + base64)
  driver-info                         driver internal IPv4
  driver-status                       driver bootstrap state (read-only)
  driver-stub-start <dir>             start the fixed-response stub upstream
  driver-load-start <dir> <node-ip> <rate> <warmup> <window>
                                      start driver CPU sampler and k6 detached
  driver-load-status <dir>            k6 completion and exit code
  driver-fetch <dir>                  driver raw files (gzip + base64)
Standard library only.
"""
import base64
import gzip
import json
import os
import subprocess
import sys
import time

SRC = "/opt/cwm-bench-src/footprint-k8s-wave1"
REFRESH_CONTROLLER = "/opt/cwm-bench-src/footprint-k8s-litellm-refresh/node/refresh-controller.py"
NODE_FILES = ("status.json", "stages.json", "samples.jsonl", "pods.jsonl", "kernel.log",
              "controller.log", "sampler.log", "litellm.rendered.yaml", "litellm.template.rendered.yaml")
DRIVER_FILES = ("driver-cpu.csv", "k6-summary.json", "k6-exit.code", "stub-requests.jsonl",
                "stub.log", "k6.log", "load-started-at")


def emit(payload):
    print("---K3S_JSON---")
    print(json.dumps(payload, sort_keys=True))
    print("---END_K3S_JSON---")


def b64gz(data):
    return base64.b64encode(gzip.compress(data, mtime=0)).decode()


def read_json(path):
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def sudo(args):
    return ["sudo", "-n", *args]


def node_status():
    ready = read_json("/opt/cwm-k3s/FOOTPRINT_READY.json")
    return {
        "footprintReady": ready,
        "k3sBinaryPresent": os.path.exists("/usr/local/bin/k3s"),
        "k3sUnitPresent": os.path.exists("/etc/systemd/system/k3s.service"),
        "controllerPresent": os.path.exists(REFRESH_CONTROLLER)
        and os.path.exists(os.path.join(SRC, "node", "footprint-controller.py")),
        "cgroupV2": os.path.exists("/sys/fs/cgroup/cgroup.controllers"),
    }


def node_start(directory, driver_ip, settle, window, warmup, version, index_digest, amd64_digest):
    if os.path.exists(directory):
        return {"ok": False, "error": "footprint directory exists; refusing to reuse an apply"}
    if not os.path.exists(REFRESH_CONTROLLER):
        return {"ok": False, "error": "refresh controller missing from the pinned checkout"}
    subprocess.run(sudo(["install", "-d", "-m", "0777", directory]), check=True)
    log = open(os.path.join("/tmp", "cwm-footprint-refresh-controller.out"), "a")
    cmd = sudo(["nohup", "setsid", "python3", REFRESH_CONTROLLER,
                "--out", directory, "--driver-ip", driver_ip, "--settle", settle,
                "--window", window, "--warmup", warmup,
                "--litellm-version", version, "--litellm-index-digest", index_digest,
                "--litellm-amd64-digest", amd64_digest])
    proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    time.sleep(2)
    return {"ok": True, "pid": proc.pid, "status": read_json(os.path.join(directory, "status.json")),
            "litellm": {"version": version, "indexDigest": index_digest, "amd64Digest": amd64_digest}}


def node_load_started(directory):
    subprocess.run(sudo(["touch", os.path.join(directory, "load-started")]), check=True)
    return {"ok": True}


def fetch(directory, names):
    files = {}
    for name in names:
        path = os.path.join(directory, name)
        data = None
        for reader in (["cat", path], sudo(["cat", path])):
            result = subprocess.run(reader, capture_output=True)
            if result.returncode == 0:
                data = result.stdout
                break
        if data is not None:
            files[name] = b64gz(data)
    return {"files": files}


def driver_info():
    out = subprocess.run(["hostname", "-I"], capture_output=True, text=True).stdout.split()
    return {"addresses": out}


def driver_status():
    """Driver bootstrap state, read-only.

    terraform/gcp-k3s/userdata/driver.sh.tftpl checks out the pinned commit into
    /opt/cwm-bench-src, then creates /opt/cwm-bench/results/raw (mode 1777) and
    writes /opt/cwm-bench/TARGET.env near the end. The adapter, as the non-root
    SSH user, creates results/raw/<campaign>/<run> itself when it starts the stub.
    """
    raw = "/opt/cwm-bench/results/raw"
    sha = None
    try:
        with open("/opt/cwm-bench/TARGET.env") as handle:
            for line in handle:
                line = line.strip()
                if line.startswith("export CWM_MEASUREMENT_SHA="):
                    sha = line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    raw_present = os.path.isdir(raw)
    return {
        "optCwmBenchPresent": os.path.isdir("/opt/cwm-bench"),
        "resultsRawPresent": raw_present,
        "resultsRawWritable": raw_present and os.access(raw, os.W_OK | os.X_OK),
        "stubPresent": os.path.exists(os.path.join(SRC, "driver", "stub-upstream.py")),
        "k6Present": os.path.exists("/usr/local/bin/k6"),
        "targetEnvPresent": os.path.exists("/opt/cwm-bench/TARGET.env"),
        "measurementSha": sha,
    }


NODE_IP = None


def driver_stub_start(directory):
    os.makedirs(directory, exist_ok=True)
    if subprocess.run(["pgrep", "-f", "stub-upstream.py"], capture_output=True).returncode == 0:
        return {"ok": True, "alreadyRunning": True}
    log = open(os.path.join(directory, "stub.log"), "a")
    subprocess.Popen(["nohup", "setsid", "python3", os.path.join(SRC, "driver", "stub-upstream.py"),
                      "--port", "18080", "--delay-ms", "50", "--log", os.path.join(directory, "stub-requests.jsonl")],
                     stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    time.sleep(2)
    probe = subprocess.run(["curl", "-fsS", "--max-time", "5", "http://127.0.0.1:18080/health"],
                           capture_output=True, text=True)
    return {"ok": probe.returncode == 0, "health": probe.stdout.strip()}


def driver_load_start(directory, node_ip, rate, warmup, window):
    os.makedirs(directory, exist_ok=True)
    with open(os.path.join(directory, "load-started-at"), "w") as handle:
        handle.write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) + "\n")
    cpu_log = open(os.path.join(directory, "driver-cpu.log"), "a")
    cpu = subprocess.Popen(["python3", os.path.join(SRC, "driver", "driver-cpu-sampler.py"),
                            os.path.join(directory, "driver-cpu.csv")],
                           stdout=cpu_log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    runner = "\n".join([
        "set +e",
        f"k6 run --summary-export={directory}/k6-summary.json -e TARGET=http://{node_ip} -e RATE={rate} "
        f"-e WARMUP_S={warmup} -e WINDOW_S={window} {SRC}/driver/litellm-loaded.js > {directory}/k6.log 2>&1",
        "K6_EXIT=$?",
        f"kill {cpu.pid} 2>/dev/null",
        f"printf '%s\\n' \"$K6_EXIT\" > {directory}/k6-exit.code",
    ])
    subprocess.Popen(["nohup", "setsid", "sh", "-c", runner], stdout=subprocess.DEVNULL,
                     stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    return {"ok": True, "cpuPid": cpu.pid}


def driver_load_status(directory):
    path = os.path.join(directory, "k6-exit.code")
    if os.path.exists(path):
        with open(path) as handle:
            return {"complete": True, "exitCode": int(handle.read().strip() or "-1")}
    return {"complete": False}


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "node-status":
        emit(node_status())
    elif cmd == "node-start":
        emit(node_start(argv[2], argv[3], argv[4], argv[5], argv[6], argv[7], argv[8], argv[9]))
    elif cmd == "node-controller-status":
        emit({"status": read_json(os.path.join(argv[2], "status.json"))})
    elif cmd == "node-load-started":
        emit(node_load_started(argv[2]))
    elif cmd == "node-fetch":
        emit(fetch(argv[2], NODE_FILES))
    elif cmd == "driver-info":
        emit(driver_info())
    elif cmd == "driver-status":
        emit(driver_status())
    elif cmd == "driver-stub-start":
        emit(driver_stub_start(argv[2]))
    elif cmd == "driver-load-start":
        emit(driver_load_start(argv[2], argv[3], argv[4], argv[5], argv[6]))
    elif cmd == "driver-load-status":
        emit(driver_load_status(argv[2]))
    elif cmd == "driver-fetch":
        emit(fetch(argv[2], DRIVER_FILES))
    else:
        print(f"unknown subcommand {cmd!r}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
