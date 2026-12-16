import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

const STEP = 24

interface SideDockProps {
  side: 'left' | 'right'
  label: string
  width: number
  min: number
  /** Where a double click on the edge goes back to. */
  initial: number
  onWidth: (width: number) => void
  children: ReactNode
}

/** No side panel takes more than this part of the window. */
export const MAX_SIDE = 0.4

/** A panel along a side of the window, with an edge to drag. */
export function SideDock({ side, label, width, min, initial, onWidth, children }: SideDockProps) {
  const start = useRef<{ x: number; width: number } | null>(null)
  const towardsCentre = side === 'left' ? 1 : -1
  const set = (next: number) => onWidth(Math.round(Math.max(min, Math.min(next, window.innerWidth * MAX_SIDE))))
  const end = () => {
    start.current = null
  }

  return (
    <div className={`side-dock is-${side}`} style={{ width: sideWidth(width) }}>
      {children}
      <div
        className="side-dock__edge"
        role="separator"
        aria-orientation="vertical"
        aria-label={`Width of ${label}`}
        aria-valuenow={width}
        tabIndex={0}
        title="Drag to resize, double-click to reset"
        onPointerDown={(e: PointerEvent<HTMLElement>) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          start.current = { x: e.clientX, width: e.currentTarget.parentElement!.offsetWidth }
        }}
        onPointerMove={(e) => {
          const from = start.current
          if (from) set(from.width + (e.clientX - from.x) * towardsCentre)
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => set(initial)}
        onKeyDown={(e: KeyboardEvent) => {
          const direction = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
          if (!direction) return
          e.preventDefault()
          set(width + direction * towardsCentre * STEP)
        }}
      />
    </div>
  )
}

export const sideWidth = (width: number) => `min(${width}px, ${MAX_SIDE * 100}vw)`
