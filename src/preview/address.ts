import { create } from 'zustand'

/** Turn what was typed into a web address, or null when it is none. */
export function toAddress(typed: string): string | null {
  const text = typed.trim()
  if (!text || /\s/.test(text)) return null
  // Just a port, as dev servers are often remembered.
  if (/^:?\d{2,5}$/.test(text)) return `http://localhost:${text.replace(':', '')}/`
  const local = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\]|10(\.\d+){3}|192\.168(\.\d+){2})(:\d+)?([/?#]|$)/i.test(text)
  const named = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+:\d+([/?#]|$)/.test(text)
  try {
    const url = new URL(named ? text : `${local ? 'http' : 'https'}://${text}`)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!local && !named && !url.hostname.includes('.')) return null
    // Means "every address" to a server, and nothing to a browser.
    if (url.hostname === '0.0.0.0' || url.hostname === '[::]') url.hostname = 'localhost'
    return url.href
  } catch {
    return null
  }
}

const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g
const LOCAL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)?(?:\/[\w\-./?=&%#~]*)?/gi

/** Addresses on this computer in the output of a program, such as a dev server's. */
export function localAddresses(output: string): string[] {
  const found = output.replace(ESCAPES, '').match(LOCAL) ?? []
  return [...new Set(found.map((url) => toAddress(url.replace(/[.]+$/, ''))).filter((url) => url !== null))]
}

const MOST = 5
const TAIL = 300

/** Addresses printed in terminals, the latest first, with the terminal each came from. */
export const useServers = create<{ servers: ReadonlyArray<{ url: string; source: string }> }>(() => ({ servers: [] }))

const tails = new Map<string, string>()

export function noteOutput(source: string, data: string): void {
  // An address can be split over two pieces of output.
  const text = (tails.get(source) ?? '') + data
  tails.set(source, text.slice(-TAIL))
  if (!text.includes('http')) return
  // Cut off at the end of the piece: wait for the rest.
  const complete = text.replace(/\S+$/, (last) => (/[\r\n]$/.test(text) ? last : ''))
  const { servers } = useServers.getState()
  const fresh = localAddresses(complete).filter((url) => !servers.some((s) => s.url === url))
  if (fresh.length === 0) return
  useServers.setState({ servers: [...fresh.reverse().map((url) => ({ url, source })), ...servers].slice(0, MOST) })
}

/** A terminal was closed, and its servers with it. */
export function forgetOutput(source: string): void {
  tails.delete(source)
  const { servers } = useServers.getState()
  const left = servers.filter((s) => s.source !== source)
  if (left.length < servers.length) useServers.setState({ servers: left })
}
