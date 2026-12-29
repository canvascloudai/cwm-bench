#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave2 synthetic Prometheus exporter (driver VM, TCP 18080).

Standard library only. Serves /metrics/<target> for a fixed set of targets.
While the --active-file does not exist each target exposes one gauge
(cwm_bench_up). Once it exists each target exposes --series deterministic
series (half counters, half gauges) whose values change with time, so
Prometheus ingests a fixed number of active series only during the loaded
stage. /stats returns scrape counts as JSON.
"""
import argparse
import json
import math
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOCK = threading.Lock()
STATS = {"idleScrapes": 0, "activeScrapes": 0, "activeTargets": set()}


def exposition(target, series, tick):
    lines = ["# TYPE cwm_bench_up gauge", "cwm_bench_up 1"]
    if series:
        half = series // 2
        lines.append("# TYPE cwm_bench_requests_total counter")
        lines += [f'cwm_bench_requests_total{{route="r{i}"}} {tick * (i % 7 + 1)}' for i in range(half)]
        lines.append("# TYPE cwm_bench_value gauge")
        lines += [f'cwm_bench_value{{route="r{i}"}} {50 + 40 * math.sin((tick + i) / 30.0):.3f}'
                  for i in range(series - half)]
    return ("\n".join(lines) + "\n").encode()


def make_handler(active_file, series):
    start = time.time()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def reply(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                return self.reply(200, b"ok\n", "text/plain")
            if self.path == "/stats":
                with LOCK:
                    doc = dict(STATS, activeTargets=len(STATS["activeTargets"]), seriesPerTarget=series)
                return self.reply(200, json.dumps(doc).encode(), "application/json")
            if self.path.startswith("/metrics/"):
                target = self.path[len("/metrics/"):]
                active = os.path.exists(active_file)
                with LOCK:
                    STATS["activeScrapes" if active else "idleScrapes"] += 1
                    if active:
                        STATS["activeTargets"].add(target)
                body = exposition(target, series if active else 0, int(time.time() - start))
                return self.reply(200, body, "text/plain; version=0.0.4; charset=utf-8")
            return self.reply(404, b"not found\n", "text/plain")

    return Handler


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=18080)
    p.add_argument("--active-file", required=True)
    p.add_argument("--series", type=int, default=500)
    a = p.parse_args()
    ThreadingHTTPServer(("0.0.0.0", a.port), make_handler(a.active_file, a.series)).serve_forever()


if __name__ == "__main__":
    main()
