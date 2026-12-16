import { useEffect, useRef, useState } from 'react'
import { toAddress, useServers } from './address'
import { describePicked, PICK_SCRIPT, readPicked, STOP_SCRIPT } from './picker'
import { DEVICES, previewControls, usePreview, type Device } from './preview'

/** The parts of Electron's <webview> element used here. */
interface Webview extends HTMLElement {
  loadURL: (url: string) => Promise<void>
  reload: () => void
  stop: () => void
  goBack: () => void
  goForward: () => void
  canGoBack: () => boolean
  canGoForward: () => boolean
  executeJavaScript: (code: string) => Promise<unknown>
  openDevTools: () => void
  inspectElement: (x: number, y: number) => void
  cut: () => void
  copy: () => void
  paste: () => void
  selectAll: () => void
}

/** A right-click in the page, which Electron reports instead of showing a menu. */
export interface PageClick {
  view: Webview
  /** x and y are in this window, not in the page, also when the page is zoomed along with the canvas. */
  params: { x: number; y: number; linkURL: string; selectionText: string; isEditable: boolean }
}

const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

/** A web page next to the code, usually from a dev server on this computer. */
export function PreviewWindow({ claudeOn, onMenu }: { claudeOn: boolean; onMenu: (x: number, y: number, click: PageClick) => void }) {
  const onMenuRef = useRef(onMenu)
  onMenuRef.current = onMenu
  const viewRef = useRef<Webview | null>(null)
  const ready = useRef(false)
  const url = usePreview((s) => s.url)
  const device = usePreview((s) => s.device)
  const picked = usePreview((s) => s.picked)
  const servers = useServers((s) => s.servers)
  /** Where the view starts. Later moves go through the view itself, or it would load twice. */
  const [start, setStart] = useState(url)
  const [typed, setTyped] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [copied, setCopied] = useState(false)
  const [history, setHistory] = useState({ back: false, forward: false })

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    ready.current = false
    const on = (type: string, listener: (event: Event & Record<string, unknown>) => void) => {
      view.addEventListener(type, listener as EventListener)
      return () => view.removeEventListener(type, listener as EventListener)
    }
    const moved = (event: Event & Record<string, unknown>) => {
      if (event.isMainFrame === false) return
      usePreview.setState({ url: String(event.url) })
      setHistory({ back: view.canGoBack(), forward: view.canGoForward() })
    }
    const offs = [
      on('dom-ready', () => (ready.current = true)),
      on('did-start-loading', () => setLoading(true)),
      on('did-stop-loading', () => setLoading(false)),
      on('did-start-navigation', (event) => {
        if (event.isMainFrame === false || event.isInPlace) return
        setProblem(null)
        setPicking(false)
      }),
      on('did-navigate', moved),
      on('did-navigate-in-page', moved),
      on('did-fail-load', (event) => {
        // -3: replaced by another load before it was done.
        if (event.isMainFrame === false || event.errorCode === -3) return
        setProblem(
          event.errorCode === -102
            ? 'Nothing answers at this address. Is the server running?'
            : `The page did not load: ${String(event.errorDescription)}`,
        )
      }),
      on('context-menu', (event) => {
        const params = event.params as PageClick['params']
        onMenuRef.current(params.x, params.y, { view, params })
      }),
      on('render-process-gone', () => setProblem('The page has crashed.')),
    ]
    return () => offs.forEach((off) => off())
  }, [start])

  const go = (text: string) => {
    const next = toAddress(text)
    if (!next) return setProblem('Type a web address, such as localhost:3000.')
    setTyped(null)
    setProblem(null)
    usePreview.setState({ url: next })
    const view = viewRef.current
    if (view && ready.current) void view.loadURL(next).catch(() => {})
    else setStart(next)
  }

  const goRef = useRef(go)
  goRef.current = go
  useEffect(() => {
    previewControls.go = (next) => goRef.current(next)
    return () => {
      previewControls.go = null
    }
  }, [])

  const togglePick = async () => {
    const view = viewRef.current
    if (!view || !ready.current) return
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
    if (element) usePreview.setState({ picked: { url: usePreview.getState().url ?? '', element } })
  }

  const width = DEVICES[device]
  return (
    <div className="preview">
      <form
        className="preview__bar"
        onSubmit={(e) => {
          e.preventDefault()
          go(typed ?? url ?? '')
        }}
      >
        <button type="button" title="Back" aria-label="Back" disabled={!history.back} onClick={() => viewRef.current?.goBack()}>‹</button>
        <button type="button" title="Forward" aria-label="Forward" disabled={!history.forward} onClick={() => viewRef.current?.goForward()}>›</button>
        <button type="button" title={loading ? 'Stop' : 'Reload'} aria-label={loading ? 'Stop' : 'Reload'} disabled={!start}
          onClick={() => (loading ? viewRef.current?.stop() : ready.current && viewRef.current?.reload())}>
          {loading ? '×' : '↻'}
        </button>
        <input
          value={typed ?? url ?? ''}
          placeholder="localhost:3000"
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
        <button type="button" className={`preview__pick${picking ? ' is-active' : ''}`} disabled={!start} onClick={() => void togglePick()}
          title="Click an element in the page to see its details">
          {picking ? 'Click an element' : 'Inspect'}
        </button>
      </form>

      <div className="preview__page">
        {start ? (
          <webview
            ref={viewRef as React.Ref<HTMLWebViewElement>}
            src={start}
            partition="persist:preview"
            // Only handed to the main process, which opens the link in this view.
            {...({ allowpopups: 'true' } as object)}
            style={width ? { width, maxWidth: '100%' } : undefined}
          />
        ) : (
          <div className="preview__empty">
            <p>{servers.length > 0 ? 'Running on this computer:' : 'Start your dev server in a terminal, and its address appears here. Or type one above.'}</p>
            {servers.map((server) => (
              <button key={server.url} type="button" className="button" onClick={() => go(server.url)}>{shortUrl(server.url)}</button>
            ))}
          </div>
        )}
        {problem && (
          <div className="preview__problem" role="status">
            <p>{problem}</p>
            {start && <button type="button" className="button" onClick={() => go(url ?? start)}>Try again</button>}
            {servers.filter((s) => s.url !== url).map((server) => (
              <button key={server.url} type="button" className="button" onClick={() => go(server.url)}>Open {shortUrl(server.url)}</button>
            ))}
          </div>
        )}
      </div>

      {picked && (
        <div className="preview__picked">
          <div className="preview__element">
            <strong title={picked.element.selector}>{picked.element.selector.split(' > ').pop()}</strong>
            <span>{picked.element.width} × {picked.element.height}</span>
            <span className="preview__spacer" />
            <button type="button" className="button" onClick={() => viewRef.current && ready.current && viewRef.current.openDevTools()}>DevTools</button>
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

export const openPreviewDevTools = () => document.querySelector<Webview>('.preview webview')?.openDevTools()

/** Reload the page shown, if it is the preview that has focus. */
export function reloadFocusedPreview(): boolean {
  const focused = document.activeElement
  if (focused?.tagName !== 'WEBVIEW') return false
  ;(focused as Webview).reload()
  return true
}
