import { isDemo } from '@/lib/demo'

export type CurrentUser = { id: string; email: string; displayName: string; role: 'ADMIN' | 'MANAGER' | 'USER'; passwordChangeRequired?: boolean; fakePrinter?: boolean; setupRequired?: boolean; guest?: boolean }
export type Job = { id: string; filename: string; sizeBytes: number; pages: number; copies: number; colorMode: string; duplexMode: string; status: string; createdAt: string; ippJobId?: number; ippUri?: string; ippStateReasons?: string; submittedAt?: string; completedAt?: string; expiresAt?: string; printerId?: string; printerName?: string; estimatedCost?: number; costRateVersion?: number; pricedAt?: string; attempt: number; manualPhase?: string; pageRange?: string; oddIppJobId?: number; evenIppJobId?: number }
export type Quota = { limit: number; used: number; pending: number; remaining: number | null; exempt: boolean }
export type ManagedUser = { id: string; email: string; displayName: string; role: CurrentUser['role']; status: 'ACTIVE' | 'SUSPENDED'; monthlyPageQuota: number | null; quotaExempt: boolean; createdAt: string; lastSignedInAt?: string; passwordChangeRequired?: boolean }
export type Printer = { id: string; name: string; description?: string; status: 'UNCONFIGURED' | 'ONLINE' | 'OFFLINE' | 'ERROR'; ippUri?: string; location?: string; enabled: boolean; maintenance: boolean; colorCapable: boolean; duplexCapable: boolean; mediaSupported?: string; stateReasons?: string; errorPolicy: 'ALLOW' | 'WARN' | 'BLOCK'; transport?: string; lastSeenAt?: string; monoPageRate: number; colorPageRate: number; rateVersion: number }
export type GroupMember = { id: string; email: string; displayName: string }
export type Group = { id: string; name: string; monthlyPageQuota: number | null; builtIn: boolean; members: GroupMember[] }
export type AclRule = { id?: string; principalType: 'USER' | 'GROUP'; principalId: string; permission: 'VIEW' | 'SUBMIT' | 'RELEASE_OWN' | 'RELEASE_ANY' | 'MANAGE' }
export type ReportJob = { id: string; completedAt: string; user: string; printer?: string; printedPages: number; colorMode: string; estimatedCost: number; rateVersion?: number }
export type Report = { completedJobs: number; printedPages: number; estimatedCost: number; jobs: ReportJob[] }
export type InstanceSettings = { defaultMonthlyPageQuota: number; quotaTimezone: string; heldJobTtlHours: number; completedRetentionHours: number; failedRetentionHours: number; maxCopies: number; maxPagesPerJob: number; colorPrintingAllowed: boolean; updatedAt: string; setupCompleted?: boolean; holdJobs?: boolean; quotaEnabled?: boolean; signupMode?: SignupMode; allowedEmails?: string[]; defaultPrinterId?: string | null }
export type SignupMode = 'NONE' | 'LIST' | 'OPEN'
export type Workflow = { holdJobs: boolean; quotaEnabled: boolean; signupMode: SignupMode; allowedEmails: string[]; defaultPrinterId: string | null }
export type DiscoveredPrinter = { name: string; uri: string; encrypted: boolean; color: boolean; added: boolean }
export type Diagnostics = { database: string; storage: string; printing: string; registeredPrinters: number }

let csrfToken: string | undefined
const sessionHandlers = new Set<() => void>()

export class SessionExpired extends Error {
  constructor() {
    super('Your session ended. Sign in again.')
    this.name = 'SessionExpired'
  }
}

export function onSessionExpired(handler: () => void) {
  sessionHandlers.add(handler)
  return () => { sessionHandlers.delete(handler) }
}

function sessionExpired() {
  csrfToken = undefined
  for (const handler of sessionHandlers) handler()
}

async function csrf() {
  if (csrfToken) return csrfToken
  const response = await fetch('/api/auth/csrf', { credentials: 'include' })
  csrfToken = (await response.json()).token
  if (!csrfToken) throw new Error('Could not establish a secure session')
  return csrfToken
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (isDemo) throw new Error('This action requires a self-hosted printLe server.')
  const method = (options.method ?? 'GET').toUpperCase()
  const headers = new Headers(options.headers)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('X-XSRF-TOKEN', await csrf())
  const response = await fetch(path, { ...options, headers, credentials: 'include' })
  if (response.status === 401 && !path.startsWith('/api/auth/')) {
    sessionExpired()
    throw new SessionExpired()
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error ?? body.detail ?? `Request failed (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json()
}

export type FakePrinterAttribute = { group: number; tag: string; name: string; value: unknown }
export type FakePrinterDocument = { bytes: number; pages: number; sha256: string }
export type FakePrinterJob = { id: number; name: string; user: string; state: string; stateCode: number; reason: string; createdAt: string; attributes: FakePrinterAttribute[]; document: FakePrinterDocument | null }
export type FakePrinterEvent = { id: number; time: string; operation: string; requestId: number; status: string; message: string; jobId: number | null; request: FakePrinterAttribute[]; response: FakePrinterAttribute[]; document: FakePrinterDocument | null }
export type FakePrinterSnapshot = { enabled: boolean; localUri: string; path: string; jobs: FakePrinterJob[]; events: FakePrinterEvent[] }

export const api = {
  fakePrinter: () => request<FakePrinterSnapshot>('/api/admin/fake-printer'),
  enableFakePrinter: (enabled: boolean) => request<void>('/api/admin/fake-printer', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) }),
  fakePrinterJobState: (id: number, state: string) => request<void>(`/api/admin/fake-printer/jobs/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state }) }),
  clearFakePrinterEvents: () => request<void>('/api/admin/fake-printer/events', { method: 'DELETE' }),
  me: () => request<CurrentUser>('/api/auth/me'),
  setup: () => request<{ required: boolean; signup?: SignupMode }>('/api/auth/setup'),
  signup: (body: { email: string; displayName: string; password: string }) =>
    request<void>('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  completeSetup: (body: { setupCode: string; email: string; displayName: string; password: string }) =>
    request<void>('/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  login: async (email: string, password: string) => {
    const body = new URLSearchParams({ email, password })
    const result = await request<{ authenticated: boolean }>('/api/auth/login', { method: 'POST', body })
    csrfToken = undefined
    return result
  },
  logout: async () => { await request<void>('/api/auth/logout', { method: 'POST' }); csrfToken = undefined },
  changePassword: (body: object) => request<void>('/api/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  jobs: () => request<Job[]>('/api/jobs'),
  quota: () => request<Quota>('/api/jobs/quota'),
  upload: (form: FormData) => request<Job>('/api/jobs', { method: 'POST', body: form }),
  cancel: (id: string) => request<void>(`/api/jobs/${id}`, { method: 'DELETE' }),
  release: (id: string, printerId?: string) => request<Job>(`/api/jobs/${id}/release${printerId ? `?printerId=${encodeURIComponent(printerId)}` : ''}`, { method: 'POST' }),
  retry: (id: string) => request<Job>(`/api/jobs/${id}/retry`, { method: 'POST' }),
  flip: (id: string, reverse = false) => request<Job>(`/api/jobs/${id}/flip?reverse=${reverse}`, { method: 'POST' }),
  printers: () => request<Printer[]>('/api/printers'),
  updatePrinterLogin: (id: string, login?: { username: string; password: string }) =>
    request<void>(`/api/printers/${id}/credentials`, login
      ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(login) }
      : { method: 'DELETE' }),
  addIppPrinter: (name: string, uri: string, login?: { username: string; password: string }) => request<Printer>('/api/printers/ipp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, uri, ...login }) }),
  syncPrinters: () => request<Printer[]>('/api/printers/sync', { method: 'POST' }),
  updatePrinter: (id: string, body: object) => request<Printer>(`/api/printers/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  printerAcl: (id: string) => request<AclRule[]>(`/api/printers/${id}/acl`),
  replacePrinterAcl: (id: string, body: AclRule[]) => request<AclRule[]>(`/api/printers/${id}/acl`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  users: () => request<ManagedUser[]>('/api/admin/users'),
  createUser: (body: object) => request<ManagedUser>('/api/admin/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  updateUser: (id: string, body: object) => request<ManagedUser>(`/api/admin/users/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  resetUserPassword: (id: string, temporaryPassword: string) => request<void>(`/api/admin/users/${id}/password-reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ temporaryPassword }) }),
  adjustQuota: (id: string, body: object) => request<void>(`/api/admin/users/${id}/quota-adjustments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  groups: () => request<Group[]>('/api/admin/groups'),
  createGroup: (body: object) => request<Group>('/api/admin/groups', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  updateGroup: (id: string, body: object) => request<Group>(`/api/admin/groups/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  deleteGroup: (id: string) => request<void>(`/api/admin/groups/${id}`, { method: 'DELETE' }),
  addGroupMember: (groupId: string, userId: string) => request<void>(`/api/admin/groups/${groupId}/members/${userId}`, { method: 'PUT' }),
  removeGroupMember: (groupId: string, userId: string) => request<void>(`/api/admin/groups/${groupId}/members/${userId}`, { method: 'DELETE' }),
  report: () => request<Report>('/api/admin/reports'),
  settings: () => request<InstanceSettings>('/api/admin/system/settings'),
  updateSettings: (body: object) => request<InstanceSettings>('/api/admin/system/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  diagnostics: () => request<Diagnostics>('/api/admin/system/diagnostics'),
  updateWorkflow: (body: Workflow) => request<InstanceSettings>('/api/admin/system/workflow', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  finishSetup: () => request<InstanceSettings>('/api/admin/system/setup/complete', { method: 'POST' }),
  discoverPrinters: () => request<DiscoveredPrinter[]>('/api/printers/discover'),
  printTestPage: (id: string) => request<{ ippJobId: number }>(`/api/printers/${id}/test-page`, { method: 'POST' }),
}
