#!/usr/bin/env python3
"""End-to-end print-flow check against a seeded, isolated printLe stack.

Usage: check.py <base-url> <artifact-dir>

Talks to printLe the way the web app does (session cookie + CSRF header, through the
web container's /api proxy) and reads back what the in-process Fake Printer received.
Needs the accounts and Fake Printer that test/bombadil/seed.sh creates. Only talks to
http://127.0.0.1:<port> or http://localhost:<port>. Standard library only.

Environment:
  PRINTLE_BOOTSTRAP_ADMIN_EMAIL / _PASSWORD   admin account (reads the Fake Printer)
  BOMBADIL_USER_EMAIL / _PASSWORD             USER account that prints
  PRINT_FLOW_JOB_DIR_CMD                      optional: a command (JSON list) that prints a tar of the
                                              server's job storage on stdout; enables the stored-file check
"""
import hashlib, http.cookiejar, io, json, os, re, subprocess, sys, tarfile, time, urllib.error, urllib.parse, urllib.request, uuid, zlib

TIMEOUT = 30          # seconds per HTTP request
SETTLE = 60           # seconds to wait for the server's job poller to pick up a Fake Printer state change
SOURCE_PAGES = 5


def pdf(pages):
    """A small, deterministic PDF. Page n (1-based) has MediaBox width 200+n, so a selection can be identified."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>",
               "<< /Type /Pages /Kids [%s] /Count %d >>" % (" ".join("%d 0 R" % (3 + i) for i in range(pages)), pages)]
    objects += ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d 300] >>" % (201 + i) for i in range(pages)]
    out, offsets = io.BytesIO(), []
    out.write(b"%PDF-1.4\n")
    for number, body in enumerate(objects, 1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n%s\nendobj\n" % (number, body.encode()))
    xref = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    for offset in offsets: out.write(b"%010d 00000 n \n" % offset)
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref))
    return out.getvalue()


def page_widths(document):
    """MediaBox widths of the pages in a PDF, looking inside Flate-compressed object streams too."""
    texts = [document]
    for match in re.finditer(rb"stream\r?\n(.*?)endstream", document, re.S):
        try: texts.append(zlib.decompress(match.group(1)))
        except zlib.error: pass
    widths = []
    for text in texts:
        for page in re.finditer(rb"/Type\s*/Page(?![a-zA-Z]).*?/MediaBox\s*\[\s*[\d.]+\s+[\d.]+\s+([\d.]+)", text, re.S):
            widths.append(int(float(page.group(1))))
    return sorted(widths)


class Session:
    def __init__(self, base, log, name):
        self.base, self.log, self.name = base, log, name
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, method, path, body=None, content_type=None, expect=(200,)):
        headers = {"Accept": "application/json"}
        if method != "GET":
            headers["X-XSRF-TOKEN"] = self.call("GET", "/api/auth/csrf")["token"]
        if content_type: headers["Content-Type"] = content_type
        request = urllib.request.Request(self.base + path, data=body, method=method, headers=headers)
        try:
            with self.opener.open(request, timeout=TIMEOUT) as response: status, raw = response.status, response.read()
        except urllib.error.HTTPError as error: status, raw = error.code, error.read()
        text = raw.decode("utf-8", "replace")
        try: data = json.loads(text) if text else None
        except ValueError: data = text[:500]
        if path != "/api/auth/csrf":
            self.log.append({"as": self.name, "method": method, "path": path, "status": status,
                             "response": data if path != "/api/admin/fake-printer" else "(see fake-printer.json)"})
        if status not in expect: raise Failure("%s %s as %s returned %d, expected %s: %s" % (method, path, self.name, status, expect, text[:300]))
        return data

    def login(self, email, password):
        self.call("POST", "/api/auth/login", urllib.parse.urlencode({"email": email, "password": password}).encode(),
                  "application/x-www-form-urlencoded")
        return self

    def upload(self, filename, document, expect=(201,), **fields):
        boundary = uuid.uuid4().hex
        parts = [b'--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (boundary.encode(), k.encode(), str(v).encode())
                 for k, v in fields.items()]
        parts.append(b'--%s\r\nContent-Disposition: form-data; name="file"; filename="%s"\r\nContent-Type: application/pdf\r\n\r\n'
                     % (boundary.encode(), filename.encode()) + document + b"\r\n--%s--\r\n" % boundary.encode())
        return self.call("POST", "/api/jobs", b"".join(parts), "multipart/form-data; boundary=" + boundary, expect)


class Failure(Exception): pass


def check(condition, message, **evidence):
    if not condition:
        raise Failure(message + (": " + json.dumps(evidence, default=str) if evidence else ""))


def attribute(job, name):
    values = [a["value"] for a in job["attributes"] if a["name"] == name]
    return values[0] if len(values) == 1 else values or None


def main():
    base, artifacts = sys.argv[1].rstrip("/"), sys.argv[2]
    if not re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d+", base):
        sys.exit("check.py only talks to a local instance (http://127.0.0.1:PORT)")
    os.makedirs(artifacts, exist_ok=True)
    log, results = [], []
    summary = {"base": base, "passed": False, "checks": results}
    admin = Session(base, log, "admin")
    user = Session(base, log, "user")
    source = pdf(SOURCE_PAGES)
    fake = None

    def step(name):
        results.append(name); print("ok  ", name, flush=True)

    def fake_job(remote_id):
        nonlocal fake
        fake = admin.call("GET", "/api/admin/fake-printer")
        found = [j for j in fake["jobs"] if j["id"] == remote_id]
        check(len(found) == 1, "Fake Printer has no job %s" % remote_id, jobs=[j["id"] for j in fake["jobs"]])
        return found[0]

    def wait_for(job_id, status):
        deadline = time.monotonic() + SETTLE
        while True:
            job = next(j for j in user.call("GET", "/api/jobs") if j["id"] == job_id)
            if job["status"] == status: return job
            check(time.monotonic() < deadline, "job %s did not reach %s within %ds" % (job_id, status, SETTLE), last=job["status"])
            time.sleep(1)

    try:
        admin.login(os.environ["PRINTLE_BOOTSTRAP_ADMIN_EMAIL"], os.environ["PRINTLE_BOOTSTRAP_ADMIN_PASSWORD"])
        user_email = os.environ["BOMBADIL_USER_EMAIL"]
        user.login(user_email, os.environ["BOMBADIL_USER_PASSWORD"])
        check(admin.call("GET", "/api/admin/fake-printer")["enabled"] is True, "Fake Printer is not enabled")
        printers = user.call("GET", "/api/printers")
        fakes = [p for p in printers if p["name"] == "Fake Printer"]
        check(len(fakes) == 1, "expected exactly one Fake Printer", printers=[p["name"] for p in printers])
        printer = fakes[0]["id"]
        before = len(admin.call("GET", "/api/admin/fake-printer")["jobs"])
        step("signed in; Fake Printer %s registered" % printer)

        # 1. Invalid settings are refused at upload and never reach the printer.
        for fields in ({"copies": 0}, {"copies": 101}, {"pages": "9"}, {"pages": "3-2"}):
            user.upload("bad.pdf", source, expect=(400,), **fields)
        check(len(admin.call("GET", "/api/admin/fake-printer")["jobs"]) == before, "a rejected upload reached the Fake Printer")
        step("copies 0/101 and pages 9/3-2 rejected with 400; nothing queued")

        # 2. Copies, colour, duplex and a page range reach the queued IPP job and the delivered document.
        held = user.upload("print-flow-selected.pdf", source, copies=3, colorMode="COLOR", duplexMode="TWO_SIDED_SHORT_EDGE", pages="2-4")
        check(held["status"] == "HELD" and held["pages"] == 3 and held["copies"] == 3 and held["pageRange"] == "2-4"
              and held["colorMode"] == "COLOR" and held["duplexMode"] == "TWO_SIDED_SHORT_EDGE", "held job does not match the request", job=held)
        step("upload held: 3 of 5 pages, 3 copies, colour, short-edge duplex")
        released = user.call("POST", "/api/jobs/%s/release?printerId=%s" % (held["id"], printer))
        check(isinstance(released.get("ippJobId"), int) and released["printerId"] == printer, "release did not submit to the Fake Printer", job=released)
        remote = fake_job(released["ippJobId"])
        expected = {"copies": 3, "sides": "two-sided-short-edge", "print-color-mode": "color",
                    "requesting-user-name": user_email, "document-format": "application/pdf"}
        actual = {name: attribute(remote, name) for name in expected}
        check(actual == expected, "IPP job attributes differ", expected=expected, actual=actual)
        check(remote["document"] and remote["document"]["pages"] == 3, "delivered document is not the 3-page selection", document=remote["document"])
        step("Fake Printer job %d: copies=3, sides=two-sided-short-edge, print-color-mode=color, 3-page PDF" % remote["id"])

        stored_cmd = os.environ.get("PRINT_FLOW_JOB_DIR_CMD")
        if stored_cmd:
            # The job file on the server is the one the printer received, and it holds pages 2-4 of the source.
            archive = subprocess.run(json.loads(stored_cmd), check=True, capture_output=True, timeout=60).stdout
            matches = []
            with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
                for member in tar.getmembers():
                    if member.isfile():
                        data = tar.extractfile(member).read()
                        if hashlib.sha256(data).hexdigest() == remote["document"]["sha256"]: matches.append(data)
            check(len(matches) == 1, "no stored job file has the SHA-256 the Fake Printer received", sha256=remote["document"]["sha256"])
            with open(os.path.join(artifacts, "delivered-selection.pdf"), "wb") as f: f.write(matches[0])
            widths = page_widths(matches[0])
            check(widths == [202, 203, 204], "delivered pages are not 2-4 of the source", widths=widths)
            step("delivered PDF (sha256 %s…) is pages 2, 3, 4 of the source" % remote["document"]["sha256"][:12])

        admin.call("PUT", "/api/admin/fake-printer/jobs/%d" % remote["id"], b'{"state":"completed"}', "application/json", expect=(204,))
        done = wait_for(held["id"], "COMPLETED")
        check(done["completedAt"], "completed job has no completion time", job=done)
        step("Fake Printer completion reaches the user's queue as COMPLETED")

        # 3. Defaults: one copy, monochrome, one-sided, all pages; a printer failure shows as ABORTED.
        plain = user.upload("print-flow-defaults.pdf", source)
        check(plain["status"] == "HELD" and plain["pages"] == SOURCE_PAGES and plain["copies"] == 1, "default upload is wrong", job=plain)
        released = user.call("POST", "/api/jobs/%s/release?printerId=%s" % (plain["id"], printer))
        remote = fake_job(released["ippJobId"])
        expected = {"copies": 1, "sides": "one-sided", "print-color-mode": "monochrome", "requesting-user-name": user_email}
        actual = {name: attribute(remote, name) for name in expected}
        check(actual == expected, "default IPP job attributes differ", expected=expected, actual=actual)
        check(remote["document"]["pages"] == SOURCE_PAGES and remote["document"]["bytes"] == len(source)
              and remote["document"]["sha256"] == hashlib.sha256(source).hexdigest(), "unselected upload was not delivered byte-for-byte",
              document=remote["document"])
        step("defaults: copies=1, one-sided, monochrome, original 5-page PDF delivered byte-for-byte")
        admin.call("PUT", "/api/admin/fake-printer/jobs/%d" % remote["id"], b'{"state":"aborted"}', "application/json", expect=(204,))
        wait_for(plain["id"], "ABORTED")
        step("Fake Printer abort reaches the user's queue as ABORTED")
        summary["passed"] = True
    except Failure as failure:
        summary["failure"] = str(failure)
        print("FAIL", failure, file=sys.stderr)
    finally:
        try: fake = admin.call("GET", "/api/admin/fake-printer")
        except Exception as error: summary.setdefault("notes", []).append("could not read Fake Printer: %s" % error)
        with open(os.path.join(artifacts, "fake-printer.json"), "w") as f: json.dump(fake, f, indent=2)
        with open(os.path.join(artifacts, "requests.json"), "w") as f: json.dump(log, f, indent=2)
        with open(os.path.join(artifacts, "summary.json"), "w") as f: json.dump(summary, f, indent=2)
    sys.exit(0 if summary["passed"] else 1)


if __name__ == "__main__":
    main()
