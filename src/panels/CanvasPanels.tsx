import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { useStore, useStoreApi, ViewportPortal, type ReactFlowState } from '@xyflow/react'
import type { Rect } from '../canvas/folders'
import { CloseIcon, HANDLES, PinIcon } from '../screen/ScreenLayer'
import { stretch } from './geometry'
import { useApp } from '../store'
import { activatePanel, groupMove, togglePicked, updatePanel, usePanels, usePicked, type Panel } from './panels'

export interface PanelView {
  status?: ReactNode
  content: ReactNode
}

interface CanvasPanelsProps {
  view: (panel: Panel) => PanelView
  /** Whether the plugin of a panel is on. */
  isOn: (panel: Panel) => boolean
  onAttach: (id: string) => void
  onClose: (id: string) => void
}

/** Panels that live on the canvas and move and zoom with it, like the files. */
export function CanvasPanels({ view, isOn, ...actions }: CanvasPanelsProps) {
  const panels = usePanels((s) => s.panels)
  const shown = panels.filter((p) => (p.open || p.kept) && p.onCanvas && isOn(p))

  // Input goes to the panel last clicked, until a click elsewhere.
  useEffect(() => {
    const onPointerDown = (e: globalThis.PointerEvent) => {
      const target = e.target as Element
      if (target.closest?.('.context-menu')) return
      activatePanel(target.closest?.<HTMLElement>('.canvas-panel')?.dataset.panel ?? null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  if (shown.length === 0) return null
  return (
    <ViewportPortal>
      {shown.map((panel) => (
        <CanvasPanel key={panel.id} panel={panel} {...view(panel)} {...actions} />
      ))}
    </ViewportPortal>
  )
}

/** Out of view by more than this part of the view, a panel stops drawing. */
const MARGIN = 0.25

function CanvasPanel({ panel, status, content, onAttach, onClose }: PanelView & Omit<CanvasPanelsProps, 'view' | 'isOn'> & { panel: Panel }) {
  const { id, title, accent } = panel
  const active = usePanels((s) => s.active === id)
  const picked = usePicked((s) => s.ids.has(id))
  const locked = useApp((s) => s.canvasLocked)
  const storeApi = useStoreApi()
  const ref = useRef<HTMLElement | null>(null)
  const gesture = useRef<{ kind: string; x: number; y: number; rect: Rect; zoom: number; now: Rect | null; group: boolean } | null>(null)
  const [live, setLive] = useState<Rect | null>(null)
  const rect = live ?? panel.rect
  const inView = useStore((s: ReactFlowState) => {
    const [tx, ty, zoom] = s.transform
    const marginX = s.width * MARGIN
    const marginY = s.height * MARGIN
    const left = rect.x * zoom + tx
    const top = rect.y * zoom + ty
    return left < s.width + marginX && left + rect.width * zoom > -marginX && top < s.height + marginY && top + rect.height * zoom > -marginY
  })

  // A click on the body only wakes the panel up; typing should work from then on.
  useEffect(() => {
    const root = ref.current
    if (active) root?.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus({ preventScroll: true })
    // A press on the canvas does not take the focus away by itself.
    else if (root?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
  }, [active])

  const begin = (kind: string) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    // Ctrl or Shift on the title bar: picked along with the selected cards, or not.
    if (kind === 'move' && (e.ctrlKey || e.metaKey || e.shiftKey)) {
      togglePicked(id)
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const group = kind === 'move' && picked && groupMove.current !== null
    gesture.current = { kind, x: e.clientX, y: e.clientY, rect: panel.rect, zoom: storeApi.getState().transform[2], now: null, group }
  }
  const drag = {
    onPointerMove: (e: PointerEvent) => {
      const g = gesture.current
      if (!g) return
      const dx = (e.clientX - g.x) / g.zoom
      const dy = (e.clientY - g.y) / g.zoom
      if (!g.now && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3) return
      if (g.group) {
        if (!g.now) groupMove.current?.start()
        g.now = { ...g.rect, x: g.rect.x + dx, y: g.rect.y + dy }
        groupMove.current?.move(dx, dy)
        return
      }
      g.now = g.kind === 'move' ? { ...g.rect, x: g.rect.x + dx, y: g.rect.y + dy } : stretch(g.rect, g.kind, dx, dy)
      setLive(g.now)
    },
    onPointerUp: () => {
      const now = gesture.current?.now
      const group = gesture.current?.group
      gesture.current = null
      if (group) {
        if (now) groupMove.current?.end()
        return
      }
      setLive(null)
      if (now) updatePanel(id, { rect: { x: Math.round(now.x), y: Math.round(now.y), width: Math.round(now.width), height: Math.round(now.height) } })
    },
    onPointerCancel: () => {
      if (gesture.current?.group && gesture.current.now) groupMove.current?.end()
      gesture.current = null
      setLive(null)
    },
  }

  return (
    <section
      ref={ref}
      className={`screen-window canvas-panel nopan nodrag${active || locked ? ' nowheel' : ''}${active ? ' is-active' : ''}${live ? ' is-moving' : ''}${picked ? ' is-picked' : ''}`}
      data-panel={id}
      aria-label={title}
      style={
        {
          left: rect.x, top: rect.y, width: rect.width, height: rect.height,
          // Hidden rather than removed: a page keeps its state, but stops drawing.
          visibility: (inView && panel.open) || live ? undefined : 'hidden',
          pointerEvents: panel.open ? undefined : 'none',
          '--node-accent': accent,
        } as CSSProperties
      }
    >
      <header className="screen-window__bar" onPointerDown={begin('move')} {...drag}>
        <span className="file-node__dot" style={{ background: accent }} />
        <span className="screen-window__title">{title}</span>
        {status}
        <button type="button" className="screen-window__detach" title="Attach to the screen" aria-label={`Attach ${title} to the screen`} onClick={() => onAttach(id)}>
          <PinIcon />
        </button>
        <button type="button" className="screen-window__detach" title="Close" aria-label={`Close ${title}`} onClick={() => onClose(id)}>
          <CloseIcon />
        </button>
      </header>
      <div className="screen-window__body">
        {content}
        {/* Until it is clicked, moving and zooming the canvas goes on over it. */}
        {!active && !locked && <div className="canvas-panel__shield" />}
      </div>
      {HANDLES.map((handle) => (
        <div key={handle} className={`screen-window__handle is-${handle}`} onPointerDown={begin(handle)} {...drag} />
      ))}
    </section>
  )
}
