import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'
import { samplePages } from '@/lib/demo'

vi.mock('@/lib/demo', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/demo')>(), isDemo: true,
}))

afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('sample page ranges count unique pages within the 12-page PDF', () => {
  expect(samplePages('')).toBe(12)
  expect(samplePages('odd 1-5, 3-7')).toBe(4)
  expect(samplePages('even')).toBe(6)
  expect(samplePages('10-13')).toBe(0)
})

test('the standalone demo queues and prints a sample without a server', async () => {
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'))
  render(<App />)
  await screen.findByText('Live demo')
  expect(screen.queryByText('Fake Printer')).not.toBeInTheDocument()
  expect(document.querySelector('input[type=file]')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Add to queue' }))
  const row = screen.getByRole('button', { name: 'Travel guide.pdf' }).closest('tr')!
  await userEvent.click(within(row).getByRole('button', { name: 'Print' }))
  await userEvent.click(screen.getByRole('button', { name: /Studio Color/ }))
  expect(await within(row).findByText('Completed', {}, { timeout: 5000 })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Try setup' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Set up later' }))
  expect(screen.getByText('Live demo')).toBeVisible()
  expect(network).not.toHaveBeenCalled()
}, 15000)
