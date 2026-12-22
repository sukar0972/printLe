import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, CurrentUser, onSessionExpired, Quota } from '@/api'
import { AppShell } from '@/components/app-shell'
import { AppSidebarBody, SidebarNavGroup } from '@/components/app-sidebar'
import { Login } from '@/components/login'
import { PrintleMark } from '@/components/logo'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { MetricStripSkeleton, Skeleton, TableRowsSkeleton } from '@/components/ui/skeleton'
import { PageActiveContext } from '@/hooks/page-active'
import { accessiblePage, parsePage, type Page } from '@/lib/navigation'
import { isDemo } from '@/lib/demo'
import { previewQuota } from '@/lib/preview-data'
import { GuestPrinting, Queue } from '@/pages/queue'
import { usePreview, useSidebar, useTheme } from '@/hooks/app'

// Pages beyond the queue load on first visit, so guests and regular users download less.
const Profile = lazy(() => import('@/pages/profile').then(m => ({ default: m.Profile })))
const PrinterAdmin = lazy(() => import('@/pages/printers').then(m => ({ default: m.PrinterAdmin })))
const UsersReports = lazy(() => import('@/pages/users-reports').then(m => ({ default: m.UsersReports })))
const SettingsPage = lazy(() => import('@/pages/settings').then(m => ({ default: m.SettingsPage })))
const FakePrinter = lazy(() => import('@/components/fake-printer').then(m => ({ default: m.FakePrinter })))
const SetupWizard = lazy(() => import('@/components/setup-wizard').then(m => ({ default: m.SetupWizard })))

const previewUser: CurrentUser = { id: 'preview', email: 'alex@printle.local', displayName: 'Alex Rivera', role: 'ADMIN' }
export default function App() {
  const preview = usePreview()
  const [tour, setTour] = useState(false)
  const [user, setUser] = useState<CurrentUser | null>()
  const [sessionNotice, setSessionNotice] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [quota, setQuota] = useState<Quota | undefined>(preview.on ? previewQuota : undefined)
  const [selectedPage, setPage] = useState<Page>(() => storedPage(preview.on))
  const showFakePrinter = !isDemo && (user?.fakePrinter || preview.on)
  const page = user ? accessiblePage(selectedPage === 'fake-printer' && !showFakePrinter ? 'queue' : selectedPage, user.role) : selectedPage
  const theme = useTheme()
  const sidebar = useSidebar()
  // Only someone who was signed in can have their session end; a first visit just shows sign-in.
  const signedInRef = useRef(false)
  useEffect(() => { signedInRef.current = !!user && !user.guest }, [user])
  useEffect(() => onSessionExpired(() => {
    if (!signedInRef.current) return
    // In simple mode an ended session falls back to printing as a guest.
    const ended = () => { setUser(null); setSessionNotice('Your session ended. Sign in again.') }
    api.me().then(account => account.guest ? setUser(account) : ended()).catch(ended)
  }), [])
  useEffect(() => {
    if (preview.on) { setUser(previewUser); setQuota(previewQuota); setSessionNotice(''); return }
    api.me().then(account => {
      setUser(account); setSessionNotice('')
      api.quota().then(setQuota).catch(() => setQuota(undefined))
    }).catch(() => setUser(null))
  }, [preview.on])
  useEffect(() => {
    if (!user || preview.on) return
    setPage(page)
    localStorage.setItem('printle-page', page)
  }, [page, user, preview.on])
  if (user === undefined) return <BootSkeleton />
  const signedIn = () => api.me().then(account => { setUser(account); setSessionNotice(''); setSigningIn(false); api.quota().then(setQuota).catch(() => setQuota(undefined)) })
  if (!user || (user.guest && signingIn)) return <Login onLogin={signedIn} theme={theme} notice={sessionNotice} onBack={user?.guest ? () => setSigningIn(false) : undefined} />
  if (user.guest) return <GuestPrinting theme={theme} onSignIn={() => setSigningIn(true)} />
  if (user.setupRequired && !preview.on) return <PageLoadBoundary><Suspense fallback={<BootSkeleton />}><SetupWizard onDone={() => { setUser({ ...user, setupRequired: false }); setPage('queue') }} /></Suspense></PageLoadBoundary>
  const sidebarGroups: SidebarNavGroup[] = [
    {
      label: 'Workspace',
      items: [
        { page: 'queue', title: 'Print queue', icon: 'queue' },
        { page: 'profile', title: 'My profile', icon: 'profile' },
      ],
    },
    ...((user.role === 'ADMIN' || user.role === 'MANAGER' || preview.on)
      ? [{
          label: 'Manage',
          items: [
            ...((user.role === 'ADMIN' || preview.on) ? [
              { page: 'printers' as const, title: 'Printers', icon: 'printer' as const },
            ] : []),
            ...(showFakePrinter ? [{ page: 'fake-printer' as const, title: 'Fake Printer', icon: 'printer' as const }] : []),
            { page: 'users-reports' as const, title: 'Users & Reports', icon: 'users' as const },
            ...((user.role === 'ADMIN' || preview.on) ? [{ page: 'settings' as const, title: 'Settings', icon: 'settings' as const }] : []),
          ],
        } satisfies SidebarNavGroup]
      : []),
  ]
  const shell = <AppShell
      banner={preview.on && !isDemo ? <PreviewBanner /> : undefined}
      open={!sidebar.collapsed}
      onOpenChange={(open) => sidebar.setCollapsed(!open)}
      sidebar={<AppSidebarBody
        groups={sidebarGroups}
        page={page}
        onNavigate={setPage}
        user={user}
        quota={quota}
        onProfile={() => setPage('profile')}
        theme={theme}
        onSignOut={() => isDemo ? location.reload() : preview.on ? (location.hash = '') : api.logout().then(() => { setSessionNotice(''); return api.me().then(setUser) }).catch(() => setUser(null))}
        renderIcon={(name) => <NavIcon name={name} />}
        brandMark={<PrintleMark className="logo-mark" />}
      />}
      header={<>
            <div><span className="mobile-brand">printLe</span><strong>{pageTitle(page)}</strong></div>
            <span className="role-badge">{user.role.toLowerCase()}</span>
      </>}
      notice={isDemo ? <div className="bg-muted text-foreground flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2 text-sm">
        <span className="mr-auto"><strong>Live demo</strong> · Sample data only. Refresh to reset.</span>
        <button className="cursor-pointer underline underline-offset-4" onClick={() => setTour(true)}>Try setup</button>
        <a className="underline underline-offset-4" href="https://github.com/sukar0972/printLe#quick-start">Get printLe</a>
      </div> : user.passwordChangeRequired ? <div className="security-notice">Your password is temporary. Change it on My profile.</div> : undefined}
    >
          <KeepAlive page="queue" current={page}><Queue preview={preview.on} organized /></KeepAlive>
          <KeepAlive page="profile" current={page}><Profile user={user} preview={preview.on} /></KeepAlive>
          {(user.role === 'ADMIN' || preview.on) && <KeepAlive page="printers" current={page}><PrinterAdmin preview={preview.on} /></KeepAlive>}
          {showFakePrinter && <KeepAlive page="fake-printer" current={page}><FakePrinter preview={preview.on} onPrinters={() => setPage('printers')} /></KeepAlive>}
          {(user.role === 'ADMIN' || user.role === 'MANAGER' || preview.on) && <KeepAlive page="users-reports" current={page}><UsersReports preview={preview.on} /></KeepAlive>}
          {(user.role === 'ADMIN' || preview.on) && <KeepAlive page="settings" current={page}><SettingsPage user={user} preview={preview.on} /></KeepAlive>}
    </AppShell>
  if (!isDemo) return shell
  return <>
    {tour && <PageLoadBoundary><Suspense fallback={<BootSkeleton />}><SetupWizard preview onDone={() => { setPage('queue'); setTour(false) }} /></Suspense></PageLoadBoundary>}
    <div hidden={tour}>{shell}</div>
  </>
}
function storedPage(preview: boolean): Page {
  if (preview || typeof localStorage === 'undefined') return 'queue'
  return parsePage(localStorage.getItem('printle-page'))
}
function KeepAlive({ page, current, children }: { page: Page; current: Page; children: ReactNode }) {
  const [seen, setSeen] = useState(page === current)
  useEffect(() => { if (page === current) setSeen(true) }, [page, current])
  if (!seen) return null
  return <PageActiveContext.Provider value={page === current}><div hidden={page !== current}><PageLoadBoundary><Suspense fallback={<BootSkeleton />}>{children}</Suspense></PageLoadBoundary></div></PageActiveContext.Provider>
}
/**
 * A page that fails to load (usually because printLe was updated while this tab was open, so the
 * old page file is gone) shows a reload prompt in its place instead of blanking the whole app.
 */
export class PageLoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <main className="page grid gap-6">
      <Alert role="alert">
        <AlertTitle>This page couldn't load</AlertTitle>
        <AlertDescription>
          printLe may have been updated since you opened it. Reload to continue.
          <Button className="mt-3" size="sm" onClick={() => location.reload()}>Reload</Button>
        </AlertDescription>
      </Alert>
    </main>
  }
}

function BootSkeleton() {
  return <main className="page grid gap-6" aria-busy="true" aria-label="Loading">
    <div className="quota-block">
      <div className="alt-content-heading">
        <div>
          <Skeleton className="h-7 w-48" />
          <Skeleton className="mt-2 h-4 w-72" />
        </div>
      </div>
      <MetricStripSkeleton label="Loading allowance" />
    </div>
    <Skeleton className="h-36 w-full" />
    <TableRowsSkeleton />
  </main>
}
function PreviewBanner() {
  return <button type="button" className="preview-badge" onClick={() => { location.hash = '' }}>
    Preview
  </button>
}
function NavIcon({ name }: { name: 'queue' | 'profile' | 'printer' | 'users' | 'reports' | 'users-reports' | 'settings' | 'logout' }) {
  if (name === 'queue') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/></svg>
  if (name === 'printer') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z"/></svg>
  if (name === 'profile') return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>
  if (name === 'users' || name === 'users-reports') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
  if (name === 'reports') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>
  if (name === 'settings') return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1 1.55V21h-4v-.08a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3v-4h.08a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3h4v.08a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 1.55 1H21v4h-.08a1.7 1.7 0 0 0-1.52 1z"/></svg>
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>
}
function pageTitle(page: Page) { return ({ queue: 'Print queue', profile: 'My profile', printers: 'Printers', 'fake-printer': 'Fake Printer', 'users-reports': 'Users & Reports', settings: 'Settings' })[page] }
