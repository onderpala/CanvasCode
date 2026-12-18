import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { floatAt, MIN_WIDTH, resize, settle, type Placement, type Rect, type Side } from './placement'

export interface ScreenWindow {
  id: string
  title: string
  /** Shown before the title, such as an unsaved mark. */
  mark?: ReactNode
  accent?: string
  placement: Placement
  /** Higher is further to the front. */
  z: number
  content: ReactNode
  /** Shown at the right of the title bar. */
  status?: ReactNode
  /** Not from the canvas: the button closes it instead of returning it there. */
  closable?: 'Hide' | 'Close'
  /** Set for windows that can also be a card on the canvas. */
  onCanvas?: () => void
  /** Kept in the page while closed, so what plays in it goes on. */
  hidden?: boolean
}

interface ScreenLayerProps {
  windows: ScreenWindow[]
  dockWidths: Record<Side, number>
  onDockWidth: (side: Side, width: number) => void
  onPlace: (id: string, placement: Placement) => void
  onRaise: (id: string) => void
  onDetach: (id: string) => void
}

export const HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
/** Pointer travel before a press on the title bar counts as a move. */
const DRAG_THRESHOLD = 4
/** Dropping a window with the pointer this close to the left or right edge docks it. */
const DOCK_ZONE = 24
/** The largest part of the area a docked side takes: some canvas always stays in view. */
export const maxDock = (windows: ScreenWindow[]) =>
  (['left', 'right'] as const).every((side) => windows.some((w) => w.placement.dock === side)) ? 0.45 : 0.8

/**
 * Windows attached to the screen: they stay where they are while the canvas
 * moves underneath. What is inside is up to the caller.
 */
export function ScreenLayer({ windows, dockWidths, onDockWidth, ...actions }: ScreenLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null)
  const [preview, setPreview] = useState<Side | null>(null)
  const shown = windows.filter((w) => !w.hidden)
  const max = maxDock(shown)
  const docked = (side: Side) => shown.filter((w) => w.placement.dock === side)

  return (
    <div className="screen-layer" ref={layerRef}>
      {preview && (
        <div className={`screen-layer__preview is-${preview}`} style={{ width: `min(${dockWidths[preview]}px, ${max * 100}%)` }} />
      )}
      {windows.map((window) => {
        const { dock } = window.placement
        const stack = dock ? docked(dock) : []
        return (
          <Window
            key={window.id}
            window={window}
            layer={layerRef}
            dockWidth={dock ? dockWidths[dock] : 0}
            maxDock={max}
            index={stack.indexOf(window)}
            total={stack.length}
            onPreview={setPreview}
            onDockWidth={onDockWidth}
            {...actions}
          />
        )
      })}
    </div>
  )
}

interface WindowProps extends Pick<ScreenLayerProps, 'onDockWidth' | 'onPlace' | 'onRaise' | 'onDetach'> {
  window: ScreenWindow
  layer: React.RefObject<HTMLDivElement | null>
  dockWidth: number
  maxDock: number
  /** Place among the windows docked on the same side. */
  index: number
  total: number
  onPreview: (side: Side | null) => void
}

interface Gesture {
  /** 'move', or the edges being resized. */
  kind: string
  startX: number
  startY: number
  rect: Rect
  area: DOMRect
  /** Last position, once the pointer has moved far enough. */
  now: Rect | null
  dock: Side | null
}

function Window({
  window: { id, title, mark, accent, placement, z, content, status, closable, onCanvas, hidden },
  layer,
  dockWidth,
  maxDock,
  index,
  total,
  onPreview,
  onDockWidth,
  onPlace,
  onRaise,
  onDetach,
}: WindowProps) {
  const ref = useRef<HTMLElement | null>(null)
  const gesture = useRef<Gesture | null>(null)
  const [live, setLive] = useState<Rect | null>(null)
  const { dock } = placement

  const begin = (kind: string) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    const area = layer.current!.getBoundingClientRect()
    const box = ref.current!.getBoundingClientRect()
    e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current = {
      kind,
      startX: e.clientX,
      startY: e.clientY,
      rect: { x: box.x - area.x, y: box.y - area.y, width: box.width, height: box.height },
      area,
      now: null,
      dock: null,
    }
  }

  const move = (e: PointerEvent<HTMLElement>) => {
    const g = gesture.current
    if (!g) return
    const dx = e.clientX - g.startX
    const dy = e.clientY - g.startY
    if (!g.now && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    if (g.kind !== 'move') {
      g.now = resize(g.rect, g.kind, dx, dy, g.area)
      if (dock) onDockWidth(dock, Math.min(g.now.width, g.area.width * maxDock))
      else setLive(g.now)
      return
    }
    if (dock && !g.now) {
      // Pulled off its side: back to the floating size, still under the pointer.
      const grab = (g.startX - g.area.x - g.rect.x) / g.rect.width
      g.rect = {
        x: g.startX - g.area.x - grab * placement.width,
        y: g.rect.y,
        width: placement.width,
        height: placement.height,
      }
    }
    g.now = settle({ ...g.rect, x: g.rect.x + dx, y: g.rect.y + dy }, g.area)
    g.dock =
      e.clientX < g.area.left + DOCK_ZONE ? 'left' : e.clientX > g.area.right - DOCK_ZONE ? 'right' : null
    onPreview(g.dock)
    setLive(g.now)
  }

  const finish = (commit: boolean) => () => {
    const g = gesture.current
    gesture.current = null
    if (!g) return
    onPreview(null)
    setLive(null)
    if (!commit || !g.now) return
    if (g.kind !== 'move' && dock) return
    // Docking keeps the place it came from, for when it floats again.
    const from = dock || !g.dock ? g.now : g.rect
    onPlace(id, { ...floatAt(from, g.area), dock: g.kind === 'move' ? g.dock : null })
  }

  const drag = {
    onPointerMove: move,
    onPointerUp: finish(true),
    onPointerCancel: finish(false),
  }

  let style: CSSProperties
  if (live) {
    style = { left: live.x, top: live.y, width: live.width, height: live.height, zIndex: z }
  } else if (dock) {
    style = {
      [dock]: 0,
      top: `${(index / total) * 100}%`,
      width: `min(${dockWidth}px, ${maxDock * 100}%)`,
      height: `${100 / total}%`,
    }
  } else {
    const { x, y, width, height, fromRight, fromBottom } = placement
    style = {
      // Pushed back in when the area has become too small for the old distance.
      [fromRight ? 'right' : 'left']: `max(0px, min(${x}px, 100% - ${width}px))`,
      [fromBottom ? 'bottom' : 'top']: `max(0px, min(${y}px, 100% - ${height}px))`,
      width: `min(${width}px, 100%)`,
      height: `min(${height}px, 100%)`,
      zIndex: z,
    }
  }
  if (hidden) style = { ...style, visibility: 'hidden', pointerEvents: 'none' }

  const handles = dock ? [dock === 'left' ? 'e' : 'w'] : HANDLES
  return (
    <section
      ref={ref}
      className={`screen-window${dock && !live ? ` is-docked is-${dock}` : ''}${live ? ' is-moving' : ''}`}
      data-window={id}
      aria-label={title}
      style={{ ...style, minWidth: dock ? undefined : Math.min(MIN_WIDTH, placement.width), '--node-accent': accent } as CSSProperties}
      onPointerDownCapture={() => onRaise(id)}
    >
      <header className="screen-window__bar" onPointerDown={begin('move')} {...drag}>
        <span className="file-node__dot" style={{ background: accent }} />
        <span className="screen-window__title">
          {mark}
          {title}
        </span>
        {status}
        {onCanvas && (
          <button type="button" className="screen-window__detach" title="Move to the canvas" aria-label={`Move ${title} to the canvas`} onClick={onCanvas}>
            <PinIcon off />
          </button>
        )}
        <button
          type="button"
          className="screen-window__detach"
          title={closable ?? 'Return to the canvas'}
          aria-label={closable ? `${closable} ${title}` : `Return ${title} to the canvas`}
          onClick={() => onDetach(id)}
        >
          {closable ? <CloseIcon /> : <PinIcon off />}
        </button>
      </header>
      <div className="screen-window__body">{content}</div>
      {handles.map((handle) => (
        <div key={handle} className={`screen-window__handle is-${handle}`} onPointerDown={begin(handle)} {...drag} />
      ))}
    </section>
  )
}

export const CloseIcon = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden>
    <path d="m4 4 8 8M12 4l-8 8" />
  </svg>
)

/** The pin used wherever something is attached to the screen, or taken off it. */
export function PinIcon({ off = false }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5.5 2h5M6.3 2v4.2L4 9h8L9.7 6.2V2M8 9v5" />
      {off && <path d="m2.5 13.5 11-11" />}
    </svg>
  )
}
