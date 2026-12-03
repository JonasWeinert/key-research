#!/usr/bin/env python3
# A stand-in for llama-server in tests (tests/model_loading.rs): answers /health and
# /v1/embeddings with a fixed 768-wide vector. Files in FAKE_LLAMA_DIR steer it: start_delay_ms
# (before it listens, as a model loading) and embed_delay_ms (per request); every query
# embedding it answers adds a line to `queries`.
import http.server
import json
import os
import sys
import time

args = sys.argv[1:]
if "--list-devices" in args:
    print("Available devices:")
    sys.exit(0)
port = int(args[args.index("--port") + 1])
control = os.environ["FAKE_LLAMA_DIR"]


def delay(name):
    try:
        with open(os.path.join(control, name)) as f:
            return float(f.read()) / 1000
    except (OSError, ValueError):
        return 0


time.sleep(delay("start_delay_ms"))


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"{}")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        time.sleep(delay("embed_delay_ms"))
        inputs = body["input"]
        if any(text.startswith("task: search result") for text in inputs):
            with open(os.path.join(control, "queries"), "a") as f:
                f.write("q\n")
        data = [{"index": i, "embedding": [1.0] + [0.0] * 767} for i in range(len(inputs))]
        out = json.dumps({"data": data}).encode()
        try:
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
        except OSError:
            pass


http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
