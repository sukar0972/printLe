import { FormEvent, useCallback, type KeyboardEvent, useEffect, useMemo, useState } from 'react'
import type { ColumnDef, PaginationState, RowSelectionState, SortingState } from '@tanstack/react-table'
import { useTable } from '@tanstack/react-table'
import { Download, MoreHorizontal } from 'lucide-react'
import { api, Group, ManagedUser, Report, ReportJob } from '@/api'
import { DataTable, TablePagination } from '@/components/data-table'
import { Checkbox } from '@/components/ui/checkbox'
import { DataTableFrame } from '@/components/ui/data-table-frame'
import { AppDialog, DialogFooter, DialogTitle, DialogHeader } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { MetricCard } from '@/components/ui/metric-card'
import { OptionSelect as Select } from '@/components/ui/select'
import { dataTableFeatures, type AppTableFeatures } from '@/lib/table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AddGroupFlow, AddUserFlow, type NewGroup, type NewUser } from '@/components/admin-flows'
import { Form } from '@/components/ui/form'
import { Field, CheckboxField } from '@/components/ui/field'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { MetricStripSkeleton, TableRowsSkeleton } from '@/components/ui/skeleton'
import { statusLabel } from '@/pages/queue'
import { previewUsers, previewGroups, previewReport } from '@/lib/preview-data'
import { initials, message, money, optionalNumber, displayDate } from '@/lib/format'

function userGroups(groups: Group[], userId: string) {
  return groups.filter(group => group.members.some(member => member.id === userId))
}
function UsersSection({ preview, tab }: { preview: boolean; tab: UsersReportsTab }) {
  const [users, setUsers] = useState<ManagedUser[]>(preview ? previewUsers : [])
  const [groups, setGroups] = useState<Group[]>(preview ? previewGroups : [])
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [groupFilter, setGroupFilter] = useState('ALL')
  const [open, setOpen] = useState(false); const [groupOpen, setGroupOpen] = useState(false); const [selected, setSelected] = useState<ManagedUser>(); const [error, setError] = useState('')
  const [ready, setReady] = useState(preview)
  const load = useCallback(async () => {
    if (preview) { setUsers(previewUsers); setGroups(previewGroups); return }
    try { const [u, g] = await Promise.all([api.users(), api.groups()]); setUsers(u); setGroups(g); setError('') } catch (e) { setError(message(e)) } finally { setReady(true) }
  }, [preview])
  useEffect(() => { void load() }, [load])
  async function createUser(body: NewUser, groupIds: string[]) {
    if (preview) {
      const id = `u${Date.now()}`
      setUsers(current => [...current, { id, email: body.email, displayName: body.displayName, role: body.role, status: 'ACTIVE', monthlyPageQuota: null, quotaExempt: false, createdAt: new Date().toISOString() } as ManagedUser])
      setGroups(current => current.map(group => groupIds.includes(group.id) ? { ...group, members: [...group.members, { id, email: body.email, displayName: body.displayName }] } : group))
      setOpen(false); return
    }
    const created = await api.createUser(body)
    // Refresh first, since a successful refresh clears errors, then report any membership that didn't save.
    const results = await Promise.allSettled(groupIds.map(groupId => api.addGroupMember(groupId, created.id)))
    const failed = results.find(result => result.status === 'rejected')
    setOpen(false); await load()
    // Keep any refresh error too, so the admin knows the list itself may be out of date.
    if (failed) setError(current => joinErrors(`${body.displayName} was created, but adding them to a group failed: ${message(failed.reason)}`, current))
  }
  async function createGroup(body: NewGroup, memberIds: string[]) {
    if (preview) {
      setGroups(current => [...current, { id: `g${current.length + 1}`, name: body.name, monthlyPageQuota: body.monthlyPageQuota, builtIn: false, members: users.filter(user => memberIds.includes(user.id)).map(user => ({ id: user.id, email: user.email, displayName: user.displayName })) }])
      setGroupOpen(false); return
    }
    const created = await api.createGroup(body)
    const results = await Promise.allSettled(memberIds.map(userId => api.addGroupMember(created.id, userId)))
    const failed = results.filter(result => result.status === 'rejected').length
    setGroupOpen(false); await load()
    if (failed) setError(current => joinErrors(`${body.name} was created, but ${failed} of ${memberIds.length} members couldn't be added. Add them again from the group.`, current))
  }
  async function setMembership(group: Group, userId: string, member: boolean) {
    const user = users.find(item => item.id === userId)
    if (!user || group.builtIn) return
    const has = group.members.some(item => item.id === userId)
    if (member === has) return
    if (preview) {
      setGroups(current => current.map(item => item.id === group.id ? { ...item, members: member ? [...item.members, { id: user.id, email: user.email, displayName: user.displayName }] : item.members.filter(m => m.id !== userId) } : item))
      return
    }
    if (member) await api.addGroupMember(group.id, userId)
    else await api.removeGroupMember(group.id, userId)
  }
  async function addMember(group: Group, userId: string) {
    if (!userId) return
    try {
      await setMembership(group, userId, true)
      if (!preview) await load()
    } catch (e) { setError(message(e)) }
  }
  async function dropMember(group: Group, userId: string) {
    try {
      await setMembership(group, userId, false)
      if (!preview) await load()
    } catch (e) { setError(message(e)) }
  }
  async function removeGroup(group: Group) {
    try {
      if (preview) setGroups(current => current.filter(item => item.id !== group.id))
      else { await api.deleteGroup(group.id); await load() }
      if (groupFilter === group.id) setGroupFilter('ALL')
    } catch (e) { setError(message(e)) }
  }
  async function updateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return; const data = new FormData(event.currentTarget); const body = { email: data.get('email'), displayName: data.get('displayName'), role: data.get('role'), status: data.get('status'), monthlyPageQuota: optionalNumber(data.get('monthlyPageQuota')), quotaExempt: data.get('quotaExempt') === 'on' }
    try {
      if (preview) {
        setUsers(current => current.map(u => u.id === selected.id ? { ...u, ...body } as ManagedUser : u))
        setGroups(current => current.map(group => {
          if (group.builtIn) return group
          const want = data.get(`group-${group.id}`) === 'on'
          const has = group.members.some(item => item.id === selected.id)
          if (want === has) return group
          return { ...group, members: want ? [...group.members, { id: selected.id, email: String(body.email), displayName: String(body.displayName) }] : group.members.filter(item => item.id !== selected.id) }
        }))
      } else {
        await api.updateUser(selected.id, body)
        for (const group of groups) {
          if (group.builtIn) continue
          await setMembership(group, selected.id, data.get(`group-${group.id}`) === 'on')
        }
        await load()
      }
      setSelected(undefined)
    } catch (e) { setError(message(e)) }
  }
  async function adjust(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!selected) return; const form = event.currentTarget; const data = new FormData(form); try { if (!preview) await api.adjustQuota(selected.id, { pages: Number(data.get('pages')), reason: data.get('reason') }); form.reset(); setError('') } catch (e) { setError(message(e)) } }
  async function resetPassword(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!selected) return; const form = event.currentTarget; const data = new FormData(form); try { if (!preview) await api.resetUserPassword(selected.id, String(data.get('temporaryPassword'))); form.reset(); setError(''); await load() } catch (e) { setError(message(e)) } }
  const [sorting, setSorting] = useState<SortingState>([{ id: 'joinedDate', desc: true }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  async function addSelectedToGroup(groupId: string) {
    const group = groups.find(item => item.id === groupId)
    if (!group || group.builtIn) return
    const ids = Object.keys(rowSelection).filter(id => rowSelection[id])
    try {
      if (preview) {
        setGroups(current => current.map(item => {
          if (item.id !== group.id) return item
          const members = [...item.members]
          for (const id of ids) {
            const user = users.find(entry => entry.id === id)
            if (user && !members.some(member => member.id === id)) members.push({ id: user.id, email: user.email, displayName: user.displayName })
          }
          return { ...item, members }
        }))
      } else {
        for (const id of ids) await setMembership(group, id, true)
        await load()
      }
      setRowSelection({})
    } catch (e) { setError(message(e)) }
  }
  const visibleUsers = useMemo(() => users.filter(user => {
    const needle = query.trim().toLocaleLowerCase()
    return (!needle || [user.displayName, user.email, user.role].some(value => value.toLocaleLowerCase().includes(needle)))
      && (roleFilter === 'ALL' || user.role === roleFilter)
      && (statusFilter === 'ALL' || user.status === statusFilter)
      && (groupFilter === 'ALL' || userGroups(groups, user.id).some(group => group.id === groupFilter))
  }), [users, query, roleFilter, statusFilter, groupFilter, groups])
  const selectedCount = Object.values(rowSelection).filter(Boolean).length
  const columns = useMemo<ColumnDef<AppTableFeatures, ManagedUser>[]>(() => [
    {
      id: 'select',
      header: ({ table }) => <Checkbox aria-label="Select all visible users" checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? 'indeterminate' : false} onCheckedChange={value => table.toggleAllPageRowsSelected(Boolean(value))} />,
      cell: ({ row }) => <Checkbox aria-label={`Select ${row.original.displayName}`} checked={row.getIsSelected()} onCheckedChange={value => row.toggleSelected(Boolean(value))} />,
      enableSorting: false,
    },
    {
      accessorKey: 'displayName',
      header: 'User',
      cell: ({ row }) => (
        <div className="flex items-center gap-3">
          <Avatar bordered>
            <AvatarFallback>
              {initials(row.original.displayName)}
            </AvatarFallback>
          </Avatar>
          <div className="grid gap-0.5 leading-none">
            <span className="font-semibold text-sm text-foreground">{row.original.displayName}</span>
            <span className="text-xs text-muted-foreground">{row.original.email}</span>
          </div>
        </div>
      ),
    },
    {
      accessorKey: 'role',
      header: 'Role',
      cell: ({ row }) => (
        row.original.role === 'ADMIN' ? <Badge>Admin</Badge> : <span className="text-sm">{statusLabel(row.original.role)}</span>
      ),
    },
    {
      id: 'groups',
      accessorFn: user => userGroups(groups, user.id).map(group => group.name).join(', '),
      header: 'Groups',
      cell: ({ row }) => {
        const custom = userGroups(groups, row.original.id).filter(group => !group.builtIn)
        return custom.length ? <span className="text-sm">{custom.map(group => group.name).join(', ')}</span> : <span className="text-sm text-muted-foreground">Everyone</span>
      },
    },
    {
      id: 'allowance',
      accessorFn: user => user.quotaExempt ? 'Unlimited' : user.monthlyPageQuota == null ? 'Default' : `${user.monthlyPageQuota} pages`,
      header: 'Monthly pages',
      cell: ({ row }) => {
        const user = row.original
        if (user.quotaExempt) return <span className="text-sm">Unlimited</span>
        if (user.monthlyPageQuota != null) return <span className="text-sm tabular-nums">{user.monthlyPageQuota} <span className="text-muted-foreground">personal</span></span>
        const fromGroups = userGroups(groups, user.id).map(group => group.monthlyPageQuota).filter((value): value is number => value != null)
        return fromGroups.length
          ? <span className="text-sm tabular-nums">{Math.max(...fromGroups)} <span className="text-muted-foreground">group</span></span>
          : <span className="text-sm text-muted-foreground">Default</span>
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <span className={`directory-status ${row.original.status.toLowerCase()}`}><i className={`directory-status-dot ${row.original.status.toLowerCase()}`} />{statusLabel(row.original.status)}</span>,
    },
    {
      id: 'joinedDate',
      accessorFn: user => new Date(user.createdAt).getTime(),
      header: 'Joined',
      cell: ({ row }) => <time dateTime={row.original.createdAt} className="text-sm text-muted-foreground">{displayDate(row.original.createdAt)}</time>,
    },
    {
      id: 'actions',
      header: () => <span className="table-actions-head">Actions</span>,
      enableSorting: false,
      cell: ({ row }) => <DropdownMenu>
        <DropdownMenuTrigger className="row-menu-trigger" aria-label={`Manage ${row.original.displayName}`}><MoreHorizontal /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setSelected(row.original)}>Edit account</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSelected(row.original)}>Adjust quota</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSelected(row.original)}>Reset password</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem danger onSelect={() => setSelected(row.original)}>{row.original.status === 'SUSPENDED' ? 'Activate user' : 'Suspend user'}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    },
  ], [groups])
  const table = useTable({
    features: dataTableFeatures,
    data: visibleUsers,
    columns,
    state: { sorting, pagination, rowSelection },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    getRowId: user => user.id,
    enableRowSelection: true,
  })
  const [groupQuery, setGroupQuery] = useState('')
  const [groupSorting, setGroupSorting] = useState<SortingState>([])
  const [groupPagination, setGroupPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const visibleGroups = useMemo(() => {
    const needle = groupQuery.trim().toLocaleLowerCase()
    return groups.filter(group => !needle || group.name.toLocaleLowerCase().includes(needle) || group.members.some(member => member.displayName.toLocaleLowerCase().includes(needle)))
  }, [groups, groupQuery])
  const groupColumns = useMemo<ColumnDef<AppTableFeatures, Group>[]>(() => [
    {
      accessorKey: 'name',
      header: 'Group',
      cell: ({ row }) => (
        <div className="grid gap-0.5 leading-none">
          <span className="font-semibold text-sm text-foreground">{row.original.name}</span>
          <span className="text-xs text-muted-foreground">{row.original.builtIn ? 'Built in' : `${row.original.members.length} ${row.original.members.length === 1 ? 'member' : 'members'}`}</span>
        </div>
      ),
    },
    {
      id: 'members',
      accessorFn: group => group.members.map(member => member.displayName).join(', '),
      header: 'Members',
      enableSorting: false,
      cell: ({ row }) => row.original.builtIn
        ? <span className="text-sm text-muted-foreground">All users</span>
        : row.original.members.length
          ? <span className="text-sm">{row.original.members.map(member => member.displayName).join(', ')}</span>
          : <span className="text-sm text-muted-foreground">No members</span>,
    },
    {
      id: 'allowance',
      accessorFn: group => group.monthlyPageQuota ?? -1,
      header: 'Monthly pages',
      cell: ({ row }) => row.original.monthlyPageQuota == null
        ? <span className="text-sm text-muted-foreground">Default</span>
        : <span className="text-sm tabular-nums">{row.original.monthlyPageQuota}</span>,
    },
    {
      id: 'actions',
      header: () => <span className="table-actions-head">Actions</span>,
      enableSorting: false,
      cell: ({ row }) => {
        const group = row.original
        if (group.builtIn) return null
        const available = users.filter(user => !group.members.some(member => member.id === user.id))
        return <DropdownMenu>
          <DropdownMenuTrigger className="row-menu-trigger" aria-label={`Manage ${group.name}`}><MoreHorizontal /></DropdownMenuTrigger>
          <DropdownMenuContent>
            {available.map(user => <DropdownMenuItem key={user.id} onSelect={() => void addMember(group, user.id)}>Add {user.displayName}</DropdownMenuItem>)}
            {available.length > 0 && group.members.length > 0 && <DropdownMenuSeparator />}
            {group.members.map(member => <DropdownMenuItem key={member.id} onSelect={() => void dropMember(group, member.id)}>Remove {member.displayName}</DropdownMenuItem>)}
            <DropdownMenuSeparator />
            <DropdownMenuItem danger onSelect={() => void removeGroup(group)}>Delete group</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      },
    },
  ], [users])
  const groupTable = useTable({
    features: dataTableFeatures,
    data: visibleGroups,
    columns: groupColumns,
    state: { sorting: groupSorting, pagination: groupPagination },
    onSortingChange: setGroupSorting,
    onPaginationChange: setGroupPagination,
    getRowId: group => group.id,
  })
  return <>
    <div role="tabpanel" id="ur-panel-users" aria-labelledby="ur-tab-users" hidden={tab !== 'users'} className="grid gap-5">
    {!ready ? <MetricStripSkeleton label="Loading directory" /> : (
    <section className="metrics quota-strip" aria-label="Directory metrics">
      <MetricCard label="Members" value={users.length} />
      <MetricCard label="Admins" value={users.filter(u => u.role === 'ADMIN').length} />
      <MetricCard label="Exempt" value={users.filter(u => u.quotaExempt).length} />
    </section>
    )}

    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

    <DataTableFrame
      className="user-directory"
      filters={<div className="user-filter-row">
        <div className="flex flex-wrap items-center gap-2">
        <div className="filter-pills">
          {(['ALL', 'ACTIVE', 'SUSPENDED'] as const).map(status => {
            const count = status === 'ALL' ? users.length : users.filter(u => u.status === status).length
            return (
              <button
                key={status}
                type="button"
                className={statusFilter === status ? 'active' : ''}
                onClick={() => { setStatusFilter(status); table.setPageIndex(0) }}
              >
                {status === 'ALL' ? 'All accounts' : statusLabel(status)}
                <small>{count}</small>
              </button>
            )
          })}
        </div>
            <Select aria-label="Filter by role" value={roleFilter} onValueChange={value => { setRoleFilter(value); setPagination(current => ({ ...current, pageIndex: 0 })) }} className="w-auto" options={[{ value: "ALL", label: "Role: All" }, { value: "ADMIN", label: "Admin" }, { value: "MANAGER", label: "Manager" }, { value: "USER", label: "User" }]} />
            <Select aria-label="Filter by group" value={groupFilter} onValueChange={value => { setGroupFilter(value); setPagination(current => ({ ...current, pageIndex: 0 })) }} className="w-auto" options={[{ value: "ALL", label: "Group: All" }, ...groups.map(group => ({ value: group.id, label: group.name }))]} />
            {selectedCount > 0 && <Select aria-label="Add selected users to a group" value="" onValueChange={value => { void addSelectedToGroup(value) }} placeholder="Add selected to group…" className="w-auto" options={groups.filter(group => !group.builtIn).map(group => ({ value: group.id, label: group.name }))} />}
          </div>
          {selectedCount > 0 && <Badge variant="muted">{selectedCount} selected</Badge>}
          <div className="flex items-center gap-2">
        <div className="user-search"><Field>
          <span className="sr-only">Search users</span>
          <Input type="search" placeholder="Search users..." value={query} onChange={event => { setQuery(event.target.value); setPagination(current => ({ ...current, pageIndex: 0 })) }} />
        </Field></div>
        <Button size="sm" onClick={() => setOpen(true)}>+ Add user</Button>
      </div>
      </div>}
      footer={<TablePagination table={table} noun="users" />}
    >
      {!ready ? <TableRowsSkeleton /> : <DataTable table={table} variant="users" empty={<EmptyState title="No users found" description="No users match the current search and filters." />} />}
    </DataTableFrame>
    </div>

    <div role="tabpanel" id="ur-panel-groups" aria-labelledby="ur-tab-groups" hidden={tab !== 'groups'} className="grid gap-5">
    <section className="metrics quota-strip" aria-label="Group metrics">
      <MetricCard label="Groups" value={groups.length} />
      <MetricCard label="Custom" value={groups.filter(group => !group.builtIn).length} />
      <MetricCard label="With an allowance" value={groups.filter(group => group.monthlyPageQuota != null).length} />
    </section>
    <DataTableFrame
      filters={<div className="user-filter-row">
        <p className="m-0 text-sm text-muted-foreground">When someone is in several groups, the highest allowance applies.</p>
        <div className="flex items-center gap-2">
          <div className="user-search"><Field>
            <span className="sr-only">Search groups</span>
            <Input type="search" placeholder="Search groups..." value={groupQuery} onChange={event => { setGroupQuery(event.target.value); groupTable.setPageIndex(0) }} />
          </Field></div>
          <Button size="sm" onClick={() => setGroupOpen(true)}>+ Add group</Button>
        </div>
      </div>}
      footer={<TablePagination table={groupTable} noun="groups" />}
    >
      {!ready ? <TableRowsSkeleton /> : <DataTable table={groupTable} variant="users" empty={<EmptyState title="No groups found" description="No groups match the search." />} />}
    </DataTableFrame>
    </div>
    {open && <AddUserFlow groups={groups} onClose={() => setOpen(false)} onCreate={createUser} />}
    {selected && <AppDialog size="wide" label={`Manage ${selected.displayName}`} onClose={() => setSelected(undefined)}><DialogHeader layout="split"><div><p className="eyebrow">Account</p><DialogTitle>{selected.displayName}</DialogTitle><p className="muted">Created {new Date(selected.createdAt).toLocaleDateString()} · last sign-in {selected.lastSignedInAt ? new Date(selected.lastSignedInAt).toLocaleString() : 'never'}</p></div><Button size="sm" variant="outline" onClick={() => setSelected(undefined)}>Close</Button></DialogHeader>
      <Form onSubmit={updateUser}><div className="form-grid"><Field>Name<Input name="displayName" defaultValue={selected.displayName} required /></Field><Field>Email<Input name="email" type="email" defaultValue={selected.email} required /></Field><Field>Role<Select name="role" defaultValue={selected.role} options={[{ value: "USER", label: "User" }, { value: "MANAGER", label: "Manager" }, { value: "ADMIN", label: "Admin" }]} /></Field><Field>Status<Select name="status" defaultValue={selected.status} options={[{ value: "ACTIVE", label: "Active" }, { value: "SUSPENDED", label: "Suspended" }]} /></Field><Field>Monthly quota override<Input name="monthlyPageQuota" type="number" min="0" defaultValue={selected.monthlyPageQuota ?? ''} placeholder="Use group or instance policy" /></Field></div><div className="check-row"><CheckboxField name="quotaExempt" defaultChecked={selected.quotaExempt}>Exempt from quota</CheckboxField></div>
        <fieldset className="group-membership"><legend>Groups</legend>{groups.map(group => <CheckboxField key={group.id} name={`group-${group.id}`} defaultChecked={group.members.some(member => member.id === selected.id)} disabled={group.builtIn}>{group.name}{group.monthlyPageQuota != null ? ` · ${group.monthlyPageQuota} pages/month` : ''}{group.builtIn ? ' · built in' : ''}</CheckboxField>)}</fieldset>
        <DialogFooter><Button type="submit" variant="default">Save account</Button></DialogFooter></Form>
      <Separator className="my-5" />
      <Form onSubmit={adjust}><div className="form-grid"><Field>Quota adjustment<Input name="pages" type="number" min="-100000" max="100000" required placeholder="Positive or negative pages" /></Field><Field>Reason<Input name="reason" required maxLength={255} /></Field></div><DialogFooter><Button type="submit" variant="outline">Record adjustment</Button></DialogFooter></Form>
      <Separator className="my-5" />
      <Form onSubmit={resetPassword}><Field>Temporary password<Input name="temporaryPassword" type="password" minLength={12} required /></Field><p className="muted">The user will be prompted to replace this after signing in.</p><DialogFooter><Button type="submit" variant="outline">Reset password</Button></DialogFooter></Form>
    </AppDialog>}
    {groupOpen && <AddGroupFlow users={users} onClose={() => setGroupOpen(false)} onCreate={createGroup} />}
  </>
}
function ReportsSection({ preview }: { preview: boolean }) {
  const [report, setReport] = useState<Report>(preview ? previewReport : { completedJobs: 0, printedPages: 0, estimatedCost: 0, jobs: [] })
  const [range, setRange] = useState('all')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(preview)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'completedAt', desc: true }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  useEffect(() => { if (!preview) api.report().then(value => { setReport(value); setError('') }).catch(e => setError(message(e))).finally(() => setReady(true)) }, [preview])
  const jobs = useMemo(() => filterReportJobs(report.jobs, range), [report.jobs, range])
  const totals = useMemo(() => ({
    completedJobs: jobs.length,
    printedPages: jobs.reduce((sum, job) => sum + job.printedPages, 0),
    estimatedCost: jobs.reduce((sum, job) => sum + job.estimatedCost, 0),
    colorJobs: jobs.filter(job => job.colorMode === 'COLOR').length,
  }), [jobs])
  const columns = useMemo<ColumnDef<AppTableFeatures, ReportJob>[]>(() => [
    {
      id: 'completedAt',
      accessorFn: job => new Date(job.completedAt).getTime(),
      header: 'Completed',
      cell: ({ row }) => (
        <time dateTime={row.original.completedAt} className="text-sm text-muted-foreground">
          {displayDate(row.original.completedAt, true)}
        </time>
      ),
    },
    {
      accessorKey: 'user',
      header: 'User',
      cell: ({ row }) => (
        <span className="text-sm">{row.original.user}</span>
      ),
    },
    {
      accessorKey: 'printer',
      header: 'Printer',
      cell: ({ row }) => (
        <span className="text-sm">{row.original.printer || 'Unknown'}</span>
      ),
    },
    {
      accessorKey: 'printedPages',
      header: 'Pages',
      cell: ({ row }) => (
        <span className="text-sm tabular-nums">{row.original.printedPages}</span>
      ),
    },
    {
      accessorKey: 'colorMode',
      header: 'Mode',
      cell: ({ row }) => (
        <span className="text-sm">{row.original.colorMode === 'COLOR' ? 'Color' : 'Mono'}</span>
      ),
    },
    {
      accessorKey: 'estimatedCost',
      header: 'Cost',
      cell: ({ row }) => (
        <span className="text-sm tabular-nums">{money(row.original.estimatedCost)}</span>
      ),
    },
  ], [])
  const table = useTable({
    features: dataTableFeatures,
    data: jobs,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getRowId: job => job.id,
  })
  return <>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!ready ? <MetricStripSkeleton label="Loading usage" /> : (
      <section aria-label="Usage" className="metrics quota-strip">
      <MetricCard label="Jobs" value={totals.completedJobs} />
      <MetricCard label="Pages" value={totals.printedPages} />
      <MetricCard label="Estimated cost" value={money(totals.estimatedCost)} />
      <MetricCard label="Color jobs" value={totals.colorJobs} />
      </section>
      )}
    <DataTableFrame
      className="report-table"
      filters={<div className="user-filter-row">
          <div className="filter-pills" role="group" aria-label="Report period">
          {([
            { id: 'all', label: 'All time' },
            { id: 'month', label: 'This month' },
            { id: '30', label: 'Last 30 days' },
            { id: '7', label: 'Last 7 days' },
          ] as const).map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={range === item.id}
              className={range === item.id ? 'active' : ''}
              onClick={() => { setRange(item.id); setPagination(current => ({ ...current, pageIndex: 0 })) }}
            >
              {item.label}
              <small>{filterReportJobs(report.jobs, item.id).length}</small>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={preview ? '#preview' : '/api/admin/reports/jobs.csv'} download={!preview}>
              <Download aria-hidden="true" className="size-3.5" />
              Export CSV
            </a>
          </Button>
        </div>
      </div>}
      footer={<TablePagination table={table} noun="jobs" />}
    >
      {!ready ? <TableRowsSkeleton /> : <DataTable table={table} variant="reports" empty={<EmptyState title="No completed jobs" description="No jobs match the selected date range." />} />}
    </DataTableFrame>
  </>
}
const usersReportsTabs = [
  { id: 'users', label: 'Users' },
  { id: 'groups', label: 'Groups' },
  { id: 'reports', label: 'Reports' },
] as const
type UsersReportsTab = typeof usersReportsTabs[number]['id']
export function UsersReports({ preview }: { preview: boolean }) {
  const [tab, setTab] = useState<UsersReportsTab>('users')
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = usersReportsTabs.findIndex(item => item.id === tab)
    const next = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? usersReportsTabs.length - 1 : null
    if (next === null) return
    event.preventDefault()
    const item = usersReportsTabs[(next + usersReportsTabs.length) % usersReportsTabs.length]
    setTab(item.id)
    document.getElementById(`ur-tab-${item.id}`)?.focus()
  }
  return (
    <main className="page users-page grid gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Users & Reports</h1>
      <div role="tablist" aria-label="Users & Reports sections" className="flex gap-1 border-b border-border" onKeyDown={onKey}>
        {usersReportsTabs.map(item => (
          <button
            key={item.id}
            id={`ur-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={`ur-panel-${item.id}`}
            tabIndex={tab === item.id ? 0 : -1}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-medium ${tab === item.id ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <UsersSection preview={preview} tab={tab} />
      <div role="tabpanel" id="ur-panel-reports" aria-labelledby="ur-tab-reports" hidden={tab !== 'reports'} className="grid gap-5">
        <ReportsSection preview={preview} />
      </div>
    </main>
  )
}
function filterReportJobs(jobs: ReportJob[], range: string) {
  if (range === 'all') return jobs
  const now = new Date()
  return jobs.filter(job => {
    const completed = new Date(job.completedAt)
    if (range === 'month') return completed.getFullYear() === now.getFullYear() && completed.getMonth() === now.getMonth()
    const days = range === '7' ? 7 : 30
    return now.getTime() - completed.getTime() <= days * 86400000
  })
}

/** Show a new error with any existing one, without repeating a detail both share (such as the same network error). */
function joinErrors(next: string, current: string) {
  if (!current || next.includes(current)) return next
  if (current.includes(next)) return current
  return `${next} ${current}`
}
