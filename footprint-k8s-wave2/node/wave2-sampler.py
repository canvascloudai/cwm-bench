#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave2 guest sampler (1 Hz).

Uses the k8s-footprint-wave1 sampler unchanged for every reading. Differences:
  * pods in namespace cwm-fp-<image> are labelled with component <image>;
  * samples and pod polls are written per stage to samples-<stage>.jsonl and
    pods-<stage>.jsonl, and nothing is sampled while the stage file is empty
    (installs, seeding, teardown). This keeps a four-hour run transferable.
"""
import argparse
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wave1  # noqa: E402

base = wave1.wave1("footprint-sampler.py")
for _image in wave1.spec()["images"]:
    base.COMPONENT_PREFIXES.append((wave1.namespace(_image["key"]), _image["key"] + "-", _image["key"]))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--stage-file", required=True)
    p.add_argument("--stop-file", required=True)
    p.add_argument("--interval", type=float, default=1.0)
    a = p.parse_args()
    sampler = base.Sampler()
    current, samples, pods = None, None, None
    next_tick = time.time()
    while not os.path.exists(a.stop_file):
        stage = (base.read(a.stage_file) or "").strip()
        if stage != current:
            for handle in (samples, pods):
                if handle:
                    handle.close()
            samples = pods = None
            current = stage
            if stage:
                samples = open(os.path.join(a.out, f"samples-{stage}.jsonl"), "a")
                pods = open(os.path.join(a.out, f"pods-{stage}.jsonl"), "a")
                sampler.last_refresh = 0.0
        if stage:
            row, refreshed = sampler.sample(stage)
            samples.write(json.dumps(row, sort_keys=True) + "\n")
            samples.flush()
            if refreshed:
                pods.write(json.dumps({"ts": row["ts"], "stage": stage, "pods": sampler.pods,
                                       "kubectlTop": base.kubectl_top()}, sort_keys=True) + "\n")
                pods.flush()
        next_tick = max(next_tick + a.interval, time.time() - a.interval)
        time.sleep(max(0.0, next_tick - time.time()))


if __name__ == "__main__":
    main()
