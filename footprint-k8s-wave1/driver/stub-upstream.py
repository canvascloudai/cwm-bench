#!/usr/bin/env python3
"""cwm-bench k8s-footprint-wave1 fixed-response OpenAI-compatible stub upstream.

Runs on the driver VM (systemd unit cwm-footprint-stub) and answers the
LiteLLM pod on the node over the VPC. Every POST /v1/chat/completions waits a
fixed 50 ms (simulated upstream latency) and returns the same chat completion
JSON with a fixed reply of about 512 tokens and fixed usage counts. GET
/v1/models and GET /health return fixed JSON. No external LLM API is called
and no key is needed. Standard library only.

  --port 18080  --delay-ms 50  --log <requests.jsonl>
"""
import argparse
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WORDS = (
    "cloud world model footprint benchmark measures steady memory and cpu use "
    "of a proxy while it forwards deterministic requests to a local stub "
    "upstream that always returns the same fixed reply after a fixed delay"
).split()


def fixed_reply(target_tokens=512):
    words = []
    while len(words) < target_tokens:
        words.extend(WORDS)
    return " ".join(words[:target_tokens])


REPLY = fixed_reply()
REPLY_TOKENS = 512
PROMPT_TOKENS = 16

COMPLETION = {
    "id": "chatcmpl-cwm-footprint-wave1",
    "object": "chat.completion",
    "created": 1767225600,
    "model": "cwm-stub",
    "choices": [{
        "index": 0,
        "message": {"role": "assistant", "content": REPLY},
        "finish_reason": "stop",
    }],
    "usage": {"prompt_tokens": PROMPT_TOKENS, "completion_tokens": REPLY_TOKENS,
              "total_tokens": PROMPT_TOKENS + REPLY_TOKENS},
}
MODELS = {"object": "list", "data": [{"id": "cwm-stub", "object": "model", "created": 1767225600, "owned_by": "cwm-bench"}]}

LOCK = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "cwm-footprint-stub/1"
    delay_s = 0.05
    log_path = None

    def log_message(self, fmt, *args):
        pass

    def _send(self, status, payload):
        body = json.dumps(payload, sort_keys=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _record(self, status, started):
        if not self.log_path:
            return
        row = {"ts": round(time.time(), 3), "method": self.command, "path": self.path,
               "status": status, "elapsedMs": round((time.time() - started) * 1000, 3)}
        with LOCK:
            with open(self.log_path, "a") as handle:
                handle.write(json.dumps(row, sort_keys=True) + "\n")

    def do_GET(self):
        started = time.time()
        path = self.path.split("?", 1)[0]
        if path in ("/health", "/health/liveliness"):
            status, payload = 200, {"status": "ok"}
        elif path == "/v1/models":
            status, payload = 200, MODELS
        else:
            status, payload = 404, {"error": {"message": "not found"}}
        self._send(status, payload)
        self._record(status, started)

    def do_POST(self):
        started = time.time()
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        path = self.path.split("?", 1)[0]
        if path in ("/v1/chat/completions", "/chat/completions"):
            time.sleep(self.delay_s)
            status, payload = 200, COMPLETION
        else:
            status, payload = 404, {"error": {"message": "not found"}}
        self._send(status, payload)
        self._record(status, started)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=18080)
    parser.add_argument("--delay-ms", type=float, default=50.0)
    parser.add_argument("--log", default=None)
    args = parser.parse_args()
    Handler.delay_s = args.delay_ms / 1000.0
    Handler.log_path = args.log
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    print(f"stub upstream listening on {args.host}:{args.port}, delay {args.delay_ms} ms", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
