import { CheckboxField, Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export type PrinterLogin = { username: string; password: string }

export function printerAuthProblem(uri: string, protocol = location.protocol) {
  if (protocol !== 'https:') return 'Open printLe over HTTPS to enter printer credentials.'
  if (!/^(ipps|https):\/\/[^/\s]+/i.test(uri.trim())) return 'Use an ipps:// or https:// printer link for authentication.'
  return ''
}

export function PrinterAuth({ uri, login, onChange, replace }: {
  replace?: boolean
  uri: string
  login?: PrinterLogin
  onChange: (login?: PrinterLogin) => void
}) {
  const problem = printerAuthProblem(uri)
  return <div className="grid gap-3">
    {!replace && <CheckboxField checked={!!login} onCheckedChange={checked => onChange(checked ? { username: '', password: '' } : undefined)}>
      Use printer username and password
    </CheckboxField>}
    {login && (problem ? <p role="alert" className="text-destructive text-sm">{problem}</p> : <>
      <Field>Printer username<Input required autoComplete="off" maxLength={255} pattern="[^:]+" value={login.username}
        onChange={event => onChange({ ...login, username: event.target.value })} /></Field>
      <Field>Printer password<Input required type="password" autoComplete="new-password" maxLength={1024} value={login.password}
        onChange={event => onChange({ ...login, password: event.target.value })} /></Field>
      <p className="muted">Use a print-only account. Everyone allowed to print here shares this account.</p>
      <p className="muted">Some printers allow checks without a valid login. Print a test page after saving to confirm access.</p>
    </>)}
  </div>
}
