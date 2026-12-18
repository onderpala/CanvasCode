import { create } from 'zustand'

export interface Tab {
  id: number
  /** null: the new tab page. */
  url: string | null
  title: string
  loading: boolean
  /** Playing sound right now. */
  audible: boolean
  /** Asked from outside to go somewhere; `n` tells two asks for one address apart. */
  request?: { url: string; n: number }
  /** Why the page did not load, until it loads. */
  problem?: string | null
}

interface BrowserState {
  tabs: readonly Tab[]
  active: number
  /** DevTools shown under the page. */
  devtools?: boolean
  /** Bringing in sign-ins from another browser. */
  importing?: boolean
}

const KEY = 'canvascode.browser'
const MOST_TABS = 30
let next = 1

function load(): BrowserState {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { urls?: unknown; active?: unknown } | null
    const urls = Array.isArray(saved?.urls) ? saved.urls.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)) : []
    if (urls.length > 0) {
      const tabs = urls.slice(0, MOST_TABS).map((url) => blank(url))
      const index = typeof saved?.active === 'number' ? Math.min(Math.max(0, saved.active), tabs.length - 1) : 0
      return { tabs, active: tabs[index].id }
    }
  } catch {}
  const tab = blank(null)
  return { tabs: [tab], active: tab.id }
}

function blank(url: string | null): Tab {
  return { id: next++, url, title: url ? hostOf(url) : 'New Tab', loading: false, audible: false }
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export const useBrowser = create<BrowserState>(() => (typeof localStorage === 'undefined' ? { tabs: [blank(null)], active: 1 } : load()))

// The open pages come back next time, wherever the app is opened.
useBrowser.subscribe((state) => {
  const urls = state.tabs.map((t) => t.url).filter((u) => u !== null)
  const active = state.tabs.filter((t) => t.url !== null).findIndex((t) => t.id === state.active)
  try {
    localStorage.setItem(KEY, JSON.stringify({ urls, active: Math.max(0, active) }))
  } catch {}
})

export function openTab(url: string | null, background = false): number {
  const tab = blank(url)
  useBrowser.setState((s) => {
    const at = s.tabs.findIndex((t) => t.id === s.active)
    const tabs = [...s.tabs.slice(0, at + 1), tab, ...s.tabs.slice(at + 1)].slice(-MOST_TABS)
    return { tabs, active: background ? s.active : tab.id }
  })
  return tab.id
}

export function closeTab(id: number): void {
  useBrowser.setState((s) => {
    const at = s.tabs.findIndex((t) => t.id === id)
    const tabs = s.tabs.filter((t) => t.id !== id)
    if (tabs.length === 0) {
      const tab = blank(null)
      return { tabs: [tab], active: tab.id }
    }
    return { tabs, active: s.active === id ? tabs[Math.min(at, tabs.length - 1)].id : s.active }
  })
}

export const updateTab = (id: number, patch: Partial<Tab>) =>
  useBrowser.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }))

let requests = 0

/**
 * Show an address, such as a dev server's: in the tab already on that site if
 * there is one, else in a new tab.
 */
export function openUrl(url: string): void {
  const origin = originOf(url)
  const { tabs, active } = useBrowser.getState()
  const same = [tabs.find((t) => t.id === active), ...tabs].find((t) => t && (t.url === null ? t.id === active : originOf(t.url) === origin))
  if (!same) {
    openTab(url)
    return
  }
  useBrowser.setState({ active: same.id })
  if (same.url === null) updateTab(same.id, { url, title: hostOf(url) })
  else updateTab(same.id, { request: { url, n: ++requests } })
}

const originOf = (url: string) => {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

export const activeTab = (): Tab => {
  const { tabs, active } = useBrowser.getState()
  return tabs.find((t) => t.id === active) ?? tabs[0]
}

export const SEARCH = 'https://www.google.com/search?q='

/** What was typed in the address bar: an address, or else a search. */
export function browserAddress(typed: string): string | null {
  const text = typed.trim()
  if (!text) return null
  if (/^https?:\/\//i.test(text)) {
    try {
      return new URL(text).href
    } catch {
      return SEARCH + encodeURIComponent(text)
    }
  }
  const looksLikeHost = !/\s/.test(text) && /^(localhost|[\w-]+(\.[\w-]+)+|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/i.test(text)
  if (looksLikeHost) {
    const local = /^(localhost|127\.|\d{1,3}(\.\d{1,3}){3})/i.test(text)
    try {
      return new URL(`${local ? 'http' : 'https'}://${text}`).href
    } catch {}
  }
  return SEARCH + encodeURIComponent(text)
}
