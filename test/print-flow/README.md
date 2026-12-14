# Print-flow check

An end-to-end check of printing against the in-process Fake Printer. It runs in CI as the
`print-flow` job and needs only Docker and Python 3 (no browser, printer or credentials).

```bash
test/print-flow/run.sh        # about 2 minutes, most of it the first image build
```

`run.sh` starts a throwaway Compose project (a new `printle-print-flow-<random>`, port 18081 on
127.0.0.1, empty volumes). Like the Bombadil runner, it uses `test/bombadil/compose.yaml`, so the
Fake Printer is on and the server joins only Compose's internal network. It refuses to continue if
either is not true. It seeds the stack with `test/bombadil/seed.sh` and removes it afterwards.

`check.py` signs in as the seeded USER and admin through the web container, as the browser does,
and checks:

- Copies of 0 or 101, a page past the end and a reversed range are refused with 400, and no job reaches the printer.
- A 5-page upload with copies 3, colour, short-edge duplex and pages `2-4` is held as a 3-page, 3-copy job.
- After release, the Fake Printer's job has `copies=3`, `sides=two-sided-short-edge`,
  `print-color-mode=color` and the user's email, and it received a 3-page PDF.
- The server's stored job file has the SHA-256 the printer received, and its pages are pages 2–4 of
  the source. The generated pages have different widths, so this catches an off-by-one.
- Completing the job on the Fake Printer shows `COMPLETED` in the user's queue.
- An upload with default settings arrives byte for byte as copies 1, one-sided and monochrome.
  Aborting it shows `ABORTED`.

Each run writes `summary.json`, `requests.json` (every API call and response),
`fake-printer.json` (the printer's jobs and IPP events), `delivered-selection.pdf` and the Compose logs
to `PRINT_FLOW_ARTIFACTS`, or to a temporary directory it keeps when the check fails. CI uploads
them as the `print-flow` artifact. Set `PRINT_FLOW_KEEP=1` to leave the stack running for inspection.
