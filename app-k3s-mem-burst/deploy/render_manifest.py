#!/usr/bin/env python3
"""Render the k3s-mem-burst Kubernetes objects from app-k3s-mem-burst/workload.json.

Used by the K3s node startup script (terraform/gcp-k3s) at the pinned commit.
Prints one Kubernetes List as JSON on stdout. Refuses a workload file whose
status is not "frozen" or that still has a null value. Standard library only.

Deploys into namespace cwm-k3s-burst / deployment k3s-burst so the shared
guest sampler and remote helper operate unchanged. Launches Node with
--expose-gc so freed job buffers return cleanly to Linux between rungs.

Usage: render_manifest.py --workload workload.json --git-sha <sha> --src-dir <app-k3s-mem-burst>
"""
import argparse
import json
import pathlib
import re
import sys

NAMESPACE = "cwm-k3s-burst"
APP = "k3s-burst"
JOB_KEYS = ["PLAN_NODES", "JOB_MEM_MIB", "JOB_CPU_ROUNDS", "JOB_WAIT_S",
            "JOB_APPLY_MEM_MIB", "JOB_APPLY_CPU_ROUNDS", "JOB_CONCURRENCY", "QUEUE_LIMIT"]


def nulls(obj, prefix=""):
    out = []
    if isinstance(obj, dict):
        for key, value in obj.items():
            out += nulls(value, f"{prefix}{key}.")
    elif obj is None:
        out.append(prefix.rstrip("."))
    return out


def probe(spec, path):
    return {
        "httpGet": {"path": path, "port": 8080},
        "periodSeconds": spec["periodS"],
        "timeoutSeconds": spec["timeoutS"],
        "failureThreshold": spec["failureThreshold"],
    }


def render(doc, git_sha, src_dir):
    if doc.get("status") != "frozen":
        raise SystemExit("WORKLOAD_CONSTANTS_PENDING: workload.json status is not frozen")
    missing = nulls({k: doc.get(k) for k in ("job", "pod", "probe")})
    if missing:
        raise SystemExit("WORKLOAD_CONSTANTS_PENDING: null values: " + ", ".join(missing))
    if not re.fullmatch(r"[0-9a-fA-F]{40}", git_sha or ""):
        raise SystemExit("git sha must be a full 40-hex commit")
    pod = doc["pod"]
    resources = {
        "requests": {"memory": f"{pod['memoryRequestMiB']}Mi", "cpu": f"{pod['cpuRequestMilli']}m"},
        "limits": {"memory": f"{pod['memoryLimitMiB']}Mi"},
    }
    if pod["cpuLimitMilli"] > 0:
        resources["limits"]["cpu"] = f"{pod['cpuLimitMilli']}m"
    src = pathlib.Path(src_dir)
    env = [{"name": k, "value": str(doc["job"][k])} for k in JOB_KEYS]
    env += [{"name": "GIT_SHA", "value": git_sha.lower()}, {"name": "PORT", "value": "8080"}]
    labels = {"app": APP, "project": "cwm-bench"}
    container = {
        "name": APP,
        "image": doc["containerImage"],
        "imagePullPolicy": "IfNotPresent",
        "command": ["node", "--expose-gc", "/app/src/server.js"],
        "env": env,
        "ports": [{"containerPort": 8080, "name": "http"}],
        "resources": resources,
        "readinessProbe": probe(pod["readiness"], "/healthz"),
        "livenessProbe": probe(pod["liveness"], "/healthz"),
        "volumeMounts": [{"name": "src", "mountPath": "/app/src", "readOnly": True}],
    }
    items = [
        {"apiVersion": "v1", "kind": "Namespace", "metadata": {"name": NAMESPACE, "labels": labels}},
        {"apiVersion": "v1", "kind": "ConfigMap",
         "metadata": {"name": f"{APP}-src", "namespace": NAMESPACE, "labels": labels},
         "data": {"server.js": (src / "src" / "server.js").read_text()}},
        {"apiVersion": "apps/v1", "kind": "Deployment",
         "metadata": {"name": APP, "namespace": NAMESPACE, "labels": labels,
                      "annotations": {"cwm-bench/git-sha": git_sha.lower()}},
         "spec": {"replicas": 1, "selector": {"matchLabels": {"app": APP}},
                  "strategy": {"type": "Recreate"},
                  "template": {"metadata": {"labels": labels,
                                            "annotations": {"cwm-bench/git-sha": git_sha.lower()}},
                               "spec": {"containers": [container],
                                        "volumes": [{"name": "src", "configMap": {"name": f"{APP}-src"}}]}}}},
        {"apiVersion": "v1", "kind": "Service",
         "metadata": {"name": APP, "namespace": NAMESPACE, "labels": labels},
         "spec": {"selector": {"app": APP}, "ports": [{"name": "http", "port": 80, "targetPort": 8080}]}},
        {"apiVersion": "networking.k8s.io/v1", "kind": "Ingress",
         "metadata": {"name": APP, "namespace": NAMESPACE, "labels": labels},
         "spec": {"ingressClassName": "traefik",
                  "rules": [{"http": {"paths": [{"path": "/", "pathType": "Prefix",
                                                 "backend": {"service": {"name": APP, "port": {"number": 80}}}}]}}]}},
    ]
    return {"apiVersion": "v1", "kind": "List", "items": items}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--workload", required=True)
    parser.add_argument("--git-sha", required=True)
    parser.add_argument("--src-dir", required=True)
    args = parser.parse_args()
    doc = json.loads(pathlib.Path(args.workload).read_text())
    json.dump(render(doc, args.git_sha, args.src_dir), sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
