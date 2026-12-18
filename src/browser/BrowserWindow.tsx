import { useEffect, useRef, useState } from 'react'
import type { Outcome } from '../plugins/plugins'
import type { PageClick } from '../preview/PreviewWindow'
import { browserAddress, closeTab, hostOf, openTab, updateTab, useBrowser, type Tab } from './browser'

/** The parts of Electron's <webview> element used here. */
interface Webview extends HTMLElement {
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
  cut: () => void
  copy: () => void
  paste: () => void
  selectAll: () => void
  executeJavaScript: (code: string) => Promise<unknown>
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
  onOpen: (callback: (value: unknown) => void) => () => void
}

const bridge = () => (window as unknown as { canvas?: { browser?: BrowserBridge } }).canvas?.browser

const views = new Map<number, Webview>()

/** Links that ask for a new tab, from any page in the browser. */
export function listenForTabs(): () => void {
  return (
    bridge()?.onOpen((value) => {
      const { url, background } = (value ?? {}) as { url?: unknown; background?: unknown }
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) openTab(url, background === true)
    }) ?? (() => {})
  )
}

/** A web browser of its own, with tabs: for reading up on things, or music while you work. */
export function BrowserWindow({ onMenu }: { onMenu: (x: number, y: number, click: PageClick) => void }) {
  const tabs = useBrowser((s) => s.tabs)
  const active = useBrowser((s) => s.active)
  const tab = tabs.find((t) => t.id === active)!
  const [typed, setTyped] = useState<string | null>(null)
  const [history, setHistory] = useState({ back: false, forward: false })
  const [importing, setImporting] = useState(false)
  const addressRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => setTyped(null), [active])
  useEffect(() => {
    const view = views.get(active)
    setHistory({ back: !!view && safe(() => view.canGoBack()), forward: !!view && safe(() => view.canGoForward()) })
  }, [active, tab.url])

  const go = (text: string) => {
    const url = browserAddress(text)
    if (!url) return
    setTyped(null)
    const view = views.get(active)
    if (view && tab.url) void view.loadURL(url).catch(() => {})
    else updateTab(active, { url, title: hostOf(url) })
    addressRef.current?.blur()
  }

  const view = () => views.get(active)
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
          placeholder="Search Google or type an address"
          aria-label="Address"
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={() => typed === '' && setTyped(null)}
        />
        <button type="button" title="Bring in your sign-ins from another browser" onClick={() => setImporting(true)}>Sign-ins</button>
      </form>

      <div className="preview__page">
        {tabs.map((t) =>
          t.url ? (
            <Page key={t.id} tab={t} shown={t.id === active} onMenu={onMenu} onHistory={(back, forward) => t.id === active && setHistory({ back, forward })} />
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
              <input name="q" autoFocus placeholder="Search Google or type an address" aria-label="Search" spellCheck={false} />
            </form>
            <p>Pages here keep playing while the browser is hidden. Your sign-ins stay apart from the web preview.</p>
            <button type="button" className="button" onClick={() => setImporting(true)}>Bring in sign-ins from Brave or Chrome…</button>
          </div>
        )}
        {importing && <ImportSignIns onClose={() => setImporting(false)} onDone={() => views.forEach((v) => safe(() => v.reload()))} />}
      </div>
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

function Page({ tab, shown, onMenu, onHistory }: { tab: Tab; shown: boolean; onMenu: (x: number, y: number, click: PageClick) => void; onHistory: (back: boolean, forward: boolean) => void }) {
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

  return (
    <webview
      ref={ref as React.Ref<HTMLWebViewElement>}
      src={start}
      partition="persist:browser"
      className={shown ? undefined : 'is-behind'}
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
