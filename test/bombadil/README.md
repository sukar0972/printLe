# Bombadil properties

[Bombadil](https://github.com/antithesishq/bombadil) drives the web app in headless
Chrome with random clicks plus the custom actions in `printle.spec.ts` (sign in and out,
upload a generated PDF or a broken file, release a held job, and move Fake Printer jobs
to processing/completed/aborted/canceled/stopped). After every step it checks the
properties in the same file.

```bash
npm --prefix test/bombadil run fuzz        # 3 minutes, stops at the first violation
npm --prefix test/bombadil run fuzz:long   # 20 minutes
test/bombadil/run.sh 10m                   # any length
```

`run.sh` builds and starts a separate Compose project (a new `printle-bombadil-<random>`,
port 18080 on 127.0.0.1, empty volumes) with the Fake Printer on, then runs `seed.sh` to
finish setup, register the Fake Printer and add the test accounts. It removes the stack
afterwards, and refuses a project name that already has containers, volumes or networks.
The server only joins Compose's internal network, so nothing reaches a real printer, and
`BOMBADIL_REUSE=1` checks that before reusing a stack. Needs Docker, Node and Chrome or
Chromium (Playwright's Chromium is picked up from `~/.cache/ms-playwright`). Set
`BOMBADIL_NO_SANDBOX=1` where Chrome cannot start its sandbox (containers, Ubuntu 24.04+);
the other options are listed at the top of `run.sh`.

On a violation the trace and server log stay in the printed directory. Replay the trace
with the `--reproduce` command Bombadil prints, from `test/bombadil` (run with
`BOMBADIL_KEEP=1` so the stack is still up; it prints the project name to reuse).
