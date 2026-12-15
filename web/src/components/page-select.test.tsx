import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { PageSelect, pageSelection, selectionError } from './page-select'

afterEach(cleanup)

const base = { mode: 'all' as const, page: 1, kind: 'all' as const, custom: '' }

function pagesInput() {
  const input = document.querySelector('input[name="pages"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('missing pages input')
  return input
}

test('submits original page numbers with optional odd/even filtering', () => {
  expect(pageSelection(base)).toBe('')
  expect(pageSelection({ ...base, kind: 'odd' })).toBe('odd')
  expect(pageSelection({ ...base, kind: 'even' })).toBe('even')
  expect(pageSelection({ ...base, mode: 'page', page: 4, kind: 'odd' })).toBe('4')
  expect(pageSelection({ ...base, mode: 'range', custom: ' 1-3, 5 ' })).toBe('1-3, 5')
  expect(pageSelection({ ...base, mode: 'range', custom: '1-3, 5', kind: 'even' })).toBe('even 1-3, 5')
  expect(selectionError('range', 'abc')).toBe('Use pages such as 1-3, 5')
  expect(selectionError('range', '1-3, 5')).toBe('')
  expect(selectionError('range', '0, 5')).toBe('Use positive page numbers and ascending ranges')
  expect(selectionError('range', '3-1')).toBe('Use positive page numbers and ascending ranges')
  expect(selectionError('range', '   ')).toBe('Enter a page range')
  expect(selectionError('all', 'abc')).toBe('')
  const longList = Array(499).fill('1').join(',')
  expect(selectionError('range', longList)).toBe('')
  expect(selectionError('range', longList, 'even')).toBe('Page selection is too long')
})

test('switches between all, single, and a range list without redundant rows', async () => {
  const user = userEvent.setup()
  const submit = vi.fn()
  render(<form onSubmit={event => { event.preventDefault(); submit(Object.fromEntries(new FormData(event.currentTarget))) }}>
    <PageSelect /><button type="submit">Add</button><button type="reset">Reset</button>
  </form>)
  expect(pagesInput()).toHaveValue('')
  expect(screen.queryByText('Adjust')).not.toBeInTheDocument()
  expect(screen.getByText('Include')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'All pages' }))
  await user.click(screen.getByRole('option', { name: 'Odd pages' }))
  expect(pagesInput()).toHaveValue('odd')
  expect(screen.queryByText('Edited')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Single' }))
  expect(pagesInput()).toHaveValue('1')
  expect(screen.queryByText('Include')).not.toBeInTheDocument()
  expect(screen.queryByText('Page 1')).not.toBeInTheDocument()
  screen.getByRole('spinbutton', { name: 'Page number' }).focus()
  await user.keyboard('{Shift>}{ArrowUp}{/Shift}')
  expect(pagesInput()).toHaveValue('11')

  await user.click(screen.getByRole('button', { name: 'Range' }))
  const range = screen.getByRole('textbox', { name: 'Page range' })
  expect(range).toHaveAttribute('placeholder', '1-3, 5')
  expect(range).toBeRequired()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).not.toHaveBeenCalled()
  await user.type(range, '1-3, 5')
  expect(pagesInput()).toHaveValue('odd 1-3, 5')
  await user.click(screen.getByRole('button', { name: 'Odd pages' }))
  await user.keyboard('{ArrowDown}{Enter}')
  expect(pagesInput()).toHaveValue('even 1-3, 5')
  await user.click(screen.getByRole('button', { name: 'Even pages' }))
  await user.click(screen.getByRole('option', { name: 'All pages' }))
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).toHaveBeenCalledWith({ pages: '1-3, 5' })

  await user.click(screen.getByRole('button', { name: 'Single' }))
  expect(pagesInput()).toHaveValue('11')
  await user.click(screen.getByRole('button', { name: 'Range' }))
  expect(screen.getByRole('textbox', { name: 'Page range' })).toHaveValue('1-3, 5')
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  expect(pagesInput()).toHaveValue('')
  expect(screen.queryByRole('textbox', { name: 'Page range' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'All pages' })).toBeInTheDocument()
})

test('blocks malformed ranges and permits a corrected list', async () => {
  const user = userEvent.setup()
  const submit = vi.fn()
  render(<form onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget).get('pages')) }}>
    <PageSelect /><button type="submit">Add</button>
  </form>)
  await user.click(screen.getByRole('button', { name: 'Range' }))
  const input = screen.getByRole('textbox', { name: 'Page range' })
  await user.type(input, 'abc')
  expect(screen.getByRole('alert')).toHaveTextContent('Use pages such as 1-3, 5')
  expect(input).toBeInvalid()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).not.toHaveBeenCalled()
  await user.clear(input)
  await user.type(input, '2, 4-6')
  expect(input).toBeValid()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).toHaveBeenCalledWith('2, 4-6')
})

test('lets users clear and replace a single page without submitting an empty field', async () => {
  const user = userEvent.setup()
  const submit = vi.fn()
  render(<form onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget).get('pages')) }}>
    <PageSelect /><button type="submit">Add</button>
  </form>)
  await user.click(screen.getByRole('button', { name: 'Single' }))
  const input = screen.getByRole('spinbutton', { name: 'Page number' })
  await user.clear(input)
  expect(input).toHaveValue('')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).not.toHaveBeenCalled()
  await user.type(input, '5')
  expect(input).toHaveValue('5')
  expect(pagesInput()).toHaveValue('5')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).toHaveBeenCalledWith('5')

  await user.clear(input)
  input.focus()
  await user.keyboard('{ArrowUp}')
  expect(input).toHaveValue('6')
  expect(pagesInput()).toHaveValue('6')
})

test('rejects whitespace-only ranges before submitting the form', async () => {
  const user = userEvent.setup()
  const submit = vi.fn()
  render(<form onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget).get('pages')) }}>
    <PageSelect /><button type="submit">Add</button>
  </form>)
  await user.click(screen.getByRole('button', { name: 'Range' }))
  const input = screen.getByRole('textbox', { name: 'Page range' })
  await user.type(input, '   ')
  expect(input).toBeInvalid()
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a page range')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).not.toHaveBeenCalled()
  await user.clear(input)
  await user.type(input, ' 2-4 ')
  expect(input).toBeValid()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).toHaveBeenCalledWith('2-4')
})

// Regression: an invalid field on the hidden tab blocked submit with no visible error,
// because the browser can't focus a field inside an inert panel.
test('shows the tab holding the first invalid field when submit is blocked', async () => {
  const user = userEvent.setup()
  const submit = vi.fn()
  render(<form onSubmit={event => { event.preventDefault(); submit() }}>
    <PageSelect options={<input aria-label="Copies" name="copies" type="number" min="1" max="100" defaultValue="1" />} />
    <button type="submit">Add</button>
  </form>)
  const copiesTab = screen.getByRole('tab', { name: 'Copies & color' })
  const pagesTab = screen.getByRole('tab', { name: 'Pages' })
  const copiesPanel = screen.getByRole('tabpanel', { hidden: true })

  await user.click(copiesTab)
  await user.clear(screen.getByLabelText('Copies'))
  await user.type(screen.getByLabelText('Copies'), '0')
  await user.click(pagesTab)
  expect(copiesPanel).toHaveAttribute('inert')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).not.toHaveBeenCalled()
  expect(copiesTab).toHaveAttribute('aria-selected', 'true')
  expect(copiesPanel).not.toHaveAttribute('inert')

  // And the other way: an invalid page range on the Pages tab while Copies & color is showing.
  await user.clear(screen.getByLabelText('Copies'))
  await user.type(screen.getByLabelText('Copies'), '2')
  await user.click(pagesTab)
  await user.click(screen.getByRole('button', { name: 'Range' }))
  await user.click(copiesTab)
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(submit).not.toHaveBeenCalled()
  expect(pagesTab).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('textbox', { name: 'Page range' }).closest('[data-tab]')).not.toHaveAttribute('inert')
})

test('leaves the tab alone when an earlier field outside it is the one reported', async () => {
  const user = userEvent.setup()
  render(<form onSubmit={event => event.preventDefault()}>
    <input aria-label="File" name="file" required />
    <PageSelect options={<input aria-label="Copies" name="copies" type="number" min="1" max="100" defaultValue="1" />} />
    <button type="submit">Add</button>
  </form>)
  await user.click(screen.getByRole('tab', { name: 'Copies & color' }))
  await user.clear(screen.getByLabelText('Copies'))
  await user.type(screen.getByLabelText('Copies'), '0')
  await user.click(screen.getByRole('tab', { name: 'Pages' }))
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(screen.getByRole('tab', { name: 'Pages' })).toHaveAttribute('aria-selected', 'true')
})
