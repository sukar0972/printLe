import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { SetupWizard, printerLinkError } from './setup-wizard'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
const settings = { defaultMonthlyPageQuota: 100, quotaTimezone: 'UTC', heldJobTtlHours: 24, completedRetentionHours: 720, failedRetentionHours: 168, maxCopies: 100, maxPagesPerJob: 1000, colorPrintingAllowed: true, updatedAt: '2026-01-01T00:00:00Z' }

test('checks printer links', () => {
  expect(printerLinkError('ipps://192.168.1.50/ipp/print')).toBe('')
  expect(printerLinkError('http://printer.local')).toBe('')
  expect(printerLinkError('192.168.1.50')).toMatch(/ipp:\/\//)
  expect(printerLinkError('ftp://x')).toMatch(/Start the link/)
})

test('walks through setup and saves the chosen settings', async () => {
  const sent: { method: string; url: string; body?: unknown }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input); const method = init?.method ?? 'GET'
    sent.push({ method, url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/api/auth/csrf')) return json({ token: 't' })
    if (url.endsWith('/api/admin/system/settings')) return json(settings)
    if (url.endsWith('/api/printers/discover')) return json([{ name: 'Office Laser', uri: 'ipps://10.0.0.9:631/ipp/print', encrypted: true, color: false, added: false }])
    if (url.endsWith('/api/printers') && method === 'GET') return json([])
    if (url.endsWith('/api/printers/ipp')) return json({ id: 'p1', name: 'Office Laser', ippUri: 'ipps://10.0.0.9:631/ipp/print' })
    if (url.endsWith('/test-page')) return json({ ippJobId: 7 })
    return json(settings)
  })
  const onDone = vi.fn()
  render(<SetupWizard onDone={onDone} />)

  // Custom, with a 250 page limit
  await userEvent.click(screen.getByRole('button', { name: '250' }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))

  // The discovered printer is picked by default
  expect(await screen.findByText('Office Laser')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))

  await userEvent.click(await screen.findByRole('button', { name: 'Print test page' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Yes, it printed' }))

  await userEvent.click(screen.getByRole('radio', { name: /Anyone with the link/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByRole('heading', { name: "You're all set" })).toBeInTheDocument()

  expect(sent.find(r => r.url.endsWith('/api/printers/ipp'))?.body).toEqual({ name: 'Office Laser', uri: 'ipps://10.0.0.9:631/ipp/print' })
  expect(sent.some(r => r.url.endsWith('/api/printers/p1/test-page'))).toBe(true)
  expect(sent.find(r => r.method === 'PUT' && r.url.endsWith('/api/admin/system/settings'))?.body).toMatchObject({ defaultMonthlyPageQuota: 250 })
  expect(sent.find(r => r.url.endsWith('/api/admin/system/workflow'))?.body).toEqual({ holdJobs: true, quotaEnabled: true, signupMode: 'OPEN', allowedEmails: [], defaultPrinterId: 'p1' })
  expect(sent.some(r => r.url.endsWith('/api/admin/system/setup/complete'))).toBe(true)

  await userEvent.click(screen.getByRole('button', { name: 'Go to print queue' }))
  expect(onDone).toHaveBeenCalled()
})

test('home mode turns off holding and page limits', async () => {
  const sent: { url: string; body?: unknown }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    sent.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    if (url.endsWith('/api/auth/csrf')) return json({ token: 't' })
    if (url.endsWith('/api/printers/discover')) return json([])
    if (url.endsWith('/api/printers')) return json([{ id: 'p9', name: 'Home Inkjet', ippUri: 'ipp://192.168.1.4/ipp/print' }])
    return json(settings)
  })
  render(<SetupWizard onDone={() => {}} />)
  await userEvent.click(screen.getByRole('radio', { name: /At home/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByText('Home Inkjet')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
  await userEvent.click(screen.getByRole('radio', { name: /Only me for now/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByRole('heading', { name: "You're all set" })
  expect(sent.find(r => r.url.endsWith('/api/admin/system/workflow'))?.body).toEqual({ holdJobs: false, quotaEnabled: false, signupMode: 'NONE', allowedEmails: [], defaultPrinterId: 'p9' })
})
