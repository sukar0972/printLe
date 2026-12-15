import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Check, Copy, Eye, EyeOff, RefreshCw, X } from 'lucide-react'
import type { Group, ManagedUser } from '@/api'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { AppDialog, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export type NewUser = { displayName: string; email: string; password: string; role: string }
export type NewGroup = { name: string; monthlyPageQuota: number | null }

const ROLES = [
  { value: 'USER', label: 'User', copy: 'Uploads and releases their own print jobs.' },
  { value: 'MANAGER', label: 'Manager', copy: 'Also sees users, groups and print reports.' },
  { value: 'ADMIN', label: 'Admin', copy: 'Full access, including printers and settings.' },
]

function generatePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint32Array(16))
  return Array.from(bytes, value => alphabet[value % alphabet.length]).join('')
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('') || '?'
}

function FlowShell({ label, title, steps, step, error, onClose, children, footer, onSubmit }: {
  label: string
  title: string
  steps: string[]
  step: number
  error: string
  onClose: () => void
  children: ReactNode
  footer: ReactNode
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return <AppDialog label={label} onClose={onClose}>
    <form className="grid gap-5" noValidate onSubmit={onSubmit}>
      <div className="flex items-start justify-between gap-4">
        <div className="grid gap-1">
          <p className="text-muted-foreground m-0 text-xs font-medium">Step {step + 1} of {steps.length}</p>
          <DialogTitle>{title}</DialogTitle>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button>
      </div>
      <ol className="m-0 flex list-none gap-2 p-0" aria-label="Progress">
        {steps.map((name, index) => (
          <li key={name} className="grid flex-1 gap-1.5" aria-current={index === step ? 'step' : undefined}>
            <span className={index <= step ? 'bg-brand h-1 rounded-full' : 'bg-muted h-1 rounded-full'} />
            <span className={index === step ? 'text-foreground text-xs font-medium' : 'text-muted-foreground text-xs'}>{name}</span>
          </li>
        ))}
      </ol>
      <div className="grid min-h-64 content-start gap-4">{children}</div>
      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-4">{footer}</div>
    </form>
  </AppDialog>
}

function TextRow({ id, label, hint, ...props }: React.ComponentProps<typeof Input> & { id: string; label: string; hint?: string }) {
  return <div className="grid gap-2">
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} {...props} />
    {hint && <p className="text-muted-foreground m-0 text-xs">{hint}</p>}
  </div>
}

function CheckList({ items, selected, onToggle, empty }: { items: { id: string; title: string; detail?: string; disabled?: boolean }[]; selected: Set<string>; onToggle: (id: string) => void; empty: string }) {
  if (!items.length) return <p className="text-muted-foreground m-0 text-sm">{empty}</p>
  return <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-border p-1">
    {items.map(item => (
      <label key={item.id} className="hover:bg-muted flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 has-disabled:cursor-default has-disabled:opacity-60">
        <input type="checkbox" className="accent-brand size-4" checked={selected.has(item.id)} disabled={item.disabled} onChange={() => onToggle(item.id)} />
        <span className="grid min-w-0">
          <span className="truncate text-sm font-medium">{item.title}</span>
          {item.detail && <span className="text-muted-foreground truncate text-xs">{item.detail}</span>}
        </span>
      </label>
    ))}
  </div>
}

function toggle(set: Set<string>, id: string) {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

export function AddUserFlow({ groups, onClose, onCreate }: { groups: Group[]; onClose: () => void; onCreate: (user: NewUser, groupIds: string[]) => Promise<void> }) {
  const [step, setStep] = useState(0)
  const [user, setUser] = useState<NewUser>({ displayName: '', email: '', password: generatePassword(), role: 'USER' })
  const [groupIds, setGroupIds] = useState<Set<string>>(new Set())
  const [showPassword, setShowPassword] = useState(true)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (key: keyof NewUser) => (event: React.ChangeEvent<HTMLInputElement>) => setUser(current => ({ ...current, [key]: event.target.value }))
  const custom = groups.filter(group => !group.builtIn)

  function check() {
    if (step === 0) {
      if (!user.displayName.trim()) return 'Enter a name'
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email.trim())) return 'Enter a valid email address'
    }
    if (step === 2 && user.password.length < 12) return 'Use at least 12 characters'
    return ''
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = check()
    setError(problem)
    if (problem) return
    if (step < 2) { setStep(step + 1); return }
    setBusy(true)
    try { await onCreate({ ...user, displayName: user.displayName.trim(), email: user.email.trim() }, [...groupIds]) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not create the user') }
    finally { setBusy(false) }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(user.password); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { setShowPassword(true) }
  }

  const role = ROLES.find(item => item.value === user.role)
  return <FlowShell label="Add a user" title="Add a user" steps={['Details', 'Access', 'Password']} step={step} error={error} onClose={onClose} onSubmit={submit}
    footer={<>
      {step > 0 ? <Button variant="ghost" onClick={() => { setError(''); setStep(step - 1) }}>Back</Button> : <Button variant="ghost" onClick={onClose}>Cancel</Button>}
      <Button type="submit" variant="brand" disabled={busy}>{step < 2 ? 'Continue' : busy ? 'Creating…' : 'Create user'}</Button>
    </>}>
    {step === 0 && <>
      <TextRow id="new-user-name" label="Full name" autoFocus autoComplete="off" maxLength={120} value={user.displayName} onChange={set('displayName')} placeholder="Alex Morgan" />
      <TextRow id="new-user-email" label="Email" type="email" autoComplete="off" value={user.email} onChange={set('email')} placeholder="alex@example.org" hint="They sign in with this address." />
    </>}
    {step === 1 && <>
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-2 text-sm font-medium">Role <span className="text-muted-foreground font-normal">· what they can manage</span></legend>
        {ROLES.map(item => (
          <label key={item.value} className={item.value === user.role ? 'border-brand bg-brand/5 flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5' : 'hover:bg-muted flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2.5'}>
            <input type="radio" name="role" className="accent-brand mt-0.5 size-4" value={item.value} checked={item.value === user.role} onChange={() => setUser(current => ({ ...current, role: item.value }))} />
            <span className="grid"><span className="text-sm font-medium">{item.label}</span><span className="text-muted-foreground text-xs">{item.copy}</span></span>
          </label>
        ))}
      </fieldset>
      {custom.length > 0 && <div className="grid gap-2">
        <p className="m-0 text-sm font-medium">Groups <span className="text-muted-foreground font-normal">· which printers and how many pages, optional</span></p>
        <CheckList items={custom.map(group => ({ id: group.id, title: group.name, detail: group.monthlyPageQuota == null ? 'Default allowance' : `${group.monthlyPageQuota} pages a month` }))} selected={groupIds} onToggle={id => setGroupIds(current => toggle(current, id))} empty="" />
        <p className="text-muted-foreground m-0 text-xs">Everyone is added to the built-in Everyone group.</p>
      </div>}
    </>}
    {step === 2 && <>
      <div className="grid gap-2">
        <Label htmlFor="new-user-password">Temporary password</Label>
        <div className="flex gap-2">
          <Input id="new-user-password" variant="mono" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={user.password} onChange={set('password')} />
          <Button variant="outline" size="icon" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff /> : <Eye />}</Button>
          <Button variant="outline" size="icon" aria-label="Generate a new password" onClick={() => setUser(current => ({ ...current, password: generatePassword() }))}><RefreshCw /></Button>
          <Button variant="outline" size="icon" aria-label={copied ? 'Copied' : 'Copy password'} onClick={() => void copy()}>{copied ? <Check /> : <Copy />}</Button>
        </div>
        <p className="text-muted-foreground m-0 text-xs">Share it privately. They’ll be asked to choose a new one when they first sign in.</p>
      </div>
      <div className="bg-muted/60 grid gap-3 rounded-lg p-4">
        <div className="flex items-center gap-3">
          <span className="bg-brand flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white" aria-hidden="true">{initials(user.displayName)}</span>
          <span className="grid min-w-0"><strong className="truncate text-sm">{user.displayName}</strong><span className="text-muted-foreground truncate text-xs">{user.email}</span></span>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-2 text-xs">
          <div><dt className="text-muted-foreground">Role</dt><dd className="m-0 font-medium">{role?.label}</dd></div>
          <div><dt className="text-muted-foreground">Groups</dt><dd className="m-0 font-medium">{['Everyone', ...custom.filter(group => groupIds.has(group.id)).map(group => group.name)].join(', ')}</dd></div>
        </dl>
      </div>
    </>}
  </FlowShell>
}

export function AddGroupFlow({ users, onClose, onCreate }: { users: ManagedUser[]; onClose: () => void; onCreate: (group: NewGroup, memberIds: string[]) => Promise<void> }) {
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [custom, setCustom] = useState(false)
  const [quota, setQuota] = useState('500')
  const [query, setQuery] = useState('')
  const [members, setMembers] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const visible = useMemo(() => {
    const text = query.trim().toLowerCase()
    return users.filter(user => !text || user.displayName.toLowerCase().includes(text) || user.email.toLowerCase().includes(text))
  }, [users, query])

  function check() {
    if (step === 0) {
      if (!name.trim()) return 'Enter a group name'
      if (custom && !(Number.isInteger(Number(quota)) && Number(quota) >= 0 && quota.trim() !== '')) return 'Enter a whole number of pages, 0 or more'
    }
    return ''
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = check()
    setError(problem)
    if (problem) return
    if (step < 1) { setStep(1); return }
    setBusy(true)
    try { await onCreate({ name: name.trim(), monthlyPageQuota: custom ? Number(quota) : null }, [...members]) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not create the group') }
    finally { setBusy(false) }
  }

  const allowance = (value: boolean, title: string, copy: string) => (
    <label className={custom === value ? 'border-brand bg-brand/5 flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5' : 'hover:bg-muted flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2.5'}>
      <input type="radio" name="allowance" className="accent-brand mt-0.5 size-4" checked={custom === value} onChange={() => setCustom(value)} />
      <span className="grid"><span className="text-sm font-medium">{title}</span><span className="text-muted-foreground text-xs">{copy}</span></span>
    </label>
  )

  return <FlowShell label="Add a group" title="Add a group" steps={['Group', 'Members']} step={step} error={error} onClose={onClose} onSubmit={submit}
    footer={<>
      {step > 0 ? <Button variant="ghost" onClick={() => { setError(''); setStep(0) }}>Back</Button> : <Button variant="ghost" onClick={onClose}>Cancel</Button>}
      <Button type="submit" variant="brand" disabled={busy}>{step < 1 ? 'Continue' : busy ? 'Creating…' : members.size ? `Create group · ${members.size} ${members.size === 1 ? 'member' : 'members'}` : 'Create group'}</Button>
    </>}>
    {step === 0 && <>
      <TextRow id="new-group-name" label="Group name" autoFocus autoComplete="off" maxLength={120} value={name} onChange={event => setName(event.target.value)} placeholder="Design studio" hint="Used for printer access and shared page allowances." />
      <fieldset className="m-0 grid gap-2 border-0 p-0">
        <legend className="mb-2 text-sm font-medium">Monthly page allowance</legend>
        {allowance(false, 'Use the default', 'Members keep the allowance set in Settings.')}
        {allowance(true, 'Set an allowance for this group', 'If a member is in several groups, the highest allowance applies. A personal allowance overrides groups.')}
        {custom && <div className="flex items-center gap-2 pl-7">
          <Input aria-label="Pages a month" className="w-28" inputMode="numeric" value={quota} onChange={event => setQuota(event.target.value.replace(/[^\d]/g, ''))} />
          <span className="text-muted-foreground text-sm">pages a month</span>
        </div>}
      </fieldset>
    </>}
    {step === 1 && <>
      <div>
        <Input type="search" aria-label="Search users" autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by name or email" />
      </div>
      <CheckList items={visible.map(user => ({ id: user.id, title: user.displayName, detail: user.email }))} selected={members} onToggle={id => setMembers(current => toggle(current, id))} empty={users.length ? 'No users match your search.' : 'There are no users yet.'} />
      <p className="text-muted-foreground m-0 text-xs">Optional. You can add or remove members later.</p>
    </>}
  </FlowShell>
}
