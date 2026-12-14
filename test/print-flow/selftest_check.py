#!/usr/bin/env python3
"""Self-test for check.py's safety guards, against an in-process fixture API on 127.0.0.1.

Usage: selftest_check.py [path/to/check.py]

No Docker, printer or network beyond loopback. Each case says how far check.py may get:
a wrong print target must stop it before any upload, and an early or duplicate dispatch
must stop it right after the release that caused it.
"""
import http.server, json, os, subprocess, sys, tempfile, threading

CHECK = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "check.py"))
PATH = "/api/fake-printer/ipp/selftest-token"
SIMULATOR = "ipp://server:8080" + PATH
BAD = (b'name="copies"\r\n\r\n0\r\n', b'name="copies"\r\n\r\n101\r\n', b'name="pages"\r\n\r\n9\r\n', b'name="pages"\r\n\r\n3-2\r\n')


def serve(printers, jobs_on_upload=0, jobs_on_release=1):
    state = {"jobs": [], "calls": []}

    def add_jobs(n):
        for _ in range(n):
            state["jobs"].append({"id": len(state["jobs"]) + 1, "attributes": [], "document": None})

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args): pass

        def reply(self, status, body=None):
            data = json.dumps(body).encode() if body is not None else b""
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path == "/api/auth/csrf": return self.reply(200, {"token": "t"})
            if self.path == "/api/admin/fake-printer":
                return self.reply(200, {"enabled": True, "path": PATH, "jobs": list(reversed(state["jobs"])), "events": []})
            if self.path == "/api/printers": return self.reply(200, printers)
            self.reply(404, {})

        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            state["calls"].append(self.path.split("?")[0])
            if self.path == "/api/auth/login": return self.reply(200, {})
            if self.path == "/api/jobs":
                if any(marker in body for marker in BAD): return self.reply(400, {"message": "bad"})
                add_jobs(jobs_on_upload)
                return self.reply(201, {"id": "job-1", "status": "HELD", "pages": 3, "copies": 3, "pageRange": "2-4",
                                        "colorMode": "COLOR", "duplexMode": "TWO_SIDED_SHORT_EDGE"})
            if self.path.startswith("/api/jobs/job-1/release"):
                add_jobs(jobs_on_release)
                return self.reply(200, {"ippJobId": len(state["jobs"]), "printerId": printers[0]["id"], "ippUri": printers[0]["ippUri"]})
            self.reply(404, {})

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, state


def run_case(name, printers, expect_failure, expect_calls, **behaviour):
    server, state = serve(printers, **behaviour)
    try:
        with tempfile.TemporaryDirectory() as artifacts:
            env = dict(os.environ, PRINTLE_BOOTSTRAP_ADMIN_EMAIL="a@test", PRINTLE_BOOTSTRAP_ADMIN_PASSWORD="a",
                       BOMBADIL_USER_EMAIL="u@test", BOMBADIL_USER_PASSWORD="u")
            env.pop("PRINT_FLOW_JOB_DIR_CMD", None)
            result = subprocess.run([sys.executable, "-I", CHECK, "http://127.0.0.1:%d" % server.server_port, artifacts],
                                    env=env, capture_output=True, text=True, timeout=60)
            with open(os.path.join(artifacts, "summary.json")) as f: failure = json.load(f).get("failure", "")
    finally:
        server.shutdown()
    uploads = state["calls"].count("/api/jobs")
    releases = sum(call.endswith("/release") for call in state["calls"])
    ok = result.returncode != 0 and expect_failure in failure and (uploads, releases) == expect_calls
    print("%s  %s (uploads=%d, releases=%d): %s" % ("ok  " if ok else "FAIL", name, uploads, releases, failure or "passed"))
    return ok


fake = {"id": "p1", "name": "Fake Printer", "ippUri": SIMULATOR}
cases = [
    # Same display name, different device: stop before uploading anything.
    ("printer named Fake Printer at another URI", [dict(fake, ippUri="ipp://192.0.2.10:631/ipp/print")],
     "the only printer must be the Fake Printer", (0, 0), {}),
    ("simulator plus another printer", [fake, {"id": "p2", "name": "Office", "ippUri": "ipp://192.0.2.10:631/ipp/print"}],
     "the only printer must be the Fake Printer", (0, 0), {}),
    # Control: the right target gets as far as release (the fixture has no IPP details, so it fails after that).
    ("correct simulator URI reaches release", [fake], "IPP job attributes differ", (5, 1), {}),
    ("held upload already dispatched a job", [fake], "received a job before release", (5, 0), {"jobs_on_upload": 1}),
    ("release dispatched two jobs", [fake], "release did not send exactly one job", (5, 1), {"jobs_on_release": 2}),
]
results = [run_case(name, printers, failure, calls, **behaviour) for name, printers, failure, calls, behaviour in cases]
sys.exit(0 if all(results) else 1)
