
export function initials(name: string) { return name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() }
export function message(error: unknown) { return error instanceof Error ? error.message : 'Something went wrong' }
export function money(value: number) { return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(value) }
export function optionalNumber(value: FormDataEntryValue | null) { return value === null || value === '' ? null : Number(value) }
export function formatBytes(value: number) { return value < 1024 * 1024 ? `${Math.max(1, Math.round(value / 1024))} KB` : `${(value / 1024 / 1024).toFixed(1)} MB` }
export function displayDate(value: string, withTime = false) { return new Date(value).toLocaleString(undefined, withTime ? { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', year: 'numeric' }) }
export function formatDate(value?: string) { return value ? new Date(value).toLocaleString() : '—' }
export function humanizeReason(value: string) { return value.split(',').map(reason => reason.trim().replace(/-/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())).join(', ') }
export function jobStatusCopy(status: string) {
  return ({
    HELD: 'Waiting for you to choose a printer.',
    EXPIRED: 'The held job expired before it was released.',
    SUBMISSION_UNKNOWN: 'Delivery could not be confirmed. Check the printer before submitting another copy.',
    PENDING: 'The printer accepted the job and is waiting to print it.',
    PENDING_HELD: 'The printer is holding the submitted job.',
    PROCESSING: 'The printer is currently processing this job.',
    PROCESSING_STOPPED: 'Printing stopped. Check the printer reason below.',
    AWAITING_FLIP: 'The odd pages are complete. Reload the stack before continuing.',
    CANCELED: 'The job was canceled.',
    ABORTED: 'The printer could not complete the job.',
    COMPLETED: 'The printer reported the job as completed.',
  } as Record<string, string>)[status] || 'The job state was reported by the printer.'
}
export function duplexLabel(mode: string) {
  return ({ ONE_SIDED: 'One-sided', TWO_SIDED_LONG_EDGE: 'Hardware · long', TWO_SIDED_SHORT_EDGE: 'Hardware · short', MANUAL: 'Manual flip' } as Record<string, string>)[mode] ?? mode
}
