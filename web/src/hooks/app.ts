import { useEffect, useState } from 'react'
import { isDemo } from '@/lib/demo'

type Theme = 'light' | 'dark' | 'system'
function parsePreviewHash(hash = typeof location === 'undefined' ? '' : location.hash) {
  return { on: isDemo || hash.startsWith('#preview') }
}
export function usePreview() {
  const [preview, setPreview] = useState(() => parsePreviewHash())
  useEffect(() => {
    const sync = () => setPreview(parsePreviewHash())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  return preview
}
export function useSidebar() {
  const [collapsed, setCollapsed] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem('printle-sidebar') === 'collapsed')
  useEffect(() => {
    document.documentElement.dataset.sidebar = collapsed ? 'collapsed' : 'expanded'
    localStorage.setItem('printle-sidebar', collapsed ? 'collapsed' : 'expanded')
  }, [collapsed])
  return { collapsed, setCollapsed, toggle: () => setCollapsed(current => !current) }
}
export function useTheme() {
  const [value, setValue] = useState<Theme>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('printle-theme') : null
    return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
  })
  const resolved = value === 'system'
    ? (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : value
  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark')
    localStorage.setItem('printle-theme', value)
  }, [value, resolved])
  return { value, resolved, set: setValue }
}
