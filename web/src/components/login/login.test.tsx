import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Login } from './index'
import type { ThemeController } from './types'

const mockTheme: ThemeController = {
  value: 'light',
  resolved: 'light',
  set: vi.fn(),
}

beforeEach(() => {
  vi.restoreAllMocks()
  window.location.hash = ''
  window.history.replaceState({}, '', '/')
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  window.location.hash = ''
  window.history.replaceState({}, '', '/')
  localStorage.clear()
})

test('renders login with required auth controls and no app sidebar', () => {
  render(<Login onLogin={async () => {}} theme={mockTheme} />)

  expect(screen.getByRole('form', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
  expect(screen.queryByText('Upload a PDF')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Email')).toBeInTheDocument()
  expect(screen.getByLabelText('Password')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open dashboard preview' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Theme/ })).toBeInTheDocument()
  expect(screen.queryByText('Direct IPP printers')).not.toBeInTheDocument()
  expect(screen.queryByLabelText(/Collapse sidebar|Expand sidebar/)).not.toBeInTheDocument()
})

test('shows the getting-started dialog in the setup preview', () => {
  window.location.hash = '#setup'
  render(<Login onLogin={async () => {}} theme={mockTheme} />)
  const setup = screen.getByRole('region', { name: 'Getting started' })
  expect(screen.getByRole('heading', { name: 'Getting started' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Create admin account' })).toBeInTheDocument()
  expect(within(setup).getByLabelText('Setup code')).toHaveAccessibleDescription(/docker compose logs server/)
  expect(within(setup).getByText('Add your printer')).toBeInTheDocument()
  expect(within(setup).getByText('Choose who can sign up')).toBeInTheDocument()
})

test('validates name before creating the administrator', async () => {
  window.location.hash = '#setup'
  render(<Login onLogin={async () => {}} theme={mockTheme} />)
  const setup = screen.getByRole('region', { name: 'Getting started' })
  await userEvent.click(within(setup).getByRole('button', { name: 'Create admin' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a name')
  expect(within(setup).getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true')

  await userEvent.type(within(setup).getByLabelText('Name'), '   ')
  await userEvent.click(within(setup).getByRole('button', { name: 'Create admin' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a name')
  expect(setup).toBeInTheDocument()
})

test('validates email format before submitting', async () => {
  const loginSpy = vi.fn()
  render(<Login onLogin={loginSpy} theme={mockTheme} />)

  await userEvent.type(screen.getByLabelText('Email'), 'invalid-email')
  await userEvent.type(screen.getByLabelText('Password'), 'secret-password')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid email address')
  expect(loginSpy).not.toHaveBeenCalled()
})

test('offers account creation when sign-up is open and creates the account', async () => {
  const calls: string[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    if (url.endsWith('/api/auth/setup')) return new Response(JSON.stringify({ required: false, signup: 'OPEN' }), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/api/auth/csrf')) return new Response(JSON.stringify({ token: 't' }), { headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/api/auth/login')) return new Response(JSON.stringify({ authenticated: true }), { headers: { 'Content-Type': 'application/json' } })
    return new Response(null, { status: 204 })
  })
  const onLogin = vi.fn(async () => {})
  render(<Login onLogin={onLogin} theme={mockTheme} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Create an account' }))
  const form = screen.getByRole('form', { name: 'Create an account' })
  await userEvent.type(within(form).getByLabelText('Your name'), 'Jordan Lee')
  await userEvent.type(within(form).getByLabelText('Email'), 'jordan@example.com')
  await userEvent.type(within(form).getByLabelText('Password'), 'a-long-password-1')
  await userEvent.type(within(form).getByLabelText('Confirm password'), 'a-long-password-1')
  await userEvent.click(within(form).getByRole('button', { name: 'Create account' }))
  expect(onLogin).toHaveBeenCalled()
  expect(calls).toContain('POST /api/auth/signup')
})

test('hides account creation when sign-up is off', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ required: false, signup: 'NONE' }), { headers: { 'Content-Type': 'application/json' } }))
  render(<Login onLogin={async () => {}} theme={mockTheme} />)
  expect(await screen.findByText('Forgot your password? Ask your administrator.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument()
})
