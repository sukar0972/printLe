// Bombadil properties for the printLe web app (React dashboard + Spring API).
//
// Run with `npm --prefix test/bombadil run fuzz` (or `test/bombadil/run.sh 10m`).
// run.sh starts a throwaway Compose stack with the Fake Printer, seeds it with
// the accounts below, and points Bombadil at it. Nothing reaches a real printer.
import { always, eventually, next, now } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  registerCustomAction,
  weighted,
} from "@antithesishq/bombadil/browser";
import { back, clicks, inputs, scroll } from "@antithesishq/bombadil/browser/defaults/actions";

// Built-in: uncaught exceptions, unhandled rejections, console.error calls, and
// HTTP errors on page navigations (fetch/XHR responses are checked below).
export * from "@antithesishq/bombadil/browser/defaults/properties";

// Test-only accounts created by seed.sh. Keep in sync with run.sh.
const ACCOUNTS: Record<string, [string, string]> = {
  admin: ["admin@bombadil.test", "bombadil-admin-pass-1"],
  user: ["user@bombadil.test", "bombadil-user-pass-1"],
  wrong: ["user@bombadil.test", "not-the-password-123"],
  unknown: ["nobody@bombadil.test", "bombadil-user-pass-1"],
};

// ---------------------------------------------------------------------------
// State extracted from the DOM after every action.
// ---------------------------------------------------------------------------

const ACTIVE = ["PENDING", "PENDING_HELD", "PROCESSING", "PROCESSING_STOPPED", "SUBMISSION_UNKNOWN", "AWAITING_FLIP"];

type Row = { name: string; status: string; pages: number; copies: number };

const app = extract(s => {
  const d = s.document;
  const shown = (el: Element | null) => !!el && !el.closest("[hidden]");
  const txt = (el: Element | null | undefined) => el?.textContent?.trim() ?? "";
  const num = (t: string) => { const m = t.replace(/,/g, "").match(/-?\d+/); return m ? Number(m[0]) : null; };

  const loginForm = d.querySelector<HTMLFormElement>('form[aria-label="Sign in"]');
  const loginEmail = d.querySelector<HTMLInputElement>("#login-email");
  const shell = d.querySelector(".shell");
  // Sidebar entries, including the mobile sheet, which renders in a portal outside .shell.
  const nav = [...d.querySelectorAll('[data-sidebar="menu-button"]')].map(txt).filter(t => t !== "");

  // The queue page stays mounted while hidden; only read it while it is shown.
  const ledger = [...d.querySelectorAll("main.ledger-page")].find(shown) ?? null;
  const pills = ledger ? [...ledger.querySelectorAll<HTMLButtonElement>(".filter-pills button")].map(b => ({
    label: txt(b).replace(/\d+$/, "").trim(),
    count: num(txt(b.querySelector("small"))) ?? -1,
    pressed: b.getAttribute("aria-pressed") === "true",
  })) : [];
  const rows: Row[] = ledger ? [...ledger.querySelectorAll("tbody tr")].filter(tr => tr.querySelector(".job-link")).map(tr => {
    const cells = tr.querySelectorAll("td");
    return {
      name: txt(tr.querySelector(".job-link")),
      status: txt(tr.querySelector('[data-slot="badge"]')),
      pages: num(txt(cells[3]?.querySelector("span > span") ?? cells[3])) ?? -1,
      copies: num(txt(cells[4])) ?? -1,
    };
  }) : [];
  const viewing = ledger ? txt(ledger.querySelector("footer span")).match(/Viewing (\d+) out of (\d+)/) : null;
  const metric = (label: string) => {
    const card = ledger ? [...ledger.querySelectorAll(".quota-strip > *")].find(c => txt(c.querySelector("span")) === label) : undefined;
    return card ? { value: txt(card.querySelector("strong")), hint: txt(card.querySelector("strong + *")) } : null;
  };
  const search = ledger?.querySelector<HTMLInputElement>('input[type="search"]')?.value ?? "";
  const form = ledger?.querySelector<HTMLFormElement>(".upload-zone form") ?? null;
  const range = form?.querySelector<HTMLInputElement>('input[aria-label="Page range"]');
  const pageButtons = ledger ? [...ledger.querySelectorAll<HTMLButtonElement>('nav[aria-label="jobs pages"] button[aria-current="page"]')] : [];

  // Every fetch/XHR this page made with a 5xx answer (Chrome exposes responseStatus).
  const perf = s.window.performance as Performance & { setResourceTimingBufferSize(n: number): void };
  perf.setResourceTimingBufferSize(100000);
  const serverErrors = (perf.getEntriesByType("resource") as (PerformanceResourceTiming & { responseStatus?: number })[])
    .filter(e => (e.responseStatus ?? 0) >= 500).map(e => `${e.responseStatus} ${e.name}`);

  return {
    booting: !!d.querySelector('[aria-busy="true"][aria-label="Loading"]'),
    loginForm: !!loginForm,
    loginEmail: loginEmail?.value ?? null,
    loginBusy: !!loginForm?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled,
    loginError: loginForm ? txt(loginForm.querySelector('[role="alert"]')) : "",
    shell: !!shell,
    role: txt(d.querySelector(".role-badge")) || null,
    signedInAs: txt(d.querySelector('[aria-label="Account menu"] .text-muted-foreground')) || null,
    title: txt(d.querySelector(".topbar strong")) || null,
    nav,
    page: txt(d.querySelector(".topbar strong")),
    queueShown: !!ledger,
    queueLoading: !!ledger?.querySelector('[aria-busy="true"]') && rows.length === 0,
    pills,
    filter: pills.find(p => p.pressed)?.label ?? null,
    search,
    firstPage: pageButtons.length === 0 || txt(pageButtons[0]) === "1",
    // Newest first: the "Added" column (first) sorted descending.
    // An empty queue has no table header; its first upload is shown either way.
    defaultSort: !ledger?.querySelector("thead th") || ledger.querySelector("thead th")?.getAttribute("aria-sort") === "descending",
    rows,
    viewing: viewing ? { visible: Number(viewing[1]), total: Number(viewing[2]) } : null,
    waiting: metric("Waiting"),
    reserved: metric("Reserved"),
    printed: metric("Printed"),
    pagesLeft: metric("Pages left"),
    uploadError: txt(form?.querySelector('p.error[role="alert"]')),
    copies: form?.querySelector<HTMLInputElement>('input[name="copies"]')?.value ?? null,
    range: range ? range.value : null,
    // Invalid fields the browser would point at, and whether the user can actually see them.
    hiddenInvalid: form ? [...form.querySelectorAll<HTMLInputElement>("input:invalid")]
      .filter(i => i.type !== "file" && (!!i.closest("[inert]") || i.getClientRects().length === 0)).map(i => i.name || i.getAttribute("aria-label") || i.type) : [],
    serverErrors,
  };
});

const last = extract(s => s.lastAction as any);
function lastCustom(name: string): any[] | null {
  const a = last.current;
  if (!a || typeof a !== "object" || !("Custom" in a) || a.Custom.name !== name) return null;
  // Recorded actions carry `arguments`, although the .d.ts calls the field `args`.
  return a.Custom.arguments ?? a.Custom.args ?? [];
}

const RATE_LIMITED = /too many login attempts/i;
const signedIn = () => app.current.shell && !app.current.booting;
const isAdmin = () => signedIn() && app.current.role === "admin";
const queueIdle = () => signedIn() && app.current.queueShown && !app.current.queueLoading;
/** All jobs are on screen: no filter, no search, everything fits on one page. */
const queueComplete = () => {
  const c = app.current;
  return queueIdle() && c.filter === "All" && c.search === "" && c.viewing !== null && c.viewing.visible === c.viewing.total;
};
/** New uploads would show at the top of the table as it is currently set up. */
const queueDefaultView = () => {
  const c = app.current;
  return queueIdle() && c.filter === "All" && c.search === "" && c.firstPage && c.defaultSort;
};
const row = (name: string) => app.current.rows.find(r => r.name === name);

// ---------------------------------------------------------------------------
// Properties: errors
// ---------------------------------------------------------------------------

/**
 * No API call answers with a 5xx. Exception: 502 from the calls that talk to a printer
 * is how the API reports an unreachable printer (DirectIppClient.IppException).
 */
// Properties run outside the page (no URL global), so match the "<status> <url>" string directly.
// Covers release, flip, cancel (DELETE /api/jobs/{id}), test page and adding a printer.
// Job and printer ids are UUIDs, so other routes under /api/jobs (such as /api/jobs/quota) still count.
const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PRINTER_CALL = new RegExp(`^502 https?://[^/]+/api/(jobs/${ID}(/(release|flip))?|printers/(${ID}/test-page|ipp))(\\?|$)`);
export const noServerErrors = always(() => app.current.serverErrors.every(e => PRINTER_CALL.test(e)));

// ---------------------------------------------------------------------------
// Properties: authentication gating
// ---------------------------------------------------------------------------

/** The sign-in form and the signed-in app never show together. */
export const signInXorApp = always(() => !(app.current.loginForm && app.current.shell));

/** A non-admin never sees an admin page or its navigation. */
export const userSeesNoAdminPages = always(() => {
  const c = app.current;
  if (!c.shell || c.role === "admin" || c.role === null) return true;
  const adminNav = ["Printers", "Settings", "Fake Printer"].some(t => c.nav.includes(t));
  const managerNav = c.role !== "manager" && c.nav.includes("Users & Reports");
  const adminPage = ["Printers", "Settings", "Fake Printer"].includes(c.page) || (c.role !== "manager" && c.page === "Users & Reports");
  return !adminNav && !managerNav && !adminPage;
});

/**
 * Once sign-in settles, the app shows the account that signed in, or the form with an error and the
 * email kept. Only for sign-ins started from an idle form: a random click on "Sign in" may already
 * have sent the previous field values, and that earlier answer wins.
 */
export const loginShowsRightAccount = always(now(() => {
  if (!app.current.loginForm || app.current.loginBusy) return true;
  return next(() => {
    const args = lastCustom("login");
    if (!args) return true;
    const [who] = args as [string];
    const [email] = ACCOUNTS[who];
    const c = app.current;
    // The server limits sign-in attempts; a refusal for that still keeps the email.
    if (who === "wrong" || who === "unknown" || RATE_LIMITED.test(c.loginError)) return c.loginForm && c.loginError !== "" && c.loginEmail === email;
    return signedIn() && c.signedInAs === email && c.role === (who === "admin" ? "admin" : "user");
  });
}));

/** After signing out, the next settled screen is the sign-in form, not the app. */
export const logoutShowsSignIn = always(() => {
  if (!lastCustom("logout")) return true;
  return eventually(() => app.current.loginForm && !app.current.shell).within(10, "seconds");
});

// ---------------------------------------------------------------------------
// Properties: queue counts and badges
// ---------------------------------------------------------------------------

/** The "All" filter pill counts every job, i.e. the sum of the per-status pills. */
export const pillsAddUp = always(() => {
  const p = app.current.pills;
  if (!queueIdle() || p.length === 0) return true;
  const all = p.find(x => x.label === "All");
  return !!all && all.count === p.filter(x => x.label !== "All").reduce((sum, x) => sum + x.count, 0);
});

/** "Viewing n out of N jobs" agrees with the selected pill and the rows on screen. */
export const footerMatchesPillAndRows = always(() => {
  const c = app.current;
  if (!queueIdle() || !c.viewing || c.search !== "") return true;
  const pill = c.pills.find(x => x.pressed);
  return (!pill || pill.count === c.viewing.total) && c.viewing.visible === c.rows.length;
});

/** With a status filter on, every row shown has that status. */
export const filterShowsOnlyThatStatus = always(() => {
  const c = app.current;
  if (!queueIdle() || c.filter === null || c.filter === "All") return true;
  return c.rows.every(r => r.status === c.filter);
});

/** The "Waiting" metric equals the number of held jobs. */
export const waitingMatchesHeld = always(() => {
  const c = app.current;
  if (!queueIdle() || !c.waiting || c.pills.length === 0) return true;
  const held = c.pills.find(x => x.label === "Held")?.count ?? 0;
  return Number(c.waiting.value) === held;
});

/** Pages left = limit - printed - reserved (never negative), as shown on the quota strip. */
export const pagesLeftAddsUp = always(() => {
  const c = app.current;
  if (!queueIdle() || !c.pagesLeft || !c.printed || !c.reserved || c.pagesLeft.value === "∞") return true;
  const limit = Number(c.pagesLeft.hint.match(/of (\d+)/)?.[1]);
  return Number(c.pagesLeft.value) === Math.max(0, limit - Number(c.printed.value) - Number(c.reserved.value));
});

/**
 * Reserved pages match the held and in-flight jobs (pages × copies) when every job is on screen.
 * Jobs and quota load in separate requests, so allow a poll for them to agree.
 */
export const reservedMatchesOpenJobs = always(() => {
  if (!queueComplete() || !app.current.reserved) return true;
  const agree = () => {
    const c = app.current;
    if (!queueComplete() || !c.reserved) return true;
    const open = c.rows.filter(r => r.status === "Held" || ACTIVE.some(s => label(s) === r.status));
    return Number(c.reserved.value) === open.reduce((sum, r) => sum + r.pages * r.copies, 0);
  };
  return eventually(agree).within(20, "seconds");
});

// ---------------------------------------------------------------------------
// Properties: job lifecycle
// ---------------------------------------------------------------------------

function label(status: string) {
  return status.toLowerCase().split("_").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
}
const TERMINAL = ["Completed", "Canceled", "Expired"];
const PRINTING = ["Pending", "Pending Held", "Processing", "Processing Stopped"];
/**
 * Status changes PrintJob allows (comparing two snapshots, so a quick Submission Unknown may be skipped):
 * a submit starts from Held or Awaiting Flip and passes through Submission Unknown; a failed submit
 * goes back to where it started; the printer moves among the printing states and ends the job;
 * the odd pass of a manual duplex ends in Awaiting Flip (straight from Held when the printer finishes it
 * during the submit); Retry turns Aborted into Held; only Held expires.
 */
function legalMove(from: string, to: string) {
  if (from === to) return true;
  if (TERMINAL.includes(from)) return false;
  if (from === "Aborted") return to === "Held";
  switch (to) {
    case "Expired": return from === "Held";
    case "Held": return from === "Submission Unknown";
    case "Submission Unknown": return from === "Held" || from === "Awaiting Flip";
    case "Awaiting Flip": return from === "Held" || from === "Submission Unknown" || PRINTING.includes(from);
    default: return true; // printing states, Completed, Canceled, Aborted
  }
}

/** A job's status only moves forward: completed/canceled never come back, printing never returns to held. */
export const statusOnlyMovesForward = always(now(() => {
  if (!queueIdle()) return true;
  const before = new Map(app.current.rows.map(r => [r.name, r.status]));
  return next(() => {
    if (!queueIdle()) return true;
    return app.current.rows.every(r => !before.has(r.name) || legalMove(before.get(r.name)!, r.status));
  });
}));

/** Each account sees only its own jobs. */
export const jobsStayPrivate = always(() => {
  const role = app.current.role;
  return !role || app.current.rows.every(r => !r.name.startsWith("bombadil-") || r.name.startsWith(`bombadil-${role}-`));
});

/** Upload names are unique, so each name appears in at most one row. */
export const noDuplicateRows = always(() => {
  const names = app.current.rows.map(r => r.name).filter(n => n.startsWith("bombadil-"));
  return new Set(names).size === names.length;
});

type UploadArgs = [name: string, kind: string, pages: number, copies: string, range: string];
function expectation([, kind, pages, copies, range]: UploadArgs): "ok" | "client" | "server" {
  const n = Number(copies);
  if (!/^\d+$/.test(copies) || n < 1 || n > 100) return "client";
  if (range !== "") {
    if (!/^\d+(?:\s*-\s*\d+)?(?:\s*,\s*\d+(?:\s*-\s*\d+)?)*$/.test(range.trim())) return "client";
    const spans = range.split(",").map(s => s.split("-").map(Number));
    if (spans.some(([a, b = a]) => a < 1 || b < a)) return "client";
    if (spans.some(([a, b = a]) => b > pages)) return "server";
  }
  return kind === "pdf" ? "ok" : "server";
}
// Refusals that do not depend on the upload itself: page allowance and the 10-per-minute upload limit.
const QUOTA_ERROR = /monthly page allowance|too many upload requests/i;

/** A valid upload always shows up in the queue (or is refused only for quota or rate limit). */
export const submittedJobAppears = always(() => {
  const args = lastCustom("upload") as UploadArgs | null;
  if (!args || expectation(args) !== "ok") return true;
  const name = args[0];
  return eventually(() => !!row(name) || QUOTA_ERROR.test(app.current.uploadError) || !queueDefaultView())
    .within(15, "seconds");
});

/** A rejected upload never becomes a job. */
export const rejectedUploadNeverListed = always(() => {
  const args = lastCustom("upload") as UploadArgs | null;
  if (!args || expectation(args) === "ok") return true;
  const name = args[0];
  return always(() => !row(name));
});

/** The server rejects bad files and out-of-range pages with a message, keeping what the user typed. */
export const serverRejectionKeepsInput = always(() => {
  const args = lastCustom("upload") as UploadArgs | null;
  if (!args || expectation(args) !== "server") return true;
  const [, , , copies, range] = args;
  return eventually(() => {
    const c = app.current;
    if (!c.queueShown) return true;
    return c.uploadError !== "" && c.copies === copies && (range === "" || c.range === range);
  }).within(10, "seconds");
});

/** Input the browser refuses keeps what the user typed. */
export const clientRejectionKeepsInput = always(() => {
  const args = lastCustom("upload") as UploadArgs | null;
  if (!args || expectation(args) !== "client" || !app.current.queueShown) return true;
  const [, , , copies, range] = args;
  return app.current.copies === copies && (range === "" || app.current.range === range);
});

/** When the browser refuses a submit, the field at fault is on screen, not on a hidden tab. */
export const invalidFieldIsVisible = always(() => {
  const args = lastCustom("upload") as UploadArgs | null;
  if (!args || expectation(args) !== "client" || !app.current.queueShown) return true;
  return app.current.hiddenInvalid.length === 0;
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const login = registerCustomAction("login", async (document, window, who: string, email: string, password: string) => {
  const form = document.querySelector<HTMLFormElement>('form[aria-label="Sign in"]');
  if (!form) return;
  // Let a sign-in already in flight (e.g. a random click on the button) finish first, as a user would.
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  for (let i = 0; i < 80 && button?.disabled; i++) await new Promise(r => setTimeout(r, 100));
  if (!form.isConnected || !button || button.disabled) return;
  const set = (sel: string, value: string) => {
    const input = form.querySelector<HTMLInputElement>(sel);
    if (!input) return;
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  set("#login-email", email);
  set("#login-password", password);
  void who;
  button.click();
  // Wait for the outcome, so the next state shows it: an error, or the signed-in app.
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 100));
    if (document.querySelector(".role-badge") || form.querySelector('[role="alert"]') || !form.isConnected) return;
  }
});

const logout = registerCustomAction("logout", async (document, window) => {
  // Open the account menu the way a pointer does (Radix opens on pointerdown), then choose Sign out.
  const signOut = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find(m => m.textContent?.includes("Sign out"));
  // A random click may already have opened the menu; pressing the trigger again would close it.
  if (!signOut()) {
    const trigger = document.querySelector<HTMLElement>('[aria-label="Account menu"]');
    if (!trigger) return;
    trigger.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
  }
  for (let i = 0; i < 20; i++) {
    const item = signOut();
    if (item) { item.click(); return; }
    await new Promise(r => setTimeout(r, 25));
  }
});

// Builds a PDF (or a broken file) in the page and submits it through the real upload form.
const upload = registerCustomAction("upload", async (document, window, name: string, kind: string, pages: number, copies: string, range: string) => {
  const form = [...document.querySelectorAll<HTMLFormElement>(".upload-zone form")].find(f => !f.closest("[hidden]"));
  if (!form) return;
  const tick = () => new Promise(r => setTimeout(r, 30));
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  // Like a user, wait for an upload already in flight before filling the form again.
  for (let i = 0; i < 150 && submit?.disabled; i++) await new Promise(r => setTimeout(r, 100));
  const pdf = (n: number) => {
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
    const kids: string[] = [];
    for (let i = 0; i < n; i++) kids.push((3 + i) + " 0 R");
    objects.push("<< /Type /Pages /Kids [" + kids.join(" ") + "] /Count " + n + " >>");
    for (let i = 0; i < n; i++) objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>");
    let out = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => { offsets.push(out.length); out += (i + 1) + " 0 obj\n" + body + "\nendobj\n"; });
    const xref = out.length;
    out += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
    for (const o of offsets) out += String(o).padStart(10, "0") + " 00000 n \n";
    out += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
    return out;
  };
  const body = kind === "pdf" ? pdf(pages)
    : kind === "truncated" ? pdf(pages).slice(0, 60)
      : kind === "header" ? "%PDF-1.7\nthis is not really a pdf\n%%EOF\n"
        : kind === "empty" ? "" : "plain text, not a PDF\n";
  const file = form.querySelector<HTMLInputElement>('input[type="file"]');
  if (!file) return;
  const transfer = new window.DataTransfer();
  transfer.items.add(new window.File([body], name, { type: "application/pdf" }));
  file.files = transfer.files;
  file.dispatchEvent(new Event("change", { bubbles: true }));

  const setValue = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const copiesInput = form.querySelector<HTMLInputElement>('input[name="copies"]');
  if (copiesInput) setValue(copiesInput, copies);
  const mode = (labelText: string) => [...form.querySelectorAll<HTMLButtonElement>(".page-tune-segments button")]
    .find(b => b.textContent?.trim() === labelText)?.click();
  mode(range === "" ? "All" : "Range");
  await tick();
  // A random click may have left "Odd pages" or "Even pages" chosen; the fixtures assume all pages.
  const include = form.querySelector<HTMLButtonElement>('.page-tune-menu button[aria-haspopup="listbox"]');
  if (include && include.textContent?.trim() !== "All pages") {
    include.click();
    await tick();
    [...form.querySelectorAll<HTMLButtonElement>('.page-tune-menu [role="option"]')].find(o => o.textContent?.trim() === "All pages")?.click();
    await tick();
  }
  if (range !== "") {
    const rangeInput = form.querySelector<HTMLInputElement>('input[aria-label="Page range"]');
    if (rangeInput) setValue(rangeInput, range);
  }
  await tick();
  // Click the real button: it triggers the browser's validation like a user's click.
  submit?.click();
  await tick();
  // Wait until the form is no longer busy: the upload and the queue refresh after it are done.
  for (let i = 0; i < 150 && submit?.disabled; i++) await new Promise(r => setTimeout(r, 100));
});

// Releases the n-th held job on screen to the seeded Fake Printer (never another registered printer).
const release = registerCustomAction("release", async (document, _window, n: number) => {
  const ledger = [...document.querySelectorAll("main.ledger-page")].find(m => !m.closest("[hidden]"));
  const buttons = ledger ? [...ledger.querySelectorAll<HTMLButtonElement>("tbody .job-actions button")].filter(b => b.textContent?.trim() === "Print") : [];
  const button = buttons[n % Math.max(1, buttons.length)];
  if (!button) return;
  button.click();
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 25));
    const choice = [...document.querySelectorAll<HTMLButtonElement>(".printer-choice")]
      .find(b => !b.disabled && b.querySelector("strong")?.textContent?.trim() === "Fake Printer");
    if (choice) { choice.click(); return; }
  }
});

// Plays the printer's side: moves one of the Fake Printer's open jobs to a new state (admin API).
const printer = registerCustomAction("printer", async (_document, _window, state: string, n: number) => {
  const view = await fetch("/api/admin/fake-printer", { credentials: "include" });
  if (!view.ok) return;
  const jobs = ((await view.json()).jobs as { id: number; stateCode: number; document: unknown }[])
    .filter(j => j.stateCode < 7 && j.document);
  const job = jobs[n % Math.max(1, jobs.length)];
  if (!job) return;
  const csrf = (await (await fetch("/api/auth/csrf", { credentials: "include" })).json()).token;
  await fetch("/api/admin/fake-printer/jobs/" + job.id, {
    method: "PUT", credentials: "include",
    headers: { "Content-Type": "application/json", "X-XSRF-TOKEN": csrf },
    body: JSON.stringify({ state }),
  });
});

let uploads = 0;
const UPLOADS: [kind: string, pages: number, copies: string, range: string][] = [
  ["pdf", 1, "1", ""], ["pdf", 3, "2", ""], ["pdf", 5, "1", "2-4"], ["pdf", 4, "3", "1, 3"],
  ["pdf", 6, "1", "1-5"], ["pdf", 2, "100", ""],
  // Rejected by the browser.
  ["pdf", 2, "0", ""], ["pdf", 2, "101", ""], ["pdf", 2, "-3", ""], ["pdf", 3, "1", "3-1"], ["pdf", 3, "1", "abc"],
  // Rejected by the server.
  ["pdf", 2, "1", "5"], ["pdf", 3, "2", "2-9"], ["text", 1, "1", ""], ["empty", 1, "1", ""],
  ["header", 1, "1", ""], ["truncated", 3, "1", ""],
];

const ready = () => !app.current.booting;
const loggedOut = () => ready() && app.current.loginForm;

export const printleActions = weighted([
  [3, actions(() => ["Wait"])],
  [25, clicks.when(ready)],
  [8, inputs.when(ready)],
  [3, scroll.when(ready)],
  [2, actions(() => ["Reload"]).when(ready)],
  [1, back],
  // Mostly valid sign-ins: failed ones soon trip the server's login rate limit.
  [20, actions(() => ["admin", "admin", "admin", "user", "user", "user", "wrong", "unknown"]
    .map(who => login(who, ACCOUNTS[who][0], ACCOUNTS[who][1]))).when(loggedOut)],
  [2, actions(() => [logout()]).when(signedIn)],
  // Names carry the uploader's role, so jobsStayPrivate can tell whose job a row is.
  [20, actions(() => UPLOADS.map(([kind, pages, copies, range]) =>
    upload(`bombadil-${app.current.role}-${Date.now().toString(36)}-${uploads++}.pdf`, kind, pages, copies, range)))
    .when(queueIdle)],
  [10, actions(() => [0, 1, 2].map(n => release(n))).when(() => queueIdle() && app.current.rows.some(r => r.status === "Held"))],
  [10, actions(() => ["processing", "completed", "completed", "aborted", "canceled", "stopped"].flatMap(state => [0, 1].map(n => printer(state, n))))
    .when(isAdmin)],
]);
