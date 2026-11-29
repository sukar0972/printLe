import { FormEvent, useEffect, useState } from 'react'
import { api } from '@/api'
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

export function Login({ onLogin, theme, notice }: LoginProps) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [setupPreview, setSetupPreview] = useState(isSetupPreview)
  const [setupRequired, setSetupRequired] = useState<boolean | null>(setupPreview ? true : null)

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
      .then((status) => setSetupRequired(status.required))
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
      <form
        aria-label="Sign in"
        className="grid w-full max-w-sm gap-4 rounded-xl border bg-card p-8 shadow-sm"
        noValidate
        onSubmit={submit}
      >
        <div className="grid gap-1.5">
          <h1 className="m-0 text-xl font-semibold tracking-tight">Welcome back</h1>
          <p className="text-muted-foreground m-0 text-sm">Use the account your administrator gave you.</p>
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
      <p className="text-muted-foreground m-0 text-sm">Forgot your password? Ask your administrator.</p>
      {import.meta.env.DEV && (
        <a href="#preview" className="text-muted-foreground text-xs underline-offset-4 hover:underline">
          Open dashboard preview
        </a>
      )}
    </main>
  )
}
