export const isDemo = import.meta.env.MODE === 'demo'

// The demo uses a fixed 12-page sample, so no PDF needs to leave the browser.
export function samplePages(selection: string) {
  const kind = selection.match(/^(odd|even)\b/)?.[0]
  const ranges = selection.slice(kind?.length ?? 0).trim() || '1-12'
  const pages = new Set<number>()
  for (const range of ranges.split(',')) {
    const [first, last = first] = range.split('-').map(Number)
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > 12 || first > last) return 0
    for (let page = first; page <= last; page++) {
      if (!kind || page % 2 === (kind === 'odd' ? 1 : 0)) pages.add(page)
    }
  }
  return pages.size
}
