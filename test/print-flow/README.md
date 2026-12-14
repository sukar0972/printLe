# Print-flow check

An end-to-end check of printing against the in-process Fake Printer. It runs in CI as the
`print-flow` job and needs only Docker and Python 3 (no browser, printer or credentials).

```bash
test/print-flow/run.sh        # about 2 minutes, most of it the first image build
```

`run.sh` starts a throwaway Compose project (a new `printle-print-flow-<random>`, port 18081 on
127.0.0.1, empty volumes). Like the Bombadil runner, it uses `test/bombadil/compose.yaml`, so the
Fake Printer is on and the server joins only Compose's internal network. Before seeding, it checks that
the Fake Printer is on, that the server is on at least one network and all of them are internal, and
that the port it uses belongs to this project's web container. It stops if any Docker query fails.
It seeds the stack with `test/bombadil/seed.sh` and removes it afterwards; a failed removal fails the run.

`check.py` signs in as the seeded USER and admin through the web container, as the browser does,
and checks:

- The only registered printer is the Fake Printer, at exactly `ipp://server:8080` plus the simulator's
  secret path. Otherwise nothing is uploaded.
- Copies of 0 or 101, a page past the end and a reversed range are refused with 400, and no job reaches the printer.
- A 5-page upload with copies 3, colour, short-edge duplex and pages `2-4` is held as a 3-page, 3-copy job.
- The Fake Printer receives nothing while the job is held, and exactly one job per release.
- After release, the Fake Printer's job has `copies=3`, `sides=two-sided-short-edge`,
  `print-color-mode=color` and the user's email, and it received a 3-page PDF.
- The server's stored job file has the SHA-256 the printer received, and its pages are pages 2–4 of
  the source, in that order. The generated pages have different widths, so this catches an off-by-one.
- Completing the job on the Fake Printer shows `COMPLETED` in the user's queue.
- An upload with default settings arrives byte for byte as copies 1, one-sided and monochrome.
  Aborting it shows `ABORTED`.

Each run writes `summary.json`, `requests.json` (every API call and response),
`fake-printer.json` (the printer's jobs and IPP events), `delivered-selection.pdf` and the Compose logs
to `PRINT_FLOW_ARTIFACTS`, or to a temporary directory it keeps when the check fails. CI uploads
them as the `print-flow` artifact. Set `PRINT_FLOW_KEEP=1` to leave the stack running for inspection.

`test/print-flow/selftest.sh` takes a few seconds and needs no Docker daemon. It runs `run.sh` against a
stub `docker` in which each query fails or returns nothing in turn, or the web port belongs to something
else. It also runs `check.py` against a fixture API on 127.0.0.1 where the printer has the right name but
the wrong URI, an extra printer is registered, a held job is sent early, or a release sends two jobs.
Each case must stop at the right point. CI runs it before `run.sh`.
