// @vitest-environment-options {"url":"https://printle.test/"}
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { PrinterAuth, printerAuthProblem } from './printer-auth'

afterEach(cleanup)

test('requires TLS on both connections for printer login', () => {
  expect(printerAuthProblem('ipps://printer/ipp/print', 'http:')).toContain('HTTPS')
  expect(printerAuthProblem('https://printer/ipp/print', 'https:')).toBe('')
  const props = { login: { username: '', password: '' }, onChange: vi.fn() }
  const view = render(<PrinterAuth {...props} uri="ipp://printer/ipp/print" />)
  expect(screen.getByRole('alert').textContent).toContain('ipps://')
  expect(screen.queryByLabelText('Printer password')).toBeNull()
  view.rerender(<PrinterAuth {...props} uri="ipps://printer/ipp/print" />)
  expect(screen.getByLabelText('Printer password').getAttribute('type')).toBe('password')
})
