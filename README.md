<h1 align="center">
  <img src="web/public/printle-logo.svg" alt="printLe" width="320">
</h1>

printLe is a self-hosted print queue. Upload a PDF from your phone or computer and print from your browser.

**[Try the live demo](https://sukar0972.github.io/printLe/)** · [Quick start](#quick-start) · [Setup guide](docs/guide.md)

Queue a sample PDF, release it to a simulated printer, or choose **Try setup**. No account or printer required. Refresh to reset the demo.

## Available now

- Print directly to PDF-capable IPP and IPPS printers.
- Choose page ranges, copies, color or grayscale, and automatic or manual double-sided printing.
- Print immediately or hold jobs for later. Track progress, cancel jobs and retry aborted prints.
- Let guests print with [Simple mode](#simple-mode), or manage local accounts, groups and printer permissions.
- Set monthly page limits, estimate printing costs and export usage reports as CSV.
- Test the full print flow without hardware using the [Fake Printer](docs/guide.md#fake-printer).

## Quick start

Install Docker with Compose, then run on a trusted network.

```sh
git clone https://github.com/sukar0972/printLe.git
cd printLe
docker compose up -d --build --wait
docker compose logs server
```

Open [localhost:8080](http://localhost:8080) and enter the latest **First administrator setup code** from the logs to create your account. Keep the code private.

No `.env` file is required. **Upgrading?** Keep your existing `.env` and database password. See [configuration](docs/guide.md#first-sign-in).

- **Have a printer?** Use a PDF-capable IPP or IPPS printer. If discovery finds nothing, enter its address manually, such as `ipp://192.168.1.50/ipp/print`.
- **No printer yet?** Choose **Set up later** on the first wizard screen. Upload a PDF to try the queue or use the [Fake Printer](docs/guide.md#fake-printer) to simulate printing.

## Simple mode

Anyone who can reach printLe can print PDFs without signing in or using a monthly page quota. Each browser sees only its own guest jobs. **Use this only on a trusted network.**

Choose a default printer in **Settings → Printing and sign-up** so guest uploads print immediately. Create `.env` if needed, add this line and run `docker compose up -d` to apply it.

```env
PRINTLE_SIMPLE_MODE=true
```

## Planned features

- **Full CUPS integration** to manage print queues and support USB and driver-dependent printers.
- **Work account sign-in** through OpenID Connect (SSO), starting with Authentik.
- **QR code printing and release** so you can scan a code at the printer to upload a PDF from your phone or release a held job.

[Setup guide](docs/guide.md) · [Guest printing](docs/guide.md#simple-mode) · [Backups](docs/backup-and-restore.md) · [Development](docs/guide.md#development) · [Roadmap](ROADMAP.md)

## License

printLe is licensed under the [MIT License](LICENSE). Outside contributions are currently closed.
