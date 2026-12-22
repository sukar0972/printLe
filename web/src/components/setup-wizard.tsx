import { PrinterAuth, printerAuthProblem, type PrinterLogin } from '@/components/printer-auth'
import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy, Lock, Printer as PrinterIcon } from 'lucide-react'
import { api, type DiscoveredPrinter, type InstanceSettings, type Printer, type SignupMode } from '@/api'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PrintleLogo } from '@/components/logo'

/** First-run setup for an admin, after their account exists: how printing works, a printer, a test page and sign-up. */

const STEPS = ['mode', 'printer', 'test', 'signup', 'done'] as const
type Step = typeof STEPS[number]
// Account creation happens on the sign-in page, so it counts as step 1 of 5.
const TOTAL = 5

export const PRINTER_LINK = /^(ipps?|https?):\/\/[^/\s]+/i

export function printerLinkError(value: string) {
  const v = value.trim()
  if (!v || PRINTER_LINK.test(v)) return ''
  if (/^[a-z]*:?\/?\/?$/i.test(v)) return ''
  return 'Start the link with ipp://, ipps://, http:// or https://'
}

function emailsFrom(text: string) {
  return text.split(/[\s,;]+/).map(value => value.trim()).filter(Boolean)
}

function choiceClass(selected: boolean) {
  return selected
    ? 'border-brand bg-brand/5 flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3'
    : 'hover:bg-muted flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3.5 py-3'
}

export function SetupWizard({ preview = false, onDone }: { preview?: boolean; onDone: () => void }) {
  const [step, setStep] = useState<Step>('mode')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // How people will print
  const [home, setHome] = useState(false)
  const [hold, setHold] = useState(true)
  const [limited, setLimited] = useState(true)
  const [limit, setLimit] = useState(100)
  const [base, setBase] = useState<InstanceSettings>()

  // Printer
  const [scanning, setScanning] = useState(false)
  const [found, setFound] = useState<DiscoveredPrinter[]>([])
  const [existing, setExisting] = useState<Printer[]>([])
  const [choice, setChoice] = useState('')
  const [login, setLogin] = useState<PrinterLogin>()
  const [link, setLink] = useState('')
  const [printer, setPrinter] = useState<Printer>()

  // Test page: idle, sending, sent (ask the person), failed
  const [test, setTest] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')
  const [testError, setTestError] = useState('')

  // Sign-up
  const [signup, setSignup] = useState<SignupMode>('LIST')
  const [allowed, setAllowed] = useState('')
  const [copied, setCopied] = useState(false)

  const signupLink = `${typeof location === 'undefined' ? '' : location.origin}/#signup`
  const index = STEPS.indexOf(step)

  useEffect(() => {
    if (preview) return
    api.settings().then(value => { setBase(value); setLimit(value.defaultMonthlyPageQuota) }).catch(() => {})
  }, [preview])

  async function search() {
    setScanning(true)
    setError('')
    try {
      const [discovered, registered] = preview
        ? [[{ name: 'Brother HL-L2350DW', uri: 'ipps://192.168.1.42:631/ipp/print', encrypted: true, color: false, added: false }], []] as [DiscoveredPrinter[], Printer[]]
        : await Promise.all([api.discoverPrinters(), api.printers()])
      setFound(discovered.filter(item => !item.added))
      setExisting(registered)
      setChoice(current => current || (registered[0] ? `existing:${registered[0].id}` : discovered.find(item => !item.added) ? `found:${discovered.find(item => !item.added)!.uri}` : 'link'))
    } catch {
      setChoice(current => current || 'link')
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => { if (step === 'printer' && !scanning && found.length === 0 && existing.length === 0) void search() }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  function go(next: Step) { setLogin(undefined); setError(''); setStep(next) }

  async function choosePrinter() {
    if (choice.startsWith('existing:')) {
      setPrinter(existing.find(item => item.id === choice.slice(9)))
      setTest('idle')
      return go('test')
    }
    const uri = choice === 'link' ? link.trim() : choice.slice(6)
    const name = choice === 'link' ? `Printer at ${uri.replace(/^[a-z]+:\/\//i, '').split(/[/:]/)[0]}` : found.find(item => item.uri === uri)?.name ?? 'Printer'
    if (preview) {
      setPrinter({ id: 'preview', name, ippUri: uri } as Printer)
      setTest('idle')
      return go('test')
    }
    setBusy(true)
    setError('')
    try {
      // Adding checks the printer answers, so a wrong link fails here with a clear message.
      const added = await api.addIppPrinter(name, uri, login)
      setExisting(current => [...current, added])
      setChoice(`existing:${added.id}`)
      setPrinter(added)
      setTest('idle')
      go('test')
    } catch (e) {
      setError(e instanceof Error ? `printLe couldn't reach that printer. ${e.message}` : "printLe couldn't reach that printer.")
    } finally {
      setBusy(false)
    }
  }

  async function sendTest() {
    if (!printer) return
    setTest('sending')
    setTestError('')
    try {
      if (preview) await new Promise(resolve => setTimeout(resolve, 900))
      else await api.printTestPage(printer.id)
      setTest('sent')
    } catch (e) {
      setTestError(e instanceof Error ? e.message : 'The printer did not accept the test page.')
      setTest('failed')
    }
  }

  async function save() {
    const holdJobs = home ? false : hold
    const quotaEnabled = home ? false : limited
    setBusy(true)
    setError('')
    try {
      if (!preview) {
        if (base && quotaEnabled && limit !== base.defaultMonthlyPageQuota) {
          const { defaultMonthlyPageQuota: _unused, updatedAt: _at, setupCompleted: _s, holdJobs: _h, quotaEnabled: _q, signupMode: _m, allowedEmails: _a, defaultPrinterId: _d, ...rest } = base
          await api.updateSettings({ ...rest, defaultMonthlyPageQuota: limit })
        }
        await api.updateWorkflow({
          holdJobs: holdJobs || !printer,
          quotaEnabled,
          signupMode: signup,
          allowedEmails: signup === 'LIST' ? emailsFrom(allowed) : [],
          defaultPrinterId: printer?.id ?? null,
        })
        await api.finishSetup()
      }
      go('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your settings')
    } finally {
      setBusy(false)
    }
  }

  async function skipAll() {
    setBusy(true)
    try { if (!preview) await api.finishSetup(); onDone() } catch (e) { setError(e instanceof Error ? e.message : 'Could not skip setup') } finally { setBusy(false) }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(signupLink); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch { setCopied(false) }
  }

  const linkProblem = printerLinkError(link)
  const listEmpty = signup === 'LIST' && emailsFrom(allowed).length === 0

  let body: ReactNode = null
  let primary: { label: string; disabled?: boolean; action: () => void } = { label: 'Continue', action: () => {} }
  let secondary: { label: string; action: () => void } | undefined

  if (step === 'mode') {
    body = <>
      <Heading title="How will you use printLe?" lede="Pick a starting point. You can change any of this later in Settings." />
      <div className="grid gap-2.5" role="radiogroup" aria-label="How printLe will be used">
        <label className={choiceClass(home)}>
          <input type="radio" name="mode" className="accent-brand mt-1 size-4" checked={home} onChange={() => setHome(true)} />
          <span className="grid gap-0.5"><span className="font-medium">At home</span><span className="text-muted-foreground text-sm">Documents print as soon as they're uploaded, with no page limits. For example, a family sharing one printer.</span></span>
        </label>
        <label className={choiceClass(!home)}>
          <input type="radio" name="mode" className="accent-brand mt-1 size-4" checked={!home} onChange={() => setHome(false)} />
          <span className="grid gap-0.5"><span className="font-medium">Custom</span><span className="text-muted-foreground text-sm">Choose how documents are released and how much people can print. For example, a 10-person office or a dental clinic front desk.</span></span>
        </label>
      </div>
      {!home && <div className="grid gap-4 rounded-lg border border-border p-4">
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" className="accent-brand mt-1 size-4" checked={hold} onChange={event => setHold(event.target.checked)} />
          <span className="grid gap-0.5"><span className="font-medium">Hold documents until released</span><span className="text-muted-foreground text-sm">{hold ? 'Documents wait in the queue until the person taps Print, so nothing sits in the tray.' : 'Documents print on your printer as soon as they are uploaded.'}</span></span>
        </label>
        <div className="border-t border-border" />
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" className="accent-brand mt-1 size-4" checked={limited} onChange={event => setLimited(event.target.checked)} />
          <span className="grid gap-0.5"><span className="font-medium">Monthly page limit</span><span className="text-muted-foreground text-sm">{limited ? `Each person can print ${limit} pages a month.` : 'Everyone can print as much as they like.'}</span></span>
        </label>
        {limited && <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="icon-sm" aria-label="Fewer pages" onClick={() => setLimit(value => Math.max(10, value - 10))}>−</Button>
            <div className="w-24"><Input id="wizard-limit" type="number" min={10} max={1000000} step={10} value={limit} aria-label="Pages per person each month" onChange={event => setLimit(Math.max(1, Math.round(Number(event.target.value)) || 1))} /></div>
            <Button type="button" variant="outline" size="icon-sm" aria-label="More pages" onClick={() => setLimit(value => Math.min(1000000, value + 10))}>+</Button>
            <span className="text-muted-foreground text-sm">pages per person, per month</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[50, 100, 250, 500].map(value => <Button key={value} type="button" size="sm" variant={limit === value ? 'default' : 'outline'} aria-pressed={limit === value} onClick={() => setLimit(value)}>{value}</Button>)}
          </div>
          <p className="text-muted-foreground m-0 text-xs">A 10-person office at {limit} pages each is up to {(limit * 10).toLocaleString()} pages a month, about {Math.ceil(limit * 10 / 500)} reams of paper. You can give individual people or groups more later.</p>
        </div>}
      </div>}
    </>
    primary = { label: 'Continue', action: () => go('printer') }
  }

  if (step === 'printer') {
    const uri = choice === 'link' ? link : choice.slice(6)
    const choose = (value: string) => { setLogin(undefined); setChoice(value) }
    body = <>
      <Heading title="Add your printer" lede="Make sure the printer is switched on and connected to the same network as printLe." />
      <div className="text-muted-foreground flex items-center gap-2 text-sm" aria-live="polite">
        {scanning
          ? <><span className="bg-brand size-2 animate-pulse rounded-full" />Looking for printers on your network…</>
          : <>{found.length ? `Found ${found.length} ${found.length === 1 ? 'printer' : 'printers'}.` : 'No printers found automatically.'}<button type="button" className="text-brand font-medium underline-offset-4 hover:underline" onClick={() => void search()}>Search again</button></>}
      </div>
      {!scanning && <div className="grid gap-2" role="radiogroup" aria-label="Printer">
        {existing.map(item => <PrinterChoice key={item.id} value={`existing:${item.id}`} choice={choice} onChoose={choose} title={item.name} detail={item.ippUri ?? ''} encrypted={/^ipps:/i.test(item.ippUri ?? '')} note="Already added" />)}
        {found.map(item => <PrinterChoice key={item.uri} value={`found:${item.uri}`} choice={choice} onChoose={choose} title={item.name} detail={item.uri} encrypted={item.encrypted} note={item.color ? 'Color' : 'Black & white'} />)}
        <PrinterChoice value="link" choice={choice} onChoose={choose} title="My printer isn't listed" detail="Type its link instead" />
      </div>}
      {!scanning && choice === 'link' && <div className="grid gap-2">
        <Label htmlFor="wizard-printer-link">Printer link</Label>
        <p className="text-muted-foreground m-0 text-xs">Supports ipp://, ipps://, http:// and https:// links, for example ipps://192.168.1.50/ipp/print</p>
        <Input id="wizard-printer-link" value={link} placeholder="ipps://192.168.1.50/ipp/print" autoComplete="off" spellCheck={false} aria-invalid={Boolean(linkProblem) || undefined} onChange={event => { setLink(event.target.value); if (login) setLogin({ username: '', password: '' }) }} />
        {linkProblem && <p className="text-destructive m-0 text-sm" role="alert">{linkProblem}</p>}
      </div>}
      {!preview && !scanning && !choice.startsWith('existing:') && <PrinterAuth uri={uri} login={login} onChange={setLogin} />}
    </>
    const ready = !scanning && (!login || (!printerAuthProblem(uri) && !!login.username.trim() && !!login.password.trim())) && (choice.startsWith('existing:') || choice.startsWith('found:') || (choice === 'link' && PRINTER_LINK.test(link.trim())))
    primary = { label: busy ? 'Connecting…' : 'Continue', disabled: !ready || busy, action: () => void choosePrinter() }
  }

  if (step === 'test') {
    body = <>
      <Heading title="Print a test page" lede={<>Send one page to <b className="text-foreground">{printer?.name}</b> to check everything works.</>} />
      {test === 'idle' && <TestSheet>printLe test page</TestSheet>}
      {test === 'sending' && <TestSheet>Sending…</TestSheet>}
      {test === 'sent' && <Alert variant="success"><AlertDescription><b>Sent to the printer.</b> Did a page come out of the printer?</AlertDescription></Alert>}
      {test === 'failed' && <>
        <Alert variant="destructive"><AlertDescription><b>The printer didn't take the test page.</b> {testError} Check it's switched on, has paper, and is on the same network.</AlertDescription></Alert>
        <div><button type="button" className="text-brand text-sm font-medium underline-offset-4 hover:underline" onClick={() => go('printer')}>Choose a different printer</button></div>
      </>}
    </>
    if (test === 'sent') {
      primary = { label: 'Yes, it printed', action: () => go('signup') }
      secondary = { label: 'No page came out', action: () => { setTestError('The printer accepted the page but nothing came out.'); setTest('failed') } }
    } else {
      primary = { label: test === 'sending' ? 'Sending…' : test === 'failed' ? 'Try again' : 'Print test page', disabled: test === 'sending', action: () => void sendTest() }
      if (test !== 'sending') secondary = { label: 'Skip for now', action: () => go('signup') }
    }
  }

  if (step === 'signup') {
    body = <>
      <Heading title="Who can sign up?" lede={`${home ? 'The people in your household' : 'Your team'} create their own accounts on the printLe sign-in page. No emails are sent.`} />
      <div className="grid gap-2.5" role="radiogroup" aria-label="Who can sign up">
        {([
          ['LIST', 'Only people I list', 'Someone can sign up only with an email address on your list.'],
          ['OPEN', 'Anyone with the link', 'Anyone who can reach printLe can make an account. Best for a household or a small, trusted office.'],
          ['NONE', 'Only me for now', 'No one can sign up. You can add people later in Users & Reports.'],
        ] as const).map(([value, title, copy]) => (
          <label key={value} className={choiceClass(signup === value)}>
            <input type="radio" name="signup" className="accent-brand mt-1 size-4" checked={signup === value} onChange={() => setSignup(value)} />
            <span className="grid gap-0.5"><span className="font-medium">{title}</span><span className="text-muted-foreground text-sm">{copy}</span></span>
          </label>
        ))}
      </div>
      {signup === 'LIST' && <div className="grid gap-2">
        <Label htmlFor="wizard-allowed">Allowed email addresses</Label>
        <p className="text-muted-foreground m-0 text-xs">One per line, or separated by commas. Email addresses aren't checked: whoever signs up first with a listed address gets that account.</p>
        <textarea id="wizard-allowed" className="border-input bg-background min-h-24 rounded-md border px-3 py-2 text-sm" placeholder={'alex@example.com\njordan@example.com'} value={allowed} onChange={event => setAllowed(event.target.value)} />
      </div>}
      {signup !== 'NONE' && <div className="grid gap-2 rounded-lg border border-border p-3.5">
        <span className="font-medium">Share this sign-up link</span>
        <span className="text-muted-foreground text-sm">Send it in a group chat, or print it and stick it by the printer.</span>
        <div className="flex flex-wrap items-center gap-2">
          <code className="bg-muted min-w-0 flex-1 rounded-md px-3 py-2 text-sm break-all">{signupLink}</code>
          <Button type="button" variant="outline" size="sm" onClick={() => void copyLink()}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy'}</Button>
        </div>
      </div>}
    </>
    primary = { label: busy ? 'Saving…' : 'Continue', disabled: busy || listEmpty, action: () => void save() }
  }

  if (step === 'done') {
    const people = emailsFrom(allowed).length
    const prints = home || !hold || !printer ? (printer ? 'Prints right away' : 'Held until released') : 'Held until released at the printer'
    body = <>
      <Heading title="You're all set" lede="printLe is ready. Upload a PDF from any phone or computer on your network." />
      <dl className="bg-muted/60 m-0 grid gap-2 rounded-lg p-4 text-sm">
        <Row label="Printing" value={home || !hold ? (printer ? 'Prints right away' : 'Held until released (no printer yet)') : prints} />
        <Row label="Page limit" value={!home && limited ? `${limit} pages per person a month` : 'No limit'} />
        <Row label="Printer" value={printer ? printer.name : 'None yet'} />
        <Row label="Sign-up" value={signup === 'OPEN' ? 'Anyone with the link' : signup === 'NONE' ? 'Only you for now' : `${people} ${people === 1 ? 'person' : 'people'} on the list`} />
      </dl>
    </>
    primary = { label: 'Go to print queue', action: onDone }
  }

  return (
    <main className="bg-background text-foreground flex min-h-svh flex-col items-center gap-6 px-4 py-10">
      <PrintleLogo className="h-auto w-28" />
      <section aria-label="Set up printLe" className="bg-card w-full max-w-xl overflow-hidden rounded-xl border border-border shadow-sm">
        <ol className="m-0 flex list-none gap-1.5 px-6 pt-5 pb-0" aria-label="Progress">
          {Array.from({ length: TOTAL }, (_, n) => <li key={n} className={n <= index + 1 || step === 'done' ? 'bg-brand h-1 flex-1 rounded-full' : 'bg-muted h-1 flex-1 rounded-full'} />)}
        </ol>
        <p className="text-muted-foreground m-0 px-6 pt-4 text-xs font-medium tracking-wide uppercase">{step === 'done' ? 'Setup complete' : `Step ${index + 2} of ${TOTAL}`}</p>
        <div className="grid gap-4 px-6 pt-1.5 pb-6">
          {body}
          {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        </div>
        <footer className="flex flex-wrap items-center gap-2 border-t border-border px-6 py-3.5">
          {step !== 'mode' && step !== 'done' && <Button type="button" variant="ghost" onClick={() => go(STEPS[index - 1])}>Back</Button>}
          {step === 'mode' && <Button type="button" variant="ghost" disabled={busy} onClick={() => void skipAll()}>Set up later</Button>}
          <span className="flex-1" />
          {secondary && <Button type="button" variant="ghost" onClick={secondary.action}>{secondary.label}</Button>}
          <Button type="button" disabled={primary.disabled} onClick={primary.action}>{primary.label}</Button>
        </footer>
      </section>
    </main>
  )
}

function Heading({ title, lede }: { title: string; lede: ReactNode }) {
  return <div className="grid gap-1.5"><h1 className="m-0 text-2xl font-semibold tracking-tight text-balance">{title}</h1><p className="text-muted-foreground m-0">{lede}</p></div>
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{label}</dt><dd className="m-0 text-right font-medium">{value}</dd></div>
}

function TestSheet({ children }: { children: ReactNode }) {
  return <div className="bg-card text-muted-foreground mx-auto grid aspect-[210/297] w-28 place-items-center rounded border border-border p-3 text-center text-xs shadow-md">{children}</div>
}

function PrinterChoice({ value, choice, onChoose, title, detail, encrypted, note }: { value: string; choice: string; onChoose: (value: string) => void; title: string; detail: string; encrypted?: boolean; note?: string }) {
  return (
    <label className={choiceClass(choice === value)}>
      <input type="radio" name="printer" className="accent-brand mt-1 size-4" checked={choice === value} onChange={() => onChoose(value)} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex items-center gap-2 font-medium">{value !== 'link' && <PrinterIcon className="text-muted-foreground size-4" aria-hidden="true" />}{title}</span>
        <span className="text-muted-foreground text-xs break-all">{detail}</span>
      </span>
      {value !== 'link' && <span className="flex flex-col items-end gap-1">
        <Badge variant={encrypted ? 'success' : 'secondary'} shape="pill">{encrypted && <Lock aria-hidden="true" />}{encrypted ? 'Encrypted' : 'Not encrypted'}</Badge>
        {note && <span className="text-muted-foreground text-xs">{note}</span>}
      </span>}
    </label>
  )
}
