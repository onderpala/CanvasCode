import { useEffect, useRef, useState } from 'react'
import type { Outcome } from '../plugins/plugins'
import { useServers } from '../preview/address'
import { describePicked, PICK_SCRIPT, readPicked, STOP_SCRIPT } from '../preview/picker'
import { DEVICES, usePreview, type Device } from '../preview/preview'
import { activeTab, browserAddress, closeTab, hostOf, openTab, updateTab, useBrowser, type Tab } from './browser'

/** The parts of Electron's <webview> element used here. */
export interface Webview extends HTMLElement {
  loadURL: (url: string) => Promise<void>
  reload: () => void
  stop: () => void
  goBack: () => void
  goForward: () => void
  canGoBack: () => boolean
  canGoForward: () => boolean
  getURL: () => string
  openDevTools: () => void
  inspectElement: (x: number, y: number) => void
  executeJavaScript: (code: string) => Promise<unknown>
  getWebContentsId: () => number
  cut: () => void
  copy: () => void
  paste: () => void
  selectAll: () => void
}

/** A right-click in a page, which Electron reports instead of showing a menu. */
export interface PageClick {
  view: Webview
  /** x and y are in this window, not in the page, also when the page is zoomed along with the canvas. */
  params: { x: number; y: number; linkURL: string; selectionText: string; isEditable: boolean }
}

export interface SignInSource {
  id: string
  browser: string
  profile: string
  account: string | null
}

export interface BrowserBridge {
  signInSources: () => Promise<Outcome<SignInSource[]>>
  importSignIns: (id: string) => Promise<Outcome<{ imported: number; skipped: number }>>
  clear: () => Promise<Outcome<null>>
  devtools: (pageId: number, hostId: number | null) => Promise<Outcome<null>>
  inspect: (pageId: number, x: number, y: number) => Promise<Outcome<null>>
  onOpen: (callback: (value: unknown) => void) => () => void
}

const bridge = () => (window as unknown as { canvas?: { browser?: BrowserBridge } }).canvas?.browser

const views = new Map<number, Webview>()
const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** Links that ask for a new tab, from any page. */
export function listenForTabs(): () => void {
  return (
    bridge()?.onOpen((value) => {
      const { url, background } = (value ?? {}) as { url?: unknown; background?: unknown }
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) openTab(url, background === true)
    }) ?? (() => {})
  )
}

/** Show or hide DevTools of the page shown, under it, in the same window. */
export const openWebDevTools = (show = !useBrowser.getState().devtools) => useBrowser.setState({ devtools: show })
/** Show the element at x, y of a page in DevTools under it; they open if they are not. */
export function inspectInPane(view: Webview, x: number, y: number): void {
  const id = safe(() => view.getWebContentsId())
  if (typeof id !== 'number') return
  // x and y are in this window: into the page's own pixels, also when it is zoomed with the canvas.
  const rect = view.getBoundingClientRect()
  const scale = rect.width / view.offsetWidth || 1
  useBrowser.setState({ devtools: true })
  // Waits in the main process until DevTools are connected.
  void bridge()?.inspect(id, (x - rect.left) / scale, (y - rect.top) / scale)
}
export const openSignIns = () => useBrowser.setState({ importing: true })

/** Reload the page shown, if a page has the focus. */
export function reloadFocusedPage(): boolean {
  const focused = document.activeElement
  if (focused?.tagName !== 'WEBVIEW') return false
  ;(focused as Webview).reload()
  return true
}

/**
 * One window for the web: your dev server next to the code, with Inspect to point
 * Claude at an element, and any other site in tabs, for reading up or music.
 */
export function WebWindow({ claudeOn, onMenu }: { claudeOn: boolean; onMenu: (x: number, y: number, click: PageClick) => void }) {
  const tabs = useBrowser((s) => s.tabs)
  const active = useBrowser((s) => s.active)
  const tab = tabs.find((t) => t.id === active) ?? tabs[0]
  const device = usePreview((s) => s.device)
  const picked = usePreview((s) => s.picked)
  const servers = useServers((s) => s.servers)
  const [typed, setTyped] = useState<string | null>(null)
  const [history, setHistory] = useState({ back: false, forward: false })
  const importing = useBrowser((s) => !!s.importing)
  const setImporting = (on: boolean) => useBrowser.setState({ importing: on })
  const devtools = useBrowser((s) => !!s.devtools)
  const [picking, setPicking] = useState(false)
  const [copied, setCopied] = useState(false)
  const addressRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setTyped(null)
    setPicking(false)
  }, [active])
  useEffect(() => {
    const view = views.get(active)
    setHistory({ back: !!view && safe(() => view.canGoBack()), forward: !!view && safe(() => view.canGoForward()) })
  }, [active, tab.url])

  const go = (text: string) => {
    const url = browserAddress(text)
    if (!url) return
    setTyped(null)
    const view = views.get(active)
    if (view && tab.url) {
      updateTab(active, { problem: null })
      void view.loadURL(url).catch(() => {})
    } else updateTab(active, { url, title: hostOf(url) })
    addressRef.current?.blur()
  }

  const togglePick = async () => {
    const view = views.get(active)
    if (!view) return
    if (picking) {
      setPicking(false)
      void view.executeJavaScript(STOP_SCRIPT).catch(() => {})
      return
    }
    setPicking(true)
    setCopied(false)
    const answer = await view.executeJavaScript(PICK_SCRIPT).catch(() => null)
    setPicking(false)
    const element = readPicked(answer)
    if (element) usePreview.setState({ picked: { url: activeTab().url ?? '', element } })
  }

  const view = () => views.get(active)
  const width = DEVICES[device]
  return (
    <div className="preview browser">
      <div className="browser__tabs" role="tablist">
        {tabs.map((t) => (
          <div
            key={t.id}
            role="tab"
            aria-selected={t.id === active}
            className={`browser__tab${t.id === active ? ' is-active' : ''}`}
            title={t.url ?? 'New Tab'}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                closeTab(t.id)
              } else if (e.button === 0) useBrowser.setState({ active: t.id })
            }}
          >
            {t.loading ? <span className="browser__spinner" /> : t.audible ? <span className="browser__sound" aria-label="Playing sound">♪</span> : null}
            <span className="browser__title">{t.title || 'New Tab'}</span>
            <button type="button" aria-label={`Close ${t.title}`} onMouseDown={(e) => e.stopPropagation()} onClick={() => closeTab(t.id)}>×</button>
          </div>
        ))}
        <button type="button" className="browser__new" title="New tab" aria-label="New tab" onClick={() => openTab(null)}>+</button>
      </div>
      <form
        className="preview__bar"
        onSubmit={(e) => {
          e.preventDefault()
          go(typed ?? tab.url ?? '')
        }}
      >
        <button type="button" title="Back" aria-label="Back" disabled={!history.back} onClick={() => view()?.goBack()}>‹</button>
        <button type="button" title="Forward" aria-label="Forward" disabled={!history.forward} onClick={() => view()?.goForward()}>›</button>
        <button type="button" title={tab.loading ? 'Stop' : 'Reload'} aria-label={tab.loading ? 'Stop' : 'Reload'} disabled={!tab.url}
          onClick={() => (tab.loading ? view()?.stop() : view()?.reload())}>
          {tab.loading ? '×' : '↻'}
        </button>
        <input
          ref={addressRef}
          value={typed ?? tab.url ?? ''}
          placeholder="Search Google, or type an address such as localhost:3000"
          aria-label="Address"
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => typed === '' && setTyped(null)}
        />
        <select aria-label="Width" value={device} onChange={(e) => usePreview.setState({ device: e.target.value as Device })}>
          <option value="fill">Full width</option>
          <option value="tablet">Tablet</option>
          <option value="phone">Phone</option>
        </select>
        <button type="button" className={`preview__pick${picking ? ' is-active' : ''}`} disabled={!tab.url} onClick={() => void togglePick()}
          title="Click an element in the page to see its details, and point Claude to it">
          {picking ? 'Click an element' : 'Inspect'}
        </button>
        <button type="button" className={devtools ? 'is-active' : undefined} disabled={!tab.url} title="DevTools of this page, under it (right-click for more)"
          aria-pressed={devtools} onClick={() => openWebDevTools()}>DevTools</button>
      </form>

      <div className="preview__page">
        {tabs.map((t) =>
          t.url ? (
            <Page key={t.id} tab={t} shown={t.id === active} width={width} onMenu={onMenu}
              onHistory={(back, forward) => t.id === active && setHistory({ back, forward })} />
          ) : null,
        )}
        {!tab.url && (
          <div className="preview__empty browser__home">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const input = e.currentTarget.elements.namedItem('q') as HTMLInputElement
                go(input.value)
              }}
            >
              <input name="q" autoFocus placeholder="Search Google, or type an address" aria-label="Search" spellCheck={false} />
            </form>
            {servers.length > 0 ? (
              <>
                <p>Running on this computer:</p>
                <div className="browser__servers">
                  {servers.map((server) => (
                    <button key={server.url} type="button" className="button" onClick={() => go(server.url)}>{shortUrl(server.url)}</button>
                  ))}
                </div>
              </>
            ) : (
              <p>Start your dev server in a terminal and its address appears here. Pages keep playing while this window is hidden.</p>
            )}
            <button type="button" className="button" onClick={() => setImporting(true)}>Bring in sign-ins from Brave or Chrome…</button>
          </div>
        )}
        {tab.url && tab.problem && (
          <div className="preview__problem" role="status">
            <p>{tab.problem}</p>
            <button type="button" className="button" onClick={() => go(tab.url!)}>Try again</button>
            {servers.filter((s) => s.url !== tab.url).map((server) => (
              <button key={server.url} type="button" className="button" onClick={() => go(server.url)}>Open {shortUrl(server.url)}</button>
            ))}
          </div>
        )}
        {importing && <ImportSignIns onClose={() => setImporting(false)} onDone={() => views.forEach((v) => safe(() => v.reload()))} />}
      </div>
      {devtools && tab.url && <DevToolsPane key={tab.id} tabId={tab.id} />}

      {picked && (
        <div className="preview__picked">
          <div className="preview__element">
            <strong title={picked.element.selector}>{picked.element.selector.split(' > ').pop()}</strong>
            <span>{picked.element.width} × {picked.element.height}</span>
            <span className="preview__spacer" />
            <button type="button" className="button" onClick={() => openWebDevTools(true)}>DevTools</button>
            <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(describePicked(picked.url, picked.element)).then(() => setCopied(true))}>
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button type="button" className="preview__dismiss" aria-label="Forget this element" onClick={() => usePreview.setState({ picked: null })}>×</button>
          </div>
          <dl>
            {Object.entries(picked.element.styles).map(([key, value]) => (
              <div key={key}><dt>{key}</dt><dd title={value}>{value}</dd></div>
            ))}
          </dl>
          {claudeOn && <p>Goes with your next messages to Claude until you remove it.</p>}
        </div>
      )}
    </div>
  )
}

function safe<T>(read: () => T): T | false {
  try {
    return read()
  } catch {
    return false
  }
}

function Page({ tab, shown, width, onMenu, onHistory }: {
  tab: Tab
  shown: boolean
  width: number
  onMenu: (x: number, y: number, click: PageClick) => void
  onHistory: (back: boolean, forward: boolean) => void
}) {
  const ref = useRef<Webview | null>(null)
  const callbacks = useRef({ onMenu, onHistory })
  callbacks.current = { onMenu, onHistory }
  // Where it starts; later moves go through the view itself, or it would load twice.
  const [start] = useState(tab.url!)

  useEffect(() => {
    const view = ref.current
    if (!view) return
    views.set(tab.id, view)
    const on = (type: string, listener: (event: Event & Record<string, unknown>) => void) => {
      view.addEventListener(type, listener as EventListener)
      return () => view.removeEventListener(type, listener as EventListener)
    }
    const moved = (event: Event & Record<string, unknown>) => {
      if (event.isMainFrame === false) return
      updateTab(tab.id, { url: String(event.url) })
      callbacks.current.onHistory(view.canGoBack(), view.canGoForward())
    }
    const offs = [
      on('did-start-loading', () => updateTab(tab.id, { loading: true })),
      on('did-stop-loading', () => updateTab(tab.id, { loading: false })),
      on('did-start-navigation', (event) => {
        if (event.isMainFrame !== false && !event.isInPlace) updateTab(tab.id, { problem: null })
      }),
      on('did-fail-load', (event) => {
        // -3: replaced by another load before it was done.
        if (event.isMainFrame === false || event.errorCode === -3) return
        updateTab(tab.id, {
          problem: event.errorCode === -102 ? 'Nothing answers at this address. Is the server running?' : `The page did not load: ${String(event.errorDescription)}`,
        })
      }),
      on('render-process-gone', () => updateTab(tab.id, { problem: 'The page has crashed.' })),
      on('page-title-updated', (event) => updateTab(tab.id, { title: String(event.title) })),
      on('media-started-playing', () => updateTab(tab.id, { audible: true })),
      on('media-paused', () => updateTab(tab.id, { audible: false })),
      on('did-navigate', moved),
      on('did-navigate-in-page', moved),
      on('context-menu', (event) => {
        const params = event.params as PageClick['params']
        callbacks.current.onMenu(params.x, params.y, { view, params })
      }),
    ]
    return () => {
      offs.forEach((off) => off())
      views.delete(tab.id)
    }
  }, [tab.id])

  // Asked from outside, such as a terminal's server address.
  useEffect(() => {
    if (tab.request) void ref.current?.loadURL(tab.request.url).catch(() => {})
  }, [tab.request])

  return (
    <webview
      ref={ref as React.Ref<HTMLWebViewElement>}
      src={start}
      partition="persist:browser"
      className={shown ? undefined : 'is-behind'}
      style={width ? { width, maxWidth: '100%', left: `max(0px, calc(50% - ${width / 2}px))` } : undefined}
      {...({ allowpopups: 'true' } as object)}
    />
  )
}

function ImportSignIns({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [sources, setSources] = useState<SignInSource[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [state, setState] = useState<{ busy?: boolean; message?: string; problem?: string }>({})

  useEffect(() => {
    void bridge()?.signInSources().then((result) => {
      if (!result.ok) return setState({ problem: result.message })
      setSources(result.value)
      setChosen(result.value.find((s) => s.browser === 'Brave')?.id ?? result.value[0]?.id ?? null)
    })
  }, [])

  const run = async () => {
    if (!chosen) return
    setState({ busy: true })
    const result = await bridge()!.importSignIns(chosen)
    if (!result.ok) return setState({ problem: result.message })
    const { imported, skipped } = result.value
    setState({ message: `Brought in ${imported.toLocaleString('en')} sign-in cookies${skipped ? `; ${skipped.toLocaleString('en')} could not be read` : ''}. Open pages were reloaded.` })
    onDone()
  }

  return (
    <div className="browser__import" role="dialog" aria-label="Bring in sign-ins">
      <h3>Bring in sign-ins</h3>
      <p>
        Copies the cookies of a browser profile on this computer into this browser, so you stay signed in to the same sites, Google
        among them. Your passwords are not copied, and the other browser is left as it is. Do this only with your own profile.
      </p>
      {sources === null && !state.problem && <p>Looking for browsers…</p>}
      {sources?.length === 0 && <p>No Brave, Chrome, Chromium or Edge profile was found.</p>}
      {sources && sources.length > 0 && (
        <div className="browser__sources">
          {sources.map((s) => (
            <label key={s.id}>
              <input type="radio" name="source" checked={chosen === s.id} onChange={() => setChosen(s.id)} />
              <span>
                <strong>{s.browser}</strong> {s.profile}
                {s.account && <em> · {s.account}</em>}
              </span>
            </label>
          ))}
        </div>
      )}
      {state.problem && <p className="browser__problem">{state.problem}</p>}
      {state.message && <p>{state.message}</p>}
      <div className="browser__actions">
        <button type="button" className="button" onClick={onClose}>{state.message ? 'Done' : 'Cancel'}</button>
        {!state.message && (
          <button type="button" className="button is-primary" disabled={!chosen || state.busy} onClick={() => void run()}>
            {state.busy ? 'Bringing in…' : 'Bring in'}
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * DevTools of a tab, drawn in an empty page under it: the page's DevTools are
 * pointed there by the main process. A new empty page each time, as one that
 * held DevTools cannot take them again.
 */
function DevToolsPane({ tabId }: { tabId: number }) {
  const hostRef = useRef<Webview | null>(null)
  const [height, setHeight] = useState(() => Number(localStorage.getItem('canvascode.devtools-height')) || 320)
  const [problem, setProblem] = useState<string | null>(null)
  const drag = useRef<{ y: number; height: number } | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let done = false
    const ready = () => {
      if (done) return
      done = true
      const page = views.get(tabId)
      const hostId = safe(() => host.getWebContentsId())
      const id = page && safe(() => page.getWebContentsId())
      if (!page || typeof id !== 'number' || typeof hostId !== 'number') return setProblem('The page is not ready yet. Try again in a moment.')
      void bridge()?.devtools(id, hostId).then((result) => {
        if (!result.ok) setProblem(result.message)
      })
    }
    host.addEventListener('dom-ready', ready)
    return () => {
      host.removeEventListener('dom-ready', ready)
    }
  }, [tabId])

  return (
    <div className="browser__devtools" style={{ height }}>
      <div
        className="browser__devtools-edge"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { y: e.clientY, height }
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          // In the window's own pixels, also when it is zoomed on the canvas.
          const scale = e.currentTarget.getBoundingClientRect().width / e.currentTarget.offsetWidth || 1
          setHeight(Math.max(120, Math.min(1400, drag.current.height - (e.clientY - drag.current.y) / scale)))
        }}
        onPointerUp={() => {
          drag.current = null
          localStorage.setItem('canvascode.devtools-height', String(Math.round(height)))
        }}
      />
      <div className="browser__devtools-bar">
        <span>DevTools</span>
        {problem && <span className="browser__devtools-problem">{problem}</span>}
        <button type="button" aria-label="Close DevTools" title="Close DevTools" onClick={() => openWebDevTools(false)}>×</button>
      </div>
      <webview ref={hostRef as React.Ref<HTMLWebViewElement>} src="about:blank" partition="persist:browser" className="browser__devtools-host" />
    </div>
  )
}
