import { FormEvent, useEffect, useState } from 'react'
import { api, type SignupMode } from '@/api'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input as TextField } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Clock } from 'lucide-react'
import { SetupDialog, looksLikeEmail } from './setup-dialog'
import { PrintleLogo } from '@/components/logo'
import { ThemeToggle } from './theme-toggle'
import type { LoginProps } from './types'

export { SetupDialog, looksLikeEmail }
export type { LoginProps }

function isSetupPreview(hash = typeof location === 'undefined' ? '' : location.hash) {
  return hash.startsWith('#setup')
}

export function Login({ onLogin, theme, notice, onBack }: LoginProps) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [setupPreview, setSetupPreview] = useState(isSetupPreview)
  const [setupRequired, setSetupRequired] = useState<boolean | null>(setupPreview ? true : null)
  const [signupMode, setSignupMode] = useState<SignupMode>('NONE')
  // The sign-up link people are given ends in #signup and opens the form straight away.
  const [creating, setCreating] = useState(() => typeof location !== 'undefined' && location.hash === '#signup')

  useEffect(() => {
    const sync = () => setSetupPreview(isSetupPreview())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  useEffect(() => {
    if (setupPreview) {
      setSetupRequired(true)
      return
    }
    api.setup()
      .then((status) => { setSetupRequired(status.required); setSignupMode(status.signup ?? 'NONE') })
      .catch(() => setSetupRequired(false))
  }, [setupPreview])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const email = String(data.get('email')).trim()
    if (!looksLikeEmail(email)) {
      setError('Enter a valid email address')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api.login(email, String(data.get('password')))
      await onLogin()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in')
    } finally {
      setBusy(false)
    }
  }

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const displayName = String(data.get('displayName')).trim()
    const email = String(data.get('email')).trim()
    const password = String(data.get('password'))
    if (!displayName) return setError('Enter your name')
    if (!looksLikeEmail(email)) return setError('Enter a valid email address')
    if (password.length < 12) return setError('Use at least 12 characters for your password')
    if (password !== String(data.get('confirm'))) return setError('Passwords do not match')
    setBusy(true)
    setError('')
    try {
      await api.signup({ displayName, email, password })
      await api.login(email, password)
      if (location.hash === '#signup') history.replaceState(null, '', location.pathname)
      await onLogin()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create your account')
    } finally {
      setBusy(false)
    }
  }

  if (setupRequired) {
    return (
      <main className="flex min-h-svh flex-col bg-background text-foreground">
        <header className="topbar">
          <div>
            <span className="brand-logo h-7 w-auto">
              <PrintleLogo />
            </span>
          </div>
          <ThemeToggle theme={theme} />
        </header>
        <div className="flex flex-1 items-center justify-center p-6">
          <SetupDialog preview={setupPreview} onComplete={onLogin} />
        </div>
      </main>
    )
  }

  return (
    <main className="relative flex min-h-svh flex-col items-center justify-center gap-7 bg-background px-4 py-12 text-foreground">
      <div className="absolute top-3 right-3">
        <ThemeToggle theme={theme} />
      </div>
      <PrintleLogo className="h-auto w-36" />
      {creating && signupMode !== 'NONE' ? (
        <form aria-label="Create an account" className="grid w-full max-w-sm gap-4 rounded-xl border bg-card p-8 shadow-sm" noValidate onSubmit={createAccount}>
          <div className="grid gap-1.5">
            <h1 className="m-0 text-xl font-semibold tracking-tight">Create an account</h1>
            <p className="text-muted-foreground m-0 text-sm">
              {signupMode === 'LIST' ? 'Use the email address your administrator added to the sign-up list.' : 'Anyone on this network can make an account.'}
            </p>
          </div>
          <div className="grid gap-2"><Label htmlFor="signup-name">Your name</Label><TextField id="signup-name" name="displayName" autoComplete="name" maxLength={80} required autoFocus /></div>
          <div className="grid gap-2"><Label htmlFor="signup-email">Email</Label><TextField id="signup-email" name="email" type="email" autoComplete="email" placeholder="you@example.org" required /></div>
          <div className="grid gap-2"><Label htmlFor="signup-password">Password</Label><TextField id="signup-password" name="password" type="password" autoComplete="new-password" minLength={12} required /><p className="text-muted-foreground m-0 text-xs">At least 12 characters.</p></div>
          <div className="grid gap-2"><Label htmlFor="signup-confirm">Confirm password</Label><TextField id="signup-confirm" name="confirm" type="password" autoComplete="new-password" required /></div>
          {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
          <Button type="submit" variant="brand" size="lg" className="w-full" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</Button>
        </form>
      ) : (
      <form
        aria-label="Sign in"
        className="grid w-full max-w-sm gap-4 rounded-xl border bg-card p-8 shadow-sm"
        noValidate
        onSubmit={submit}
      >
        <div className="grid gap-1.5">
          <h1 className="m-0 text-xl font-semibold tracking-tight">Welcome back</h1>
          <p className="text-muted-foreground m-0 text-sm">Sign in to print and release your documents.</p>
        </div>
        {notice && (
          <div role="status" className="flex items-center gap-2.5 rounded-md bg-brand/10 px-3 py-2.5 text-sm text-foreground">
            <Clock className="size-4 shrink-0 text-brand" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}
        <div className="grid gap-2">
          <Label htmlFor="login-email">Email</Label>
          <TextField
            id="login-email"
            name="email"
            type="email"
            autoComplete="username"
            placeholder="you@example.org"
            required
            autoFocus
            aria-invalid={error.includes('email') || undefined}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="login-password">Password</Label>
          <TextField
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" variant="brand" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      )}
      {signupMode !== 'NONE' ? (
        <p className="text-muted-foreground m-0 text-sm">
          {creating ? 'Already have an account? ' : 'New here? '}
          <button type="button" className="font-medium text-foreground underline-offset-4 hover:underline" onClick={() => { setCreating(!creating); setError('') }}>{creating ? 'Sign in' : 'Create an account'}</button>
        </p>
      ) : <p className="text-muted-foreground m-0 text-sm">Forgot your password? Ask your administrator.</p>}
      {onBack && (
        <button type="button" className="text-muted-foreground text-sm underline-offset-4 hover:underline" onClick={onBack}>Back to printing</button>
      )}
      {import.meta.env.DEV && (
        <a href="#preview" className="text-muted-foreground text-xs underline-offset-4 hover:underline">
          Open dashboard preview
        </a>
      )}
    </main>
  )
}
