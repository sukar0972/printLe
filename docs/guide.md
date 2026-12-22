# printLe guide

## First sign-in

On a new install, Compose generates a database password and stores it in the `db_credentials` volume. Keep this volume with `postgres_data` when moving an installation. Running `docker compose down -v` deletes your data.

Open printLe and enter the latest **First administrator setup code** from `docker compose logs server`. The code changes if the server restarts before setup and stops working once an account exists. Keep the logs private.

For optional settings, create `.env` next to `compose.yaml` using [the example](../.env.example). To provision the administrator automatically, set `PRINTLE_BOOTSTRAP_ADMIN_EMAIL` and a unique `PRINTLE_BOOTSTRAP_ADMIN_PASSWORD` of at least 12 characters before first start.

**Upgrades:** Keep the original `PRINTLE_DATABASE_PASSWORD` in `.env` during the first upgrade. Compose saves it in the credentials volume. After a successful upgrade, you can remove this setting from `.env`. A different value blocks startup. Restore the original value or remove the setting to use the saved password.

After the administrator signs in for the first time, a setup wizard walks through:

1. **How printLe is used.** *At home* prints documents as soon as they are uploaded, with no page limits. *Custom* lets you choose whether documents are held until released and set a monthly page limit per person.
2. **Adding a printer.** printLe searches the local network for printers. You can also paste a printer link (`ipp://`, `ipps://`, `http://` or `https://`).
3. **A test page** to confirm the printer works.
4. **Who can sign up:** only people on a list of email addresses, anyone with the sign-up link (`/#signup`), or no one.

Everything in the wizard can be changed later in **Manage → Settings**. Choosing *Set up later* skips it.

Printer search uses Bonjour (mDNS), which does not cross Docker's default bridge network. Run the server with `network_mode: host` if you want printers to be found automatically; otherwise paste the printer's link.

The bootstrap administrator is created only when the user table is empty. Changing its environment variables later does not change the existing account.

## IPP printers

In Printers, choose Add printer and enter the printer's `ipp://`, `ipps://`,
`http://` or `https://` link. The printer must accept PDF documents. The backend connects directly;
CUPS, USB passthrough, and the Python print-node are no longer part of the stack.
`http://` and `https://` links are sent as `ipp://` and `ipps://`. Loopback,
link-local, and cloud-metadata hosts are rejected. Credentials in the URL are rejected too.
DNS answers are checked when a connection opens, including every IPv4 and IPv6
destination. The connection uses those checked addresses and preserves the
original hostname for TLS certificate verification.

The connection check requires native PDF support and either Print-Job or
Create-Job plus Send-Document, along with Get-Job-Attributes and Cancel-Job.
Copies, color, hardware duplex, and manual flip are checked against the printer.
Print-Job is used when the printer supports it, so the PDF and the job id travel
together. If a printer only supports Create-Job, a failed document send attempts to cancel
that job and returns it to the held queue when cancellation succeeds. If
cancellation fails, printLe retains the remote job ID for reconciliation.

An empty access list permits every signed-in user. Add rules to restrict a
printer. View-only rules do not allow release. Submit, release, and manage rules
allow someone to release their own jobs; printLe does not release another
person's job. Remote job IDs are stored with the printer URL, so devices can
reuse the same numeric IDs without mixing jobs.

The API container must be able to reach printers on the LAN.

The upload form can print every page, one page, a range such as `1-3, 5`, or the
odd or even pages (`odd`, `even`, or `odd 1-10`). Quotas count the selected pages
multiplied by the number of copies.
Manual duplex prints odd pages first, waits for you to reload the stack, then
prints even pages. The confirmation offers reverse order for printers that need it.

For printers using HTTP Basic authentication, open printLe over HTTPS and use
an `ipps://` or `https://` printer link with a trusted certificate. Select **Use printer
username and password** and enter a dedicated print-only account. Keep credentials
out of the link. Use **Printer credentials** in the printer menu to replace or remove them.
A host proxy must overwrite `X-Forwarded-Proto` with the actual scheme. Set
`PRINTLE_PROXY_ON_HOST=true`, `PRINTLE_PORT=127.0.0.1:8080` and `PRINTLE_SECURE_COOKIES=true`
when using that configuration. Only proxies on the Docker host are trusted by this setup.
printLe requests Validate-Job when supported. Some printers allow this check anonymously,
so print a test page after saving. Compose generates an encryption key automatically.
Outside Compose, provide a random 32-byte key as 64 hex digits in `printle.printer-key`.

Document conversion is unsupported. Everyone allowed to print shares the printer
account. An empty printer ACL permits all users. Configure the policy to
restrict access. Unconfirmed submissions are not automatically sent again.

Run `docker compose up -d --build` for the IPP-only stack. When upgrading,
previously registered CUPS-only printers are disabled and need IPP registration.
Historical job IDs are retained. Active legacy jobs are marked unconfirmed and
must be checked on their original printer.

## Simple mode

Set `PRINTLE_SIMPLE_MODE=true` to work like the original printLe: anyone who opens
the page can upload a PDF and print it straight away, without an account.

- Documents go to the default printer chosen in Settings → Printing and sign-up.
  Without one, they wait until an admin picks one.
- Everyone printing this way shares a built-in **Guest** account with no page or upload limit.
  Each browser only sees its own documents. Guest shows up in Users & Reports, and
  suspending it turns guest printing off without a restart. Guest can't be given a
  password or another role.
- The address `guest@printle.local` is reserved for Guest. If an older install of this
  branch already has an account there, printLe treats it as an ordinary account and
  leaves simple mode off (the server log says so). Change that account's email in
  Users & Reports and printLe creates a fresh Guest; give it any printer access again.
- Guests can only upload, print and manage their own documents. Admins still sign in
  (the **Sign in** button) to add printers and change settings, and people who sign
  in keep the normal workflow.
- Anyone who can reach the page can print, so only use it on a network you trust,
  such as your home network or a tailnet.

## Data

Compose stores PostgreSQL data and uploaded PDFs in named volumes. Uploaded files are accepted only when they have a PDF header and can be parsed by PDFBox. The default upload limit is 25 MB.

Back up the database and job files together. See [Backup and restore](backup-and-restore.md).

## Remote access with Tailscale

Tailscale lets people print from outside your home or office without exposing
printLe to the internet. printLe still has to run on the same network as the
printer; Tailscale only connects people to printLe. Everyone who prints needs
Tailscale and access to this machine on your tailnet.

**With HTTPS (recommended).** Keep printLe on this machine only and let Tailscale
add a certificate. In `.env`:

```sh
PRINTLE_PORT=127.0.0.1:8080
PRINTLE_SECURE_COOKIES=true
PRINTLE_PROXY_ON_HOST=true
```

Then run `docker compose up -d` and `tailscale serve --bg 8080`. Open
`https://<machine>.<tailnet>.ts.net`, using the name `tailscale serve` prints. Turn on HTTPS
certificates in the Tailscale admin console first if it asks.

**Without HTTPS.** Publish printLe on the Tailscale address only, for example
`PRINTLE_PORT=100.x.y.z:8080`, and open `http://<machine>:8080`. Tailscale
already encrypts the traffic. Leave `PRINTLE_SECURE_COOKIES=false`, or sign-in won't work
over plain HTTP.

Open printLe through the Tailscale address before copying the sign-up link in
Settings, because the link uses the address you opened it with.

`PRINTLE_PROXY_ON_HOST=true` is needed for any proxy running on the same machine
(`tailscale serve`, Caddy, nginx). Without it, every request seems to come from
the Docker gateway, and everyone shares one login limit. With it, the web
container trusts `X-Forwarded-For` from the Docker gateway only. Your proxy must
replace that header with the real client address rather than pass on what the
browser sent; `tailscale serve` and Caddy do this by default. Leave it off when
nothing sits in front of printLe. `tailscale funnel` makes printLe public on the
internet; treat that like any production deployment.

## Memory

The server image caps Java at a 256 MB heap (about 280 MB idle and 420 MB busy for the
whole server process). That handled four people uploading 22 MB PDFs at once; 128 MB did
not. For a bigger install, raise it with `JAVA_OPTS`, for example `-Xmx512m`.

## Security notes

- Do not expose the development configuration to the internet.
- Put production deployments behind HTTPS and set `PRINTLE_SECURE_COOKIES=true`.
- Use a unique database password and complete administrator setup before sharing access.
- The web service is the only published container. PostgreSQL and the API stay on an internal Compose network.
- Sign-up is off unless an admin allows listed emails or anyone with the link (Settings → Printing and sign-up).

Login limits use the socket peer address unless `PRINTLE_TRUSTED_PROXIES` names
trusted proxy IPs or hostnames (comma-separated). Compose trusts only the `web`
service. Its nginx configuration overwrites `X-Forwarded-For` with the client
address; a custom proxy must do the same. Keep the backend private when trusting
a proxy. Rate-limit entries expire after two idle minutes and are bounded;
new keys share an overflow limit when the store is full.

## GitHub Pages demo

The [live demo](https://sukar0972.github.io/printLe/) runs entirely in the browser with sample data. The setup tour simulates configuration. It does not create accounts, store documents or connect to printers.

Build with Node 24 using `npm --prefix web ci` and `npm --prefix web run build:demo`. The output in `web/dist-demo/` uses relative asset paths. The normal production build still uses the printLe server.

GitHub Pages serves the root of the `gh-pages` branch. To update it, replace the generated assets and index there with the contents of `web/dist-demo/`, keeping `.nojekyll` and `LICENSE.txt`. Push the updated branch. Changes to `main` do not automatically publish a demo.

## Development

Run the frontend locally:

```bash
cd web
npm install
npm run dev
```

Run backend tests with Java 21, a running Docker daemon, and the included Maven wrapper:

```bash
cd server
./mvnw test
```

Backend integration tests use Testcontainers to start disposable PostgreSQL 17
databases. They run the production Flyway migrations and validate the schema with
Hibernate. The suite also tests upgrading existing job and quota data. No running
Compose stack or manually created test database is needed; the first run downloads
the PostgreSQL and Testcontainers helper images. Tests fail if Docker is unavailable.

Spring manages each test database for the lifetime of its application context and
removes it when that context closes. Maven limits the context cache to two entries
to bound container usage. Run these commands on the Docker host; running them inside
the application container requires separate access to a Docker daemon and its
published container ports. CI runs the same tests on the GitHub-hosted Ubuntu runner.
New Spring integration tests should import `PostgresTestConfiguration` to receive
the managed database connection.

Run the frontend checks:

```bash
cd web
npm test
npm run build
```

## Fake Printer

The Fake Printer is a mock IPP printer inside the backend for development and testing.
It is off unless the server starts with `PRINTLE_FAKE_PRINTER=true`; the development
Compose file (`compose.dev.yaml`) turns it on. Administrators can then open
**Manage → Fake Printer**. Enable it, copy its IPP address, then use **Printers → Add IPP printer**
to register it. No additional container or physical printer is
required.

Printer links can't point at loopback (`127.0.0.1`, `localhost`), so the address
shown uses `PRINTLE_FAKE_PRINTER_HOST` if set (`compose.dev.yaml` sets it to the
`server` service, giving `ipp://server:8080/api/fake-printer/ipp/<token>`), and
otherwise guesses one of the server's non-loopback addresses. If Add printer can't
reach the guessed address (for example, the backend listens only on `127.0.0.1`),
set `PRINTLE_FAKE_PRINTER_HOST` to a non-loopback name or IP the backend listens on.

Upload a PDF in **Print queue** and release it to that printer. Return to
**Fake Printer** to see discovery, Create-Job, Send-Document, status polls, and
cancellation, including decoded request/response attributes and IPP status codes.
The received-job view shows the submitted options, PDF page count, byte count,
and SHA-256 checksum. PDF contents are discarded after inspection.

Jobs remain processing until you choose **Complete**, **Fail**, **Stop**, or
**Cancel at printer**. You can also cancel through Print queue to verify the
outgoing Cancel-Job operation. printLe observes the new state on its next backend
poll; refresh the queue view to see it. The mock also supports Print-Job,
Validate-Job, and Get-Jobs. It simulates IPP delivery and job states, not physical
rendering, paper handling, or full printer conformance.

The simulator starts disabled. Controls and logs require an administrator session;
IPP requests use an unguessable address without a browser login. It retains the
last 200 actions and up to 100 jobs in memory, evicting finished jobs as needed.
Clearing the log leaves jobs intact. Restarting the backend disables the simulator,
clears its history, and changes its address; finish test jobs first and register
the new address after restarting.

## Previous version

The Node implementation is preserved in the `legacy-v1.0` tag. See the [legacy notes](legacy-v1.0.md).
