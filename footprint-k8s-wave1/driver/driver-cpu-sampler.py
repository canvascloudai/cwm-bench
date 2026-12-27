#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave1 driver CPU sampler (1 Hz).

Appends "ts,user,nice,system,idle,iowait,irq,softirq,steal" rows from
/proc/stat to the given CSV until SIGTERM. The reducer computes the driver
CPU percentage over the litellm-loaded window; 70% or more invalidates it.
"""
import signal
import sys
import time

running = True


def stop(*_args):
    global running
    running = False


def main():
    out = sys.argv[1]
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    with open(out, "a") as handle:
        if handle.tell() == 0:
            handle.write("ts,user,nice,system,idle,iowait,irq,softirq,steal\n")
        while running:
            with open("/proc/stat") as stat:
                parts = stat.readline().split()
            handle.write(f"{time.time():.3f}," + ",".join(parts[1:9]) + "\n")
            handle.flush()
            time.sleep(1.0)


if __name__ == "__main__":
    main()
