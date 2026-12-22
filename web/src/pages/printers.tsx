import { PrinterAuth, printerAuthProblem, type PrinterLogin } from '@/components/printer-auth'
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import type { ColumnDef, PaginationState, RowSelectionState, SortingState } from '@tanstack/react-table'
import { useTable } from '@tanstack/react-table'
import { Activity, MoreHorizontal } from 'lucide-react'
import { AclRule, api, Group, ManagedUser, Printer, Report } from '@/api'
import { DataTable, TablePagination } from '@/components/data-table'
import { Checkbox } from '@/components/ui/checkbox'
import { DataTableFrame } from '@/components/ui/data-table-frame'
import { AppDialog, DialogFooter, DialogTitle, DialogHeader } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { MetricCard } from '@/components/ui/metric-card'
import { OptionSelect as Select } from '@/components/ui/select'
import { dataTableFeatures, type AppTableFeatures } from '@/lib/table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Form } from '@/components/ui/form'
import { Field, CheckboxField } from '@/components/ui/field'
import { MetricStripSkeleton, TableRowsSkeleton } from '@/components/ui/skeleton'
import { previewPrinters, previewUsers, previewGroups, previewReport } from '@/lib/preview-data'
import { statusLabel } from '@/pages/queue'
import { message, money, formatDate, humanizeReason } from '@/lib/format'

export function PrinterAdmin({ preview }: { preview: boolean }) {
  const [printers, setPrinters] = useState<Printer[]>(preview ? previewPrinters : [])
  const [usage, setUsage] = useState<Report>(preview ? previewReport : { completedJobs: 0, printedPages: 0, estimatedCost: 0, jobs: [] })
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [capabilityFilter, setCapabilityFilter] = useState('ALL')
  const [selected, setSelected] = useState<Printer>()
  const [printerUri, setPrinterUri] = useState('')
  const [login, setLogin] = useState<PrinterLogin>()
  const [target, setTarget] = useState<Printer>()
  const dialogTitle = target ? 'Printer credentials' : 'Add printer'
  const authBlocked = !!login && !!printerAuthProblem(printerUri)
  const [addingIpp, setAddingIpp] = useState(false)
  const [ippError, setIppError] = useState('')
  const [connectingIpp, setConnectingIpp] = useState(false)
  const [rules, setRules] = useState<AclRule[]>([])
  const [users, setUsers] = useState<ManagedUser[]>(preview ? previewUsers : [])
  const [groups, setGroups] = useState<Group[]>(preview ? previewGroups : [])
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(preview)
  const load = useCallback(async () => {
    if (preview) { setPrinters(previewPrinters); return }
    try { const [p, u, g, report] = await Promise.all([api.printers(), api.users(), api.groups(), api.report()]); setPrinters(p); setUsers(u); setGroups(g); setUsage(report); setError('') } catch (e) { setError(message(e)) } finally { setReady(true) }
  }, [preview])
  useEffect(() => { void load() }, [load])
  async function sync() { setBusy(true); setError(''); try { if (!preview) setPrinters(await api.syncPrinters()) } catch (e) { setError(message(e)) } finally { setBusy(false) } }
  function closeAdd() {
    setTarget(undefined)
    setAddingIpp(false)
    setLogin(undefined)
    setPrinterUri('')
  }
  async function removeLogin() {
    if (!target || authBlocked || !window.confirm(`Remove saved credentials for ${target.name}?`)) return
    setConnectingIpp(true); setIppError('')
    try { await api.updatePrinterLogin(target.id); closeAdd() }
    catch (e) { setIppError(message(e)) } finally { setConnectingIpp(false) }
  }
  async function addIpp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (authBlocked) return
    const form = new FormData(event.currentTarget)
    setConnectingIpp(true); setIppError('')
    try {
      if (preview) { setIppError('Leave preview and sign in as an administrator to connect a real printer.'); return }
      if (target) {
        if (login) { await api.updatePrinterLogin(target.id, login); closeAdd() }
        return
      }
      const printer = await api.addIppPrinter(String(form.get('name')), printerUri.trim(), login)
      setPrinters(current => [...current, printer]); closeAdd()
    } catch (e) { setIppError(message(e)) } finally { setConnectingIpp(false) }
  }
  async function edit(printer: Printer) { setSelected(printer); try { setRules(preview ? [] : await api.printerAcl(printer.id)) } catch (e) { setError(message(e)) } }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return
    const form = new FormData(event.currentTarget)
    const body = { name: form.get('name'), description: form.get('description'), location: form.get('location'), enabled: form.get('enabled') === 'on', maintenance: form.get('maintenance') === 'on', errorPolicy: form.get('errorPolicy'), monoPageRate: Number(form.get('monoPageRate')), colorPageRate: Number(form.get('colorPageRate')) }
    try {
      if (preview) setPrinters(current => current.map(p => p.id === selected.id ? { ...p, ...body } as Printer : p))
      else { await Promise.all([api.updatePrinter(selected.id, body), api.replacePrinterAcl(selected.id, rules.map(({ principalType, principalId, permission }) => ({ principalType, principalId, permission })))]); await load() }
      setSelected(undefined)
    } catch (e) { setError(message(e)) }
  }
  function addRule() {
    const first = users[0]
    if (first) setRules(current => [...current, { principalType: 'USER', principalId: first.id, permission: 'RELEASE_OWN' }])
  }
  const [sorting, setSorting] = useState<SortingState>([])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const visiblePrinters = useMemo(() => printers.filter(printer => {
    const needle = query.trim().toLocaleLowerCase()
    const matchesQuery = !needle || [printer.name, printer.location, printer.ippUri].some(value => value?.toLocaleLowerCase().includes(needle))
    const effectiveStatus = printer.maintenance ? 'MAINTENANCE' : printer.enabled ? printer.status : 'DISABLED'
    const matchesStatus = statusFilter === 'ALL' || effectiveStatus === statusFilter
    const matchesCapability = capabilityFilter === 'ALL' || (capabilityFilter === 'COLOR' ? printer.colorCapable : capabilityFilter === 'DUPLEX' ? printer.duplexCapable : !printer.colorCapable)
    return matchesQuery && matchesStatus && matchesCapability
  }), [printers, query, statusFilter, capabilityFilter])
  const columns = useMemo<ColumnDef<AppTableFeatures, Printer>[]>(() => [
    {
      id: 'select',
      header: ({ table }) => <Checkbox aria-label="Select all printers" checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? 'indeterminate' : false} onCheckedChange={value => table.toggleAllPageRowsSelected(Boolean(value))} />,
      cell: ({ row }) => <Checkbox aria-label={`Select ${row.original.name}`} checked={row.getIsSelected()} onCheckedChange={value => row.toggleSelected(Boolean(value))} />,
      enableSorting: false,
    },
    { id: 'connection', accessorFn: printer => printer.ippUri || '', header: 'Connection', cell: ({ row }) => <span><small>{row.original.ippUri ? 'IPP' : 'Not configured'}</small><br /><code title={row.original.ippUri}>{row.original.ippUri || 'unassigned'}</code></span> },
    { accessorKey: 'name', header: 'Printer', cell: ({ row }) => <span className="printer-name-cell"><strong>{row.original.name}</strong><small>{row.original.location || row.original.ippUri || 'No location'}</small></span> },
    {
      id: 'state',
      accessorFn: printer => printer.maintenance ? 'MAINTENANCE' : printer.enabled ? printer.status : 'DISABLED',
      header: 'State',
      cell: ({ row }) => {
        const printer = row.original
        const healthy = printer.status === 'ONLINE' && printer.enabled && !printer.maintenance
        return <span className="fleet-state-cell"><i className={`fleet-state ${healthy ? 'ready' : ''}`} />{printer.maintenance ? 'Maintenance' : !printer.enabled ? 'Disabled' : statusLabel(printer.status)}</span>
      },
    },
    {
      id: 'capabilities',
      accessorFn: printer => printer.colorCapable ? (printer.duplexCapable ? 'COLOR DUPLEX' : 'COLOR') : (printer.duplexCapable ? 'MONO DUPLEX' : 'MONO'),
      header: 'Capabilities',
      cell: ({ row }) => <span className="capability-pills"><i>{row.original.colorCapable ? 'Color' : 'Mono'}</i>{row.original.duplexCapable && <i>Duplex</i>}</span>,
    },
    {
      id: 'share',
      accessorFn: printer => usage.printedPages > 0 ? usage.jobs.filter(job => job.printer === printer.name).reduce((total, job) => total + job.printedPages, 0) : 0,
      header: 'Print share',
      cell: ({ row }) => {
        const printedPages = usage.jobs.filter(job => job.printer === row.original.name).reduce((total, job) => total + job.printedPages, 0)
        const printShare = usage.printedPages > 0 ? Math.round((printedPages / usage.printedPages) * 100) : 0
        const filledShare = printShare > 0 ? Math.max(1, Math.round(printShare / 10)) : 0
        return <span className="health-meter print-share" aria-label={`${printShare}% of printed pages`} title={`${printedPages} pages · ${printShare}% of fleet volume`}>{Array.from({ length: 10 }, (_, index) => <i className={index < filledShare ? 'filled' : ''} key={index} />)}<small>{printShare}%</small></span>
      },
    },
    { accessorKey: 'monoPageRate', header: 'Price / page', cell: ({ row }) => <span className="price-cell"><strong>{money(row.original.monoPageRate)}</strong><small>{row.original.colorCapable ? `${money(row.original.colorPageRate)} color` : 'mono only'}</small></span> },
    {
      id: 'actions',
      header: () => <span className="table-actions-head">Actions</span>,
      enableSorting: false,
      cell: ({ row }) => <DropdownMenu>
        <DropdownMenuTrigger className="row-menu-trigger" aria-label={`Manage ${row.original.name}`}><MoreHorizontal /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => edit(row.original)}>Edit printer</DropdownMenuItem>
          {!preview && row.original.ippUri?.toLowerCase().startsWith('ipps://') && <DropdownMenuItem onSelect={() => {
            setTarget(row.original); setPrinterUri(row.original.ippUri ?? '')
            setLogin({ username: '', password: '' }); setIppError(''); setAddingIpp(true)
          }}>Printer credentials</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>,
    },
  ], [edit, usage])
  const table = useTable({
    features: dataTableFeatures,
    data: visiblePrinters,
    columns,
    state: { sorting, pagination, rowSelection },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    getRowId: printer => printer.id,
    enableRowSelection: true,
  })
  const statuses = ['ALL', 'ONLINE', 'OFFLINE', 'ERROR', 'MAINTENANCE', 'DISABLED'] as const

  return <main className="page grid gap-6">
    <div className="quota-block">
      <div className="alt-content-heading">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Printers</h1>
          <p className="text-muted-foreground mt-1 text-sm">Discovered queues, hardware identity, capabilities, policy, and pricing.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={sync}>
            <Activity className="mr-1.5 size-3.5" />
            {busy ? 'Refreshing…' : 'Refresh printers'}
          </Button>
          <Button size="sm" onClick={() => { setIppError(''); setAddingIpp(true) }}>
            Add printer
          </Button>
        </div>
      </div>

      {!ready ? <MetricStripSkeleton label="Loading fleet" /> : (
      <section className="metrics quota-strip" aria-label="Fleet metrics">
      <MetricCard
        label="Active"
        value={printers.filter(p => p.enabled && !p.maintenance && p.status === 'ONLINE').length}
        hint={`of ${printers.length} registered printers`}
        meter={printers.length > 0 ? Math.round((printers.filter(p => p.enabled && !p.maintenance && p.status === 'ONLINE').length / printers.length) * 100) : 0}
      />
      <MetricCard
        label="Color"
        value={printers.filter(p => p.colorCapable).length}
        hint="support full-spectrum color"
      />
      <MetricCard
        label="Duplex"
        value={printers.filter(p => p.duplexCapable).length}
        hint="two-sided printing enabled"
      />
      <MetricCard
        label="Pages"
        value={usage.printedPages}
        hint={`${usage.completedJobs} completed jobs`}
      />
      </section>
      )}
    </div>

    {addingIpp && <AppDialog label={dialogTitle} onClose={() => { if (!connectingIpp) closeAdd() }}>
      <DialogHeader layout="split"><DialogTitle>{dialogTitle}</DialogTitle><Button size="sm" type="button" variant="outline" disabled={connectingIpp} onClick={closeAdd}>Close</Button></DialogHeader>
      <p>{target ? `${target.name} · ${printerUri}` : 'Connect a network printer that accepts PDFs.'}</p>
      <Form onSubmit={addIpp}>
        {!target && <>
        <Field>Name<Input name="name" required maxLength={120} placeholder="Office printer" /></Field>
        <Field>Printer link<Input name="uri" value={printerUri} onChange={event => {
          setPrinterUri(event.target.value)
          if (login) setLogin({ username: '', password: '' })
        }} required maxLength={1024} placeholder="ipp://192.168.1.50/ipp/print" /></Field>
        <p className="muted">Supports ipp://, ipps://, http:// and https://.</p></>}
        {!preview && <PrinterAuth replace={!!target} uri={printerUri} login={login} onChange={setLogin} />}
        {ippError && <p className="error" role="alert">{ippError}</p>}
        <DialogFooter>
          {target && <Button type="button" variant="outline" disabled={connectingIpp || authBlocked} onClick={removeLogin}>Remove credentials</Button>}
          <Button type="submit" disabled={connectingIpp || authBlocked}>{connectingIpp ? 'Checking printer…' : target ? 'Check and save' : 'Check and add printer'}</Button></DialogFooter>
      </Form>
    </AppDialog>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

    <DataTableFrame
      className="printer-table"
      title="Printer fleet"
      description="Monitor IPP printers, capabilities, health, and page pricing."
      actions={<div className="printer-table-controls">
        <Field className="sr-only" htmlFor="printer-search">Search printers</Field>
        <Input id="printer-search" type="search" placeholder="Search printers..." value={query} onChange={event => { setQuery(event.target.value); setPagination(current => ({ ...current, pageIndex: 0 })) }} />
        <Select aria-label="Filter by capability" value={capabilityFilter} onValueChange={value => { setCapabilityFilter(value); setPagination(current => ({ ...current, pageIndex: 0 })) }} className="w-auto" options={[{ value: "ALL", label: "All capabilities" }, { value: "COLOR", label: "Color" }, { value: "MONO", label: "Mono" }, { value: "DUPLEX", label: "Duplex" }]} />
      </div>}
      filters={<div className="filter-pills">
        {statuses.map(status => {
          const count = status === 'ALL'
            ? printers.length
            : printers.filter(p => (p.maintenance ? 'MAINTENANCE' : p.enabled ? p.status : 'DISABLED') === status).length
          return (
            <button
              key={status}
              type="button"
              className={statusFilter === status ? 'active' : ''}
              onClick={() => { setStatusFilter(status); table.setPageIndex(0) }}
            >
              {status === 'ALL' ? 'All' : statusLabel(status)}
              <small>{count}</small>
            </button>
          )
        })}
      </div>}
      footer={<TablePagination table={table} noun="printers" />}
    >
      {!ready ? <TableRowsSkeleton /> : <DataTable table={table} variant="printers" empty={<EmptyState title="No printers found" description="No printers match the current search and filters." />} />}
    </DataTableFrame>
    {selected && <AppDialog size="wide" label={`Printer policy for ${selected.name}`} onClose={() => setSelected(undefined)}>
      <DialogHeader layout="split"><div><p className="eyebrow">Printer policy</p><DialogTitle>{selected.name}</DialogTitle></div><Button size="sm" variant="outline" onClick={() => setSelected(undefined)}>Close</Button></DialogHeader>
      <div className="printer-overview"><div><span>Status</span><strong>{selected.maintenance ? 'Maintenance' : statusLabel(selected.status)}</strong></div><div><span>{'IPP URL'}</span><strong>{selected.ippUri || 'Not connected'}</strong></div><div><span>Last seen</span><strong>{formatDate(selected.lastSeenAt)}</strong></div><div><span>State reason</span><strong>{selected.stateReasons && selected.stateReasons !== 'none' ? humanizeReason(selected.stateReasons) : 'Ready'}</strong></div></div>
      <Form onSubmit={save}>
        <div className="form-grid"><Field>Name<Input name="name" defaultValue={selected.name} required /></Field><Field>Location<Input name="location" defaultValue={selected.location} /></Field><Field>Mono price / page<Input name="monoPageRate" type="number" min="0" step="0.0001" defaultValue={selected.monoPageRate} required /></Field><Field>Color price / page<Input name="colorPageRate" type="number" min="0" step="0.0001" defaultValue={selected.colorPageRate} required /></Field></div>
        <Field>Description<Input name="description" defaultValue={selected.description} /></Field>
        <Field>Error handling<Select name="errorPolicy" defaultValue={selected.errorPolicy} options={[{ value: "ALLOW", label: "Allow" }, { value: "WARN", label: "Warn" }, { value: "BLOCK", label: "Block" }]} /></Field>
        <div className="check-row"><CheckboxField name="enabled" defaultChecked={selected.enabled}>Enabled</CheckboxField><CheckboxField name="maintenance" defaultChecked={selected.maintenance}>Maintenance mode</CheckboxField></div>
        <div className="rule-heading"><strong>Access rules</strong><Button size="sm" type="button" variant="outline" onClick={addRule}>Add rule</Button></div>
        <p className="muted">No rules means all authenticated users can view and release to this printer.</p>
        {rules.map((rule, index) => <div className="acl-row" key={`${index}-${rule.principalId}`}>
          <Select aria-label={`Principal type ${index + 1}`} value={rule.principalType} onValueChange={value => setRules(current => current.map((r, i) => i === index ? { ...r, principalType: value as AclRule['principalType'], principalId: value === 'USER' ? users[0]?.id || '' : groups[0]?.id || '' } : r))} options={[{ value: "USER", label: "User" }, { value: "GROUP", label: "Group" }]} />
          <Select aria-label={`Principal ${index + 1}`} value={rule.principalId} onValueChange={value => setRules(current => current.map((r, i) => i === index ? { ...r, principalId: value } : r))} options={(rule.principalType === 'USER' ? users : groups).map(item => ({ value: item.id, label: 'displayName' in item ? item.displayName : item.name }))} />
          <Select aria-label={`Permission ${index + 1}`} value={rule.permission} onValueChange={value => setRules(current => current.map((r, i) => i === index ? { ...r, permission: value as AclRule['permission'] } : r))} options={['VIEW', 'SUBMIT', 'RELEASE_OWN', 'RELEASE_ANY', 'MANAGE'].map(p => ({ value: p, label: p }))} />
          <Button size="sm" type="button" variant="ghost-destructive" onClick={() => setRules(current => current.filter((_, i) => i !== index))}>Remove</Button>
        </div>)}
        <DialogFooter><Button type="submit" variant="default">Save printer</Button></DialogFooter>
      </Form>
    </AppDialog>}
  </main>
}
