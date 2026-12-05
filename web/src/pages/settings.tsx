import { FormEvent, useEffect, useState } from 'react'
import { api, CurrentUser, type Workflow, Diagnostics, InstanceSettings, Printer } from '@/api'
import { Input } from '@/components/ui/input'
import { MetricCard } from '@/components/ui/metric-card'
import { OptionSelect as Select } from '@/components/ui/select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Form } from '@/components/ui/form'
import { Field } from '@/components/ui/field'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { MetricStripSkeleton } from '@/components/ui/skeleton'
import { previewSettings } from '@/lib/preview-data'
import { message } from '@/lib/format'

export function SettingsPage({ user, preview }: { user: CurrentUser; preview: boolean }) {
  return (
    <main className="page grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-muted-foreground mt-1 text-sm">Print rules for everyone, and the health of this server.</p>
      </div>
      <SettingsWorkflow preview={preview} />
      <SettingsPolicy user={user} preview={preview} />
      <section className="grid gap-3" aria-labelledby="system-status-heading">
        <h2 id="system-status-heading" className="text-base font-semibold">System status</h2>
        <SettingsDiagnostics user={user} preview={preview} />
      </section>
    </main>
  )
}
function SettingsWorkflow({ preview }: { preview: boolean }) {
  const [printers, setPrinters] = useState<Printer[]>([])
  const [value, setValue] = useState<Workflow>({ holdJobs: true, quotaEnabled: true, signupMode: 'NONE', allowedEmails: [], defaultPrinterId: null })
  const [emails, setEmails] = useState('')
  const [notice, setNotice] = useState(''); const [error, setError] = useState('')
  useEffect(() => {
    if (preview) return
    Promise.all([api.settings(), api.printers()]).then(([settings, list]) => {
      setPrinters(list)
      setValue({ holdJobs: settings.holdJobs ?? true, quotaEnabled: settings.quotaEnabled ?? true, signupMode: settings.signupMode ?? 'NONE', allowedEmails: settings.allowedEmails ?? [], defaultPrinterId: settings.defaultPrinterId ?? null })
      setEmails((settings.allowedEmails ?? []).join('\n'))
    }).catch(e => setError(message(e)))
  }, [preview])
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = { ...value, allowedEmails: value.signupMode === 'LIST' ? emails.split(/[\s,;]+/).filter(Boolean) : [] }
    try { if (!preview) await api.updateWorkflow(body); setNotice('Printing and sign-up settings saved.'); setError('') } catch (e) { setNotice(''); setError(message(e)) }
  }
  const set = (patch: Partial<Workflow>) => { setValue(current => ({ ...current, ...patch })); setNotice('') }
  return <Card>
    <CardHeader>
      <CardTitle asChild><h2 className="text-base font-semibold">Printing and sign-up</h2></CardTitle>
      <CardDescription>How documents reach the printer, whether page limits apply, and who can make an account.</CardDescription>
    </CardHeader>
    <CardContent>
      <Form onSubmit={save}>
        <div className="grid gap-5">
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="accent-brand mt-1 size-4" checked={value.holdJobs} onChange={event => set({ holdJobs: event.target.checked })} />
            <span className="grid gap-0.5"><span className="text-sm font-medium">Hold documents until released</span><span className="text-muted-foreground text-sm">{value.holdJobs ? 'Documents wait in the queue until the person taps Print.' : 'Documents print on the printer below as soon as they are uploaded.'}</span></span>
          </label>
          {!value.holdJobs && <Field>Print straight to<Select aria-label="Print straight to" value={value.defaultPrinterId ?? ''} onValueChange={id => set({ defaultPrinterId: id || null })} placeholder="Choose a printer" options={printers.map(item => ({ value: item.id, label: item.name }))} /></Field>}
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="accent-brand mt-1 size-4" checked={value.quotaEnabled} onChange={event => set({ quotaEnabled: event.target.checked })} />
            <span className="grid gap-0.5"><span className="text-sm font-medium">Monthly page limits</span><span className="text-muted-foreground text-sm">{value.quotaEnabled ? 'People are limited to the default below, or their own or group allowance.' : 'Everyone can print as much as they like.'}</span></span>
          </label>
          <fieldset className="m-0 grid gap-2 border-0 p-0">
            <legend className="mb-1 text-sm font-medium">Who can sign up</legend>
            {([['LIST', 'Only people on the list'], ['OPEN', 'Anyone with the link'], ['NONE', 'No one. Admins add people.']] as const).map(([mode, label]) => (
              <label key={mode} className="flex cursor-pointer items-center gap-3 text-sm">
                <input type="radio" name="signup-mode" className="accent-brand size-4" checked={value.signupMode === mode} onChange={() => set({ signupMode: mode })} />{label}
              </label>
            ))}
          </fieldset>
          {value.signupMode === 'LIST' && <Field>Allowed email addresses<textarea className="border-input bg-background min-h-24 rounded-md border px-3 py-2 text-sm" aria-label="Allowed email addresses" value={emails} onChange={event => { setEmails(event.target.value); setNotice('') }} placeholder={'alex@example.com\njordan@example.com'} /><span className="text-muted-foreground text-xs">Email addresses aren't checked: whoever signs up first with a listed address gets that account.</span></Field>}
          {value.signupMode !== 'NONE' && <p className="text-muted-foreground m-0 text-sm">Sign-up link: <code className="bg-muted rounded px-1.5 py-0.5">{location.origin}/#signup</code></p>}
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {notice && <Alert variant="success"><AlertDescription>{notice}</AlertDescription></Alert>}
          <div><Button type="submit">Save</Button></div>
        </div>
      </Form>
    </CardContent>
  </Card>
}
function SettingsDiagnostics({ user, preview }: { user: CurrentUser; preview: boolean }) {
  const [diagnostics, setDiagnostics] = useState<Diagnostics | undefined>(preview ? { database: 'ok', storage: 'ok', printing: 'IPP', registeredPrinters: 5 } : undefined)
  const [error, setError] = useState('')
  useEffect(() => { if (!preview && user.role === 'ADMIN') api.diagnostics().then(value => { setDiagnostics(value); setError('') }).catch(e => setError(message(e))) }, [preview, user.role])
  return <div className="grid gap-4">
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {!diagnostics ? <MetricStripSkeleton label="Loading system status" /> : (
      <section aria-label="System status" className="metrics quota-strip">
        <MetricCard
          label="Database"
          value={diagnostics.database}
          hint="PostgreSQL connection"
        />
        <MetricCard
          label="Storage"
          value={diagnostics.storage}
          hint="Spool file storage"
        />
        <MetricCard
          label="Protocol"
          value={diagnostics.printing}
          hint="Direct printer connection"
        />
        <MetricCard
          label="Printers"
          value={diagnostics.registeredPrinters}
          hint="Configured IPP endpoints"
        />
      </section>
    )}
  </div>
}
function SettingsPolicy({ user, preview }: { user: CurrentUser; preview: boolean }) {
  const [settings, setSettings] = useState<InstanceSettings>(previewSettings)
  const [colorAllowed, setColorAllowed] = useState(settings.colorPrintingAllowed)
  const [notice, setNotice] = useState(''); const [error, setError] = useState('')
  useEffect(() => { setColorAllowed(settings.colorPrintingAllowed) }, [settings.colorPrintingAllowed])
  useEffect(() => { if (!preview && user.role === 'ADMIN') api.settings().then(value => { setSettings(value); setError('') }).catch(e => setError(message(e))) }, [preview, user.role])
  async function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); const body = { defaultMonthlyPageQuota: Number(data.get('defaultMonthlyPageQuota')), quotaTimezone: data.get('quotaTimezone'), heldJobTtlHours: Number(data.get('heldJobTtlHours')), completedRetentionHours: Number(data.get('completedRetentionHours')), failedRetentionHours: Number(data.get('failedRetentionHours')), maxCopies: Number(data.get('maxCopies')), maxPagesPerJob: Number(data.get('maxPagesPerJob')), colorPrintingAllowed: colorAllowed }
    try { if (!preview) setSettings(await api.updateSettings(body)); setNotice('Instance policy saved.'); setError('') } catch (e) { setError(message(e)) }
  }
  return <div className="grid gap-4">
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    {notice && <Alert variant="success"><AlertDescription>{notice}</AlertDescription></Alert>}
      <Card key={settings.updatedAt}>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle asChild><h2 className="text-base font-semibold">Print and retention policy</h2></CardTitle>
              <CardDescription className="mt-1">Restrictions are enforced before quota is reserved. Retention changes apply during cleanup.</CardDescription>
            </div>
            <Badge variant="secondary">Instance Policy</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <Form onSubmit={savePolicy}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="grid gap-2">
                <Label htmlFor="policy-quota">Default monthly pages</Label>
                <Input id="policy-quota" name="defaultMonthlyPageQuota" type="number" min="1" defaultValue={settings.defaultMonthlyPageQuota} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="policy-timezone">Quota timezone</Label>
                <Input id="policy-timezone" name="quotaTimezone" defaultValue={settings.quotaTimezone} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="policy-ttl">Held job lifetime (hours)</Label>
                <Input id="policy-ttl" name="heldJobTtlHours" type="number" min="1" defaultValue={settings.heldJobTtlHours} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="policy-completed">Completed retention (hours)</Label>
                <Input id="policy-completed" name="completedRetentionHours" type="number" min="1" defaultValue={settings.completedRetentionHours} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="policy-failed">Failed retention (hours)</Label>
                <Input id="policy-failed" name="failedRetentionHours" type="number" min="1" defaultValue={settings.failedRetentionHours} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="policy-copies">Maximum copies</Label>
                <Input id="policy-copies" name="maxCopies" type="number" min="1" max="100" defaultValue={settings.maxCopies} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="policy-pages">Maximum pages per job</Label>
                <Input id="policy-pages" name="maxPagesPerJob" type="number" min="1" max="10000" defaultValue={settings.maxPagesPerJob} required />
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3.5 sm:max-w-md bg-muted/20">
              <div className="grid gap-0.5">
                <strong className="text-sm font-medium">Allow color printing</strong>
                <small className="text-muted-foreground text-xs">Users may submit jobs in color across the fleet.</small>
              </div>
              <Switch checked={colorAllowed} onCheckedChange={setColorAllowed} aria-label="Allow color printing" />
            </div>
            <div className="flex justify-end pt-1">
              <Button type="submit" size="sm">Save instance policy</Button>
            </div>
          </Form>
        </CardContent>
      </Card>
  </div>
}
