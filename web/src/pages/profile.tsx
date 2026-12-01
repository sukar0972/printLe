import { FormEvent, useEffect, useState } from 'react'
import { Check, Shield } from 'lucide-react'
import { api, CurrentUser, Quota } from '@/api'
import { AppDialog, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { MetricCard } from '@/components/ui/metric-card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PrintleLogo } from '@/components/logo'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Form } from '@/components/ui/form'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { MetricStripSkeleton } from '@/components/ui/skeleton'
import { previewQuota } from '@/lib/preview-data'
import { statusLabel } from '@/pages/queue'
import { Fact } from '@/components/common'
import { message } from '@/lib/format'

export function Profile({ user, preview }: { user: CurrentUser; preview: boolean }) {
  const [quota, setQuota] = useState<Quota | undefined>(preview ? previewQuota : undefined)
  const [ready, setReady] = useState(preview)
  const [error, setError] = useState('')
  const [passwordNotice, setPasswordNotice] = useState('')
  const [passwordOpen, setPasswordOpen] = useState(false)
  useEffect(() => {
    if (preview) return
    api.quota().then(setQuota).catch(e => setError(message(e))).finally(() => setReady(true))
  }, [preview])
  const limit = quota?.limit ?? 100
  const remaining = quota?.exempt ? null : quota?.remaining ?? Math.max(0, limit - (quota?.used ?? 0) - (quota?.pending ?? 0))
  const usedPct = quota && !quota.exempt && quota.limit > 0 ? Math.min(100, Math.round(((quota.used + (quota.pending ?? 0)) / quota.limit) * 100)) : 0
  const identifier = String([...user.id].reduce((sum, character) => (sum * 31 + character.charCodeAt(0)) % 10000, 0)).padStart(4, '0')
  return <main className="page grid gap-6">
    <div className="quota-block">
      <div className="alt-content-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">My profile</h1>
          <p className="text-muted-foreground mt-1 text-sm">Your identity, role, and current print allowance.</p>
        </div>
        <nav aria-label="Breadcrumb"><span>Account</span><b>/</b><strong>My profile</strong></nav>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {passwordNotice && <Alert variant="success"><AlertDescription>{passwordNotice}</AlertDescription></Alert>}

      {!ready ? <MetricStripSkeleton label="Loading allowance" /> : quota && <section className="metrics quota-strip" aria-label="Allowance overview">
      <MetricCard
        label="Pages left"
        value={quota.exempt ? '∞' : remaining}
        hint={quota.exempt ? 'Unlimited quota' : `of ${limit} monthly allowance`}
        meter={quota.exempt ? undefined : usedPct}
      />
      <MetricCard
        label="Printed"
        value={quota.used}
        hint="pages processed"
      />
      <MetricCard
        label="Reserved"
        value={quota.pending ?? 0}
        hint="pages awaiting release"
      />
      <MetricCard
        className="max-[800px]:basis-full!"
        label="Role"
        value={statusLabel(user.role)}
        hint={user.role === 'ADMIN' ? 'Full administrative access' : 'Standard printing access'}
      />
      </section>}
    </div>

    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle asChild><h2 className="text-base font-semibold">My print pass</h2></CardTitle>
            <CardDescription>Your pass, membership, and this month&rsquo;s usage.</CardDescription>
          </div>
          <Badge variant={user.role === 'ADMIN' ? 'default' : 'secondary'}>
            <Shield className="size-3.5" />
            {statusLabel(user.role)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="grid gap-8 lg:grid-cols-[400px_1fr] lg:gap-0">
        <div className="lg:pr-10">
          <div className="print-pass">
            <PassFlourish />
            <div className="pass-brand"><PrintleLogo /></div>
            <i className="pass-chip" aria-hidden="true" />
            <div className="pass-number">•••• &nbsp;•••• &nbsp;PL&nbsp;{identifier}</div>
            <div className="pass-meta">
              <div className="pass-name"><small>Member</small><strong>{user.displayName}</strong></div>
            </div>
            <div className="pass-role">{statusLabel(user.role)}</div>
          </div>
        </div>
        <div className="grid content-center gap-6 border-border lg:border-l lg:pl-10">
          <dl className="grid gap-x-12 sm:grid-cols-2">
            <Fact label="Email">{user.email}</Fact>
            <Fact label="Access role"><Badge variant="secondary">{statusLabel(user.role)}</Badge></Fact>
            <Fact label="Monthly allowance">{quota?.exempt ? 'Unlimited' : quota?.limit ?? '—'}</Fact>
            <Fact label="Printed this month">{quota ? `${quota.used} pages` : '—'}</Fact>
            <Fact label="Reserved in queue">{quota ? `${quota.pending} pages` : '—'}</Fact>
          </dl>
          <div className="grid max-w-xl gap-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground font-medium">Quota used</span>
              <span className="font-semibold">{quota ? quota.used : 0}{quota && !quota.exempt ? ` / ${quota.limit}` : ''} ({usedPct}%)</span>
            </div>
            <Progress value={usedPct} aria-label="Quota used" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPasswordOpen(true)}>Change password</Button>
          </div>
        </div>
      </CardContent>
    </Card>
    {passwordOpen && (
      <ChangePasswordDialog
        email={user.email}
        preview={preview}
        onClose={() => setPasswordOpen(false)}
        onChanged={() => { setPasswordOpen(false); setPasswordNotice('Password changed.') }}
      />
    )}

    <section className="grid gap-5" aria-label="Role permissions">
      <div>
        <ChecklistGroup
          title="Role permissions"
          items={user.role === 'ADMIN'
            ? ['Direct document release', 'Printer & fleet management', 'User directory & group quotas']
            : ['Direct document release', 'Personal queue tracking', 'Automatic allowance renewal']}
        />
      </div>
    </section>
  </main>
}
function ChecklistGroup({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <ul className="grid gap-1.5">
        {items.map((item) => (
          <li key={item} className="flex items-center gap-2.5 text-sm">
            <span className="grid size-4 shrink-0 place-items-center rounded-sm bg-primary text-primary-foreground" aria-hidden="true">
              <Check className="size-3" strokeWidth={3} />
            </span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}
function ChangePasswordDialog({
  email,
  preview,
  onClose,
  onChanged,
}: {
  email: string
  preview: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const next = String(data.get('newPassword'))
    if (next !== String(data.get('confirmPassword'))) {
      setError('New passwords do not match')
      return
    }
    if (next.length < 12) {
      setError('Use at least 12 characters')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (!preview) await api.changePassword({ currentPassword: data.get('currentPassword'), newPassword: next })
      onChanged()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <AppDialog labelledBy="change-password-title" onClose={onClose}>
      <Form noValidate onSubmit={submit}>
        <div className="grid gap-1.5">
          <p className="text-muted-foreground text-xs font-medium tracking-widest uppercase">Account</p>
          <DialogTitle id="change-password-title">Change password</DialogTitle>
          <p className="text-muted-foreground m-0 text-sm">Use at least 12 characters. This updates the password for {email}.</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-current-password">Current password</Label>
          <Input id="profile-current-password" name="currentPassword" type="password" autoComplete="current-password" required autoFocus />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-new-password">New password</Label>
          <Input id="profile-new-password" name="newPassword" type="password" autoComplete="new-password" minLength={12} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-confirm-password">Confirm new password</Label>
          <Input id="profile-confirm-password" name="confirmPassword" type="password" autoComplete="new-password" minLength={12} required />
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="sm" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
        </div>
      </Form>
    </AppDialog>
  )
}
function PassFlourish() {
  return <svg className="pass-flourish" viewBox="0 0 200 200" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth=".6">
      {Array.from({ length: 14 }, (_, i) => <ellipse key={i} cx="100" cy="100" rx="94" ry="40" transform={`rotate(${i * (180 / 14)} 100 100)`} />)}
    </g>
  </svg>
}
