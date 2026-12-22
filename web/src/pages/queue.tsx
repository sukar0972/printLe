import { isDemo, samplePages } from '@/lib/demo'
import { useQueueRefresh } from '@/hooks/use-queue-refresh'
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import type { ColumnDef, PaginationState, SortingState } from '@tanstack/react-table'
import { useTable } from '@tanstack/react-table'
import { BookOpen, Copy, FileText, Layers, Palette, Printer as PrinterIcon, X } from 'lucide-react'
import { api, Job, Printer, Quota } from '@/api'
import { DataTable, TablePagination } from '@/components/data-table'
import { DataTableFrame } from '@/components/ui/data-table-frame'
import { AppDialog, DialogTitle, DialogHeader } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { MetricCard } from '@/components/ui/metric-card'
import { OptionSelect as Select } from '@/components/ui/select'
import { dataTableFeatures, type AppTableFeatures } from '@/lib/table'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/login/theme-toggle'
import { PrintleMark } from '@/components/logo'
import { PageSelect } from '@/components/page-select'
import { JobStatusBadge } from '@/components/job-status'
import { Form } from '@/components/ui/form'
import { Field, CheckboxField } from '@/components/ui/field'
import { MetricStripSkeleton, TableRowsSkeleton } from '@/components/ui/skeleton'
import { usePageActive } from '@/hooks/page-active'
import { previewQuota, previewJobs, previewPrinters } from '@/lib/preview-data'
import { ConfirmDialog, Toast } from '@/components/common'
import { useTheme } from '@/hooks/app'
import { message, money, formatBytes, formatDate, humanizeReason, jobStatusCopy, duplexLabel } from '@/lib/format'

type QueueModel = {
  /** Simple mode: documents print straight away, and quota totals belong to the shared Guest account. */
  guest?: boolean
  preview: boolean
  organized: boolean
  jobs: Job[]
  quota?: Quota
  held: Job[]
  remaining: number | null
  pendingPages: number
  used: number
  limit: number
  usedPct: number
  busy: boolean
  ready: boolean
  error: string
  printers: Printer[]
  upload: (event: FormEvent<HTMLFormElement>) => void
  cancel: (id: string) => void
  release: (id: string) => void
  retry: (id: string) => void
  flip: (id: string) => void
}
/** Simple mode: print straight away without signing in, like the original printLe. */
export function GuestPrinting({ theme, onSignIn }: { theme: ReturnType<typeof useTheme>; onSignIn: () => void }) {
  return <div className="min-h-svh bg-background">
    <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
      <span className="flex items-center gap-2 font-semibold"><PrintleMark className="logo-mark" />printLe</span>
      <span className="flex items-center gap-2">
        <ThemeToggle theme={theme} />
        <Button variant="outline" size="sm" onClick={onSignIn}>Sign in</Button>
      </span>
    </header>
    <Queue preview={false} guest />
  </div>
}
export function Queue({ preview, organized = false, guest = false }: { preview: boolean; organized?: boolean; guest?: boolean }) {
  const [jobs, setJobs] = useState<Job[]>(preview ? previewJobs : [])
  const [quota, setQuota] = useState<Quota | undefined>(preview ? previewQuota : undefined)
  const [printers, setPrinters] = useState<Printer[]>(preview ? previewPrinters : [])
  const [releaseJob, setReleaseJob] = useState<Job>()
  const [selectedJobId, setSelectedJobId] = useState<string>()
  const [confirmCancel, setConfirmCancel] = useState<Job>()
  const [confirmFlip, setConfirmFlip] = useState<Job>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState(''); const [loadError, setLoadError] = useState(''); const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(preview)
  const fetchQueue = useCallback(async () => {
    // Wait for every request, including failures, before allowing another batch.
    const results = await Promise.allSettled([api.jobs(), api.quota(), api.printers()])
    const [j, q, p] = results
    const failure = results.find(result => result.status === 'rejected')
    setReady(true)
    if (failure?.status === 'rejected') {
      setLoadError(message(failure.reason))
      return false
    }
    if (j.status === 'fulfilled' && q.status === 'fulfilled' && p.status === 'fulfilled') {
      setJobs(j.value); setQuota(q.value); setPrinters(p.value); setLoadError('')
      return j.value.some(job => ['QUEUED', 'PROCESSING', 'PENDING', 'PENDING_HELD', 'PROCESSING_STOPPED', 'SUBMISSION_UNKNOWN'].includes(job.status))
    }
    return false
  }, [])
  const queueActive = usePageActive()
  const load = useQueueRefresh(fetchQueue, !preview && queueActive)
  useEffect(() => {
    if (!isDemo || !jobs.some(job => job.status === 'PROCESSING')) return
    const timer = window.setTimeout(() => {
      setJobs(current => current.map(job => {
        if (job.status !== 'PROCESSING') return job
        if (job.duplexMode === 'MANUAL' && job.pages > 1 && job.manualPhase !== 'EVEN')
          return { ...job, status: 'AWAITING_FLIP', manualPhase: 'ODD' }
        return { ...job, status: 'COMPLETED', completedAt: new Date().toISOString() }
      }))
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [jobs])

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isDemo) {
      const form = new FormData(event.currentTarget)
      const pageRange = String(form.get('pages') ?? '')
      const pages = samplePages(pageRange)
      if (!pages) { setError('Choose pages within the 12-page sample.'); return }
      const copies = Number(form.get('copies'))
      if (remaining !== null && pages * copies > remaining) { setError('This job exceeds your remaining pages.'); return }
      const job: Job = {
        id: String(Date.now()), filename: 'Travel guide.pdf', sizeBytes: 1450000, pages, pageRange,
        copies, colorMode: String(form.get('colorMode')),
        duplexMode: String(form.get('duplexMode')), status: 'HELD', attempt: 1, createdAt: new Date().toISOString(),
      }
      setJobs(current => [job, ...current])
      setError('')
      setNotice('Sample added. Choose Print to try a simulated printer.')
      return
    }
    if (preview) return
    setBusy(true); setError(''); setLoadError(''); const element = event.currentTarget; const form = new FormData(element)
    try { const job = await api.upload(form); element.reset(); setNotice(uploadNotice(job.status)); await load() }
    catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  async function cancel(id: string) {
    const target = jobs.find(job => job.id === id)
    if (target) setConfirmCancel(target)
  }
  async function confirmCancellation() {
    if (!confirmCancel) return
    const id = confirmCancel.id
    setConfirmCancel(undefined)
    if (preview) { setJobs(current => current.map(job => job.id === id ? { ...job, status: 'CANCELED', completedAt: new Date().toISOString() } : job)); setNotice('Print job canceled.'); return }
    setError(''); setLoadError(''); try { await api.cancel(id); setNotice('Print job canceled.'); await load() } catch (e) { setError(message(e)) }
  }
  function release(id: string) { setReleaseJob(jobs.find(job => job.id === id)) }
  async function confirmRelease(printer: Printer) {
    if (!releaseJob) return
    if (preview) { setJobs(current => current.map(job => job.id === releaseJob.id ? { ...job, status: 'PROCESSING', ippJobId: Number(job.id), ippUri: printer.ippUri, printerId: printer.id, printerName: printer.name, submittedAt: new Date().toISOString() } : job)); setReleaseJob(undefined); setNotice(`Job released to ${printer.name}.`); return }
    setError(''); setLoadError(''); try { await api.release(releaseJob.id, printer.id); setReleaseJob(undefined); setNotice(`Job released to ${printer.name}.`); await load() } catch (e) { setError(message(e)) }
  }
  async function retry(id: string) { if (preview) { setJobs(current => current.map(j => j.id === id ? { ...j, status: isDemo ? 'HELD' : 'QUEUED', attempt: j.attempt + 1 } : j)); return } setError(''); setLoadError(''); try { await api.retry(id); await load() } catch (e) { setError(message(e)) } }
  async function flip(id: string) { const target = jobs.find(job => job.id === id); if (target) setConfirmFlip(target) }
  async function confirmManualFlip(reverse = false) {
    if (!confirmFlip) return
    const id = confirmFlip.id
    setConfirmFlip(undefined)
    if (preview) { setJobs(current => current.map(j => j.id === id ? { ...j, status: 'PROCESSING', manualPhase: 'EVEN', evenIppJobId: 203, ippJobId: 203 } : j)); setNotice('Even pages submitted to the printer.'); return }
    setError(''); setLoadError(''); try { await api.flip(id, reverse); setNotice('Even pages submitted to the printer.'); await load() } catch (e) { setError(message(e)) }
  }
  const held = jobs.filter(job => job.status === 'HELD')
  const pendingPages = isDemo
    ? jobs.reduce((sum, job) => ['HELD', 'PROCESSING', 'AWAITING_FLIP'].includes(job.status) ? sum + job.pages * job.copies : sum, 0)
    : quota?.pending ?? held.reduce((sum, job) => sum + job.pages * job.copies, 0)
  const used = isDemo
    ? jobs.reduce((sum, job) => job.status === 'COMPLETED' ? sum + job.pages * job.copies : sum, 0)
    : quota?.used ?? 0
  const limit = quota?.limit ?? 100
  const remaining = quota?.exempt ? null : (isDemo ? undefined : quota?.remaining) ?? Math.max(0, limit - used - pendingPages)
  const usedPct = quota?.exempt || limit <= 0 ? 0 : Math.min(100, Math.round(((used + pendingPages) / limit) * 100))
  const model: QueueModel = { guest, preview, organized, jobs, quota, held, remaining, pendingPages, used, limit, usedPct, busy, ready, error: error || loadError, printers, upload, cancel, release, retry, flip }
  const selectedJob = jobs.find(job => job.id === selectedJobId)
  return <>
    <LayoutLedger model={model} onInspect={job => setSelectedJobId(job.id)} />
    {releaseJob && <ReleaseDialog job={releaseJob} printers={printers} onChoose={confirmRelease} onClose={() => setReleaseJob(undefined)} />}
    {selectedJob && <JobDetails job={selectedJob} onClose={() => setSelectedJobId(undefined)} onCancel={cancel} onRelease={release} onRetry={retry} onFlip={flip} />}
    {confirmCancel && <ConfirmDialog title="Cancel this print job?" copy={`${confirmCancel.filename} will stop printing if the printer still allows cancellation. This cannot be undone.`} confirm="Cancel job" danger onClose={() => setConfirmCancel(undefined)} onConfirm={confirmCancellation} />}
    {confirmFlip && <FlipDialog job={confirmFlip} onClose={() => setConfirmFlip(undefined)} onConfirm={confirmManualFlip} />}
    {notice && <Toast message={notice} onClose={() => setNotice('')} />}
  </>
}
function Metrics({ model }: { model: QueueModel }) {
  const { quota, remaining, limit, held, pendingPages, used, usedPct } = model
  if (!quota) return model.ready ? null : <MetricStripSkeleton label="Loading quota" />
  return <section className="metrics quota-strip" aria-label="Quota">
    <MetricCard label="Pages left" value={quota.exempt ? '∞' : remaining} hint={quota.exempt ? 'Unlimited' : `of ${limit} this month`} meter={quota.exempt ? undefined : usedPct} />
    <MetricCard label="Waiting" value={held.length} hint="jobs held at printer" />
    <MetricCard label="Reserved" value={pendingPages} hint="pages in the queue" />
    <MetricCard label="Printed" value={used} hint="this month" />
  </section>
}
function DropBox({ model }: { model: QueueModel }) {
  return <div className="upload-zone"><Form onSubmit={model.upload}>
    <div className="zone-controls">
      {isDemo ? <div className="zone-target cursor-default!">
        <FileText aria-hidden="true" />
        <strong>Travel guide.pdf</strong>
        <span className="drop-hint">12-page sample · No files uploaded</span>
      </div> : <label className="zone-target">
        <span className="upload-icon" aria-hidden="true">↑</span>
        <strong>Drop PDF here</strong>
        <span className="drop-hint">Click or drag · up to 25 MB · {model.guest ? 'prints straight away' : 'held until you release it'}</span>
        <input name="file" type="file" accept="application/pdf,.pdf" required={!model.preview} />
      </label>}
      <PageSelect options={<>
        <div className="zone-field"><Field>Copies<Input name="copies" type="number" min="1" max="100" defaultValue="1" /></Field></div>
        <div className="zone-field"><Field>Color<Select name="colorMode" defaultValue="MONOCHROME" options={[{ value: "MONOCHROME", label: "Grayscale" }, { value: "COLOR", label: "Color" }]} /></Field></div>
        <div className="zone-field"><Field>Sides<Select name="duplexMode" defaultValue="ONE_SIDED" options={[{ value: "ONE_SIDED", label: "One-sided" }, { value: "TWO_SIDED_LONG_EDGE", label: "Two-sided · long edge" }, { value: "TWO_SIDED_SHORT_EDGE", label: "Two-sided · short edge" }, { value: "MANUAL", label: "Manual flip" }]} /></Field></div>
      </>} />
      <div className="zone-submit"><Button type="submit" variant="default" disabled={model.busy}>{model.busy ? 'Uploading…' : model.guest ? 'Print' : 'Add to queue'}</Button></div>
    </div>
    {model.error && <p className="error" role="alert">{model.error}</p>}
  </Form></div>
}
function JobStatus({ job }: { job: Job }) {
  return <JobStatusBadge status={job.status} reason={job.ippStateReasons} />
}
function JobActions({ job, onCancel, onRelease, onRetry, onFlip }: { job: Job; onCancel: (id: string) => void; onRelease: (id: string) => void; onRetry?: (id: string) => void; onFlip?: (id: string) => void }) {
  const canCancel = ['HELD', 'QUEUED', 'PROCESSING', 'PENDING', 'PENDING_HELD', 'PROCESSING_STOPPED', 'AWAITING_FLIP', 'SUBMISSION_UNKNOWN'].includes(job.status)
  const action = job.status === 'HELD' ? { label: 'Print', run: onRelease }
    : job.status === 'AWAITING_FLIP' && onFlip ? { label: 'Stack flipped', run: onFlip }
      : job.status === 'ABORTED' && onRetry ? { label: 'Retry', run: onRetry } : undefined
  return <span className="job-actions">
    {action && <Button variant="outline" size="sm" onClick={() => action.run(job.id)}>{action.label}</Button>}
    {canCancel && <Button variant="ghost-destructive" size="icon-sm" onClick={() => onCancel(job.id)} aria-label="Cancel" title="Cancel job"><X aria-hidden="true" /></Button>}
  </span>
}
export function statusLabel(status: string) {
  return status.toLowerCase().split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')
}
function LayoutLedger({ model, onInspect }: { model: QueueModel; onInspect: (job: Job) => void }) {
  const [statusFilter, setStatusFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [sorting, setSorting] = useState<SortingState>([{ id: 'added', desc: true }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const visibleJobs = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return model.jobs.filter(job => (statusFilter === 'all' || job.status === statusFilter) && (!needle || [job.filename, job.id, job.printerName, job.ippUri, job.ippStateReasons].some(value => value?.toLocaleLowerCase().includes(needle))))
  }, [model.jobs, statusFilter, query])
  const columns = useMemo<ColumnDef<AppTableFeatures, Job>[]>(() => [
    { id: 'added', accessorFn: job => new Date(job.createdAt).getTime(), header: 'Added', cell: ({ row }) => <QueueDate value={row.original.createdAt} /> },
    { id: 'icon', header: '', enableSorting: false, cell: () => <div className="doc-icon">PDF</div> },
    { id: 'file', accessorFn: job => job.filename, header: 'File', cell: ({ row }) => <button type="button" className="job-name job-link" onClick={() => onInspect(row.original)}>{row.original.filename}</button> },
    { accessorKey: 'pages', header: 'Pages', cell: ({ row }) => row.original.pageRange ? <span className="print-settings"><span>{row.original.pages}</span><small className="page-range-label" title={row.original.pageRange}>{row.original.pageRange}</small></span> : row.original.pages },
    { accessorKey: 'copies', header: 'Copies', cell: ({ row }) => row.original.copies },
    { id: 'color', accessorFn: job => `${job.colorMode === 'COLOR' ? 'Color' : 'Grayscale'} ${duplexLabel(job.duplexMode)}`, header: 'Color / sides', cell: ({ row }) => <span className="print-settings"><span>{row.original.colorMode === 'COLOR' ? 'Color' : 'Grayscale'}</span><small>{duplexLabel(row.original.duplexMode)}</small></span> },
    { accessorKey: 'status', header: 'Status', filterFn: 'equalsString', cell: ({ row }) => <JobStatus job={row.original} /> },
    { id: 'actions', header: '', enableSorting: false, cell: ({ row }) => <JobActions job={row.original} onCancel={model.cancel} onRelease={model.release} onRetry={model.retry} onFlip={model.flip} /> },
  ], [model.cancel, model.release, model.retry, model.flip, onInspect])
  const table = useTable({
    features: dataTableFeatures,
    data: visibleJobs,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getRowId: job => job.id,
  })
  const states = [...new Set(model.jobs.map(job => job.status))]
  return <main className="page ledger-page">
    {model.organized && <div className="quota-block">
      <div className="alt-content-heading"><div><h1>Print dashboard</h1><p>Queue activity and print service health</p></div><nav aria-label="Breadcrumb"><span>Home</span><b>/</b><strong>Dashboard</strong></nav></div>
      <Metrics model={model} />
    </div>}
    <DropBox model={model} />
    <DataTableFrame title={model.guest ? 'Your documents' : 'Queue'} description={model.guest ? 'Documents printed from this browser.' : 'Held jobs, printer state, and release actions.'} actions={<div className="queue-search"><Field><span className="sr-only">Search print jobs</span><Input type="search" value={query} onChange={event => { setQuery(event.target.value); table.setPageIndex(0) }} placeholder="Search jobs…" /></Field></div>} filters={<div className="filter-pills">
          {[['all', 'All'], ...states.map(state => [state, statusLabel(state)])].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={statusFilter === id} className={statusFilter === id ? 'active' : ''} onClick={() => { setStatusFilter(id); table.setPageIndex(0) }}>{label}<small>{id === 'all' ? model.jobs.length : model.jobs.filter(job => job.status === id).length}</small></button>
          ))}
        </div>} footer={<TablePagination table={table} noun="jobs" />}>
      {!model.ready ? <TableRowsSkeleton /> : model.jobs.length === 0 ? <Empty guest={model.guest} /> : <DataTable table={table} variant="queue" empty={<Empty guest={model.guest} />} />}
    </DataTableFrame>
  </main>
}
function JobDetails({ job, onClose, onCancel, onRelease, onRetry, onFlip }: { job: Job; onClose: () => void; onCancel: (id: string) => void; onRelease: (id: string) => void; onRetry: (id: string) => void; onFlip: (id: string) => void }) {
  const canCancel = ['HELD', 'QUEUED', 'PROCESSING', 'PENDING', 'PENDING_HELD', 'PROCESSING_STOPPED', 'AWAITING_FLIP', 'SUBMISSION_UNKNOWN'].includes(job.status)
  const hasActions = canCancel || job.status === 'ABORTED'
  const reason = job.ippStateReasons && job.ippStateReasons !== 'none' ? job.ippStateReasons : undefined
  const act = (action: (id: string) => void) => { onClose(); action(job.id) }
  const shortDate = (value: string) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  return <AppDialog size="compact" label="Print job details" onClose={onClose}>
    <div className="job-details">
      <div className="job-details-bar"><span>Print job</span><Button variant="ghost" size="icon-sm" aria-label="Close job details" onClick={onClose}><X /></Button></div>
      <section className="job-summary">
        <header className="job-summary-header">
          <div className="job-file-icon" aria-hidden="true"><FileText /></div>
          <div className="job-identity"><DialogTitle>{job.filename}</DialogTitle><time dateTime={job.createdAt} title={formatDate(job.createdAt)}>{shortDate(job.createdAt)}</time></div>
          <div className="job-summary-end">{job.estimatedCost != null && <div className="job-price"><strong>{money(job.estimatedCost)}</strong><small>estimated</small></div>}<JobStatus job={job} /></div>
        </header>
        <div className="job-options"><span><Layers aria-hidden="true" />{job.pages} {job.pages === 1 ? 'page' : 'pages'}</span><span><Copy aria-hidden="true" />{job.copies} {job.copies === 1 ? 'copy' : 'copies'}</span><span><Palette aria-hidden="true" />{job.colorMode === 'COLOR' ? 'Color' : 'Grayscale'}</span><span><BookOpen aria-hidden="true" />{job.duplexMode === 'ONE_SIDED' ? 'One-sided' : job.duplexMode === 'MANUAL' ? 'Manual duplex' : 'Two-sided'}</span></div>
        <div className="job-destination"><PrinterIcon aria-hidden="true" /><div><strong>{job.printerName || 'Printer not selected'}</strong>{job.submittedAt && <time dateTime={job.submittedAt} title={formatDate(job.submittedAt)}>Sent {shortDate(job.submittedAt)}</time>}</div></div>
        {['AWAITING_FLIP', 'SUBMISSION_UNKNOWN'].includes(job.status) && <p className="job-instruction">{jobStatusCopy(job.status)}</p>}
        {reason && <p className="job-instruction">{humanizeReason(reason)}</p>}
        {hasActions && <div className="job-details-actions">
          {job.status === 'HELD' && <Button size="sm" onClick={() => act(onRelease)}>Choose printer</Button>}
          {job.status === 'AWAITING_FLIP' && <Button size="sm" onClick={() => act(onFlip)}>Stack reloaded</Button>}
          {job.status === 'ABORTED' && <Button size="sm" onClick={() => act(onRetry)}>Retry job</Button>}
          {canCancel && <Button size="sm" variant="ghost-destructive" onClick={() => act(onCancel)}>Cancel job</Button>}
        </div>}
      </section>
      <details className="job-more"><summary>More details</summary><p>{jobStatusCopy(job.status)}</p><dl>
        <div><dt>Added</dt><dd>{formatDate(job.createdAt)}</dd></div>
        {job.submittedAt && <div><dt>Sent to printer</dt><dd>{formatDate(job.submittedAt)}</dd></div>}
        {job.completedAt && <div><dt>{statusLabel(job.status)}</dt><dd>{formatDate(job.completedAt)}</dd></div>}
        {job.expiresAt && <div><dt>Expires</dt><dd>{formatDate(job.expiresAt)}</dd></div>}
        <div><dt>File size</dt><dd>{formatBytes(job.sizeBytes)}</dd></div>
        <div><dt>Page selection</dt><dd>{job.pageRange || 'All pages'}</dd></div>
        <div><dt>Double-sided mode</dt><dd>{duplexLabel(job.duplexMode)}</dd></div>
        <div><dt>Job ID</dt><dd>{job.id}</dd></div>
        <div><dt>Attempt</dt><dd>{job.attempt}</dd></div>
        <div><dt>IPP address</dt><dd>{job.ippUri || 'Not submitted'}</dd></div>
        <div><dt>Printer job ID</dt><dd>{job.ippJobId ?? 'Not submitted'}</dd></div>
        <div><dt>Rate version</dt><dd>{job.costRateVersion ?? 'Not priced'}</dd></div>
        {job.duplexMode === 'MANUAL' && <><div><dt>Manual phase</dt><dd>{job.manualPhase || 'Not started'}</dd></div><div><dt>Odd-page job ID</dt><dd>{job.oddIppJobId ?? 'Not submitted'}</dd></div><div><dt>Even-page job ID</dt><dd>{job.evenIppJobId ?? 'Not submitted'}</dd></div></>}
        {reason && <div><dt>Printer reason</dt><dd>{reason}</dd></div>}
      </dl></details>
    </div>
  </AppDialog>
}
function FlipDialog({ job, onClose, onConfirm }: { job: Job; onClose: () => void; onConfirm: (reverse: boolean) => void }) {
  const [reverse, setReverse] = useState(false)
  return <AppDialog labelledBy="flip-title" onClose={onClose}>
    <p className="eyebrow">Manual duplex · step 2 of 2</p><DialogTitle id="flip-title">Reload the printed stack</DialogTitle>
    <p className="muted">The odd pages of <strong>{job.filename}</strong> have finished. Do not continue until the stack is back in the input tray.</p>
    <ol className="flip-steps"><li>Take the printed stack without changing its page order.</li><li>Turn the stack over along the long edge.</li><li>Reload it into the same input tray, printed side facing as your printer requires.</li></ol>
    <p className="warning-copy">Continuing twice could duplicate the even pages. printLe records this confirmation before submitting them.</p>
    <CheckboxField checked={reverse} onCheckedChange={checked => setReverse(checked === true)}>Reverse the even-page order for this printer</CheckboxField>
    <div className="confirm-actions"><Button variant="outline" autoFocus onClick={onClose}>Not ready</Button><Button variant="default" onClick={() => onConfirm(reverse)}>Continue printing</Button></div>
  </AppDialog>
}
function ReleaseDialog({ job, printers, onChoose, onClose }: { job: Job; printers: Printer[]; onChoose: (printer: Printer) => void; onClose: () => void }) {
  const compatible = (printer: Printer) => printer.enabled && !printer.maintenance && printer.status !== 'OFFLINE'
    && !(printer.status === 'ERROR' && printer.errorPolicy === 'BLOCK')
    && (job.colorMode !== 'COLOR' || printer.colorCapable)
    && (!job.duplexMode.startsWith('TWO_SIDED') || printer.duplexCapable)
  return <AppDialog size="compact" label="Choose a printer" onClose={onClose}>
      <DialogHeader layout="split"><div><p className="eyebrow">Release job</p><DialogTitle>Choose a printer</DialogTitle><p className="muted">{job.filename} · {job.pages * job.copies} printed pages</p></div><Button size="sm" variant="outline" onClick={onClose}>Close</Button></DialogHeader>
      <div className="release-printers">
        {printers.map(printer => {
          const ready = compatible(printer)
          let reason = printer.status === 'OFFLINE' || !printer.enabled ? 'Unavailable' : printer.maintenance ? 'Maintenance' : job.colorMode === 'COLOR' && !printer.colorCapable ? 'No color' : job.duplexMode.startsWith('TWO_SIDED') && !printer.duplexCapable ? 'No duplex' : printer.stateReasons && printer.stateReasons !== 'none' ? printer.stateReasons : `${printer.location || printer.ippUri || 'Printer'} · ready`
          return <button className="printer-choice" key={printer.id} disabled={!ready} onClick={() => onChoose(printer)}><span><strong>{printer.name}</strong><small>{reason}</small></span><span className={`status ${ready ? 'active' : 'suspended'}`}>{ready ? 'Select' : 'Blocked'}</span></button>
        })}
        {printers.length === 0 && <p className="muted">No accessible printers. Ask an administrator to add an IPP printer.</p>}
      </div>
  </AppDialog>
}
function Empty({ guest = false }: { guest?: boolean }) {
  return <div className="empty"><Mark/><h3>{guest ? 'Nothing printed yet' : 'Your queue is empty'}</h3><p>{guest ? 'Choose a PDF above and it will go straight to the printer.' : 'PDFs you upload will wait here until you release or cancel them.'}</p></div>
}
function QueueDate({ value }: { value: string }) {
  const date = new Date(value)
  const day = date.getDate()
  const suffix = day % 10 === 1 && day % 100 !== 11 ? 'st'
    : day % 10 === 2 && day % 100 !== 12 ? 'nd'
      : day % 10 === 3 && day % 100 !== 13 ? 'rd' : 'th'
  const monthAndYear = date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return <time className="queue-date" dateTime={value}><span>{day}{suffix} {monthAndYear}</span><small>at {time}</small></time>
}

function Mark() { return <svg className="mark" viewBox="0 0 40 40" aria-hidden="true"><path d="M10 16V6h20v10M11 29H7a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3h26a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-4"/><path d="M10 24h20v11H10z"/><circle cx="30" cy="20" r="1.5"/></svg> }

/** Say what actually happened to an upload: automatic printing can succeed, fail, or leave the outcome unknown. */
function uploadNotice(status: string) {
  if (status === 'HELD') return 'PDF added to the held queue.'
  if (status === 'SUBMISSION_UNKNOWN') return "The printer may have received this PDF. Check the printer before printing it again."
  if (status === 'ABORTED' || status === 'CANCELED') return "The printer couldn't print this PDF. See its status in the queue."
  return 'PDF sent to the printer.'
}
