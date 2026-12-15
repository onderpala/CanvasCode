import { useEffect, useRef } from 'react'
import { useStoreApi } from '@xyflow/react'

const GRID = 24
/** Closest two dots may get, in screen px. */
const MIN_SPACING = 14

/** Dot spacing in screen px; skips dots as they crowd, or they merge into a solid fill. */
export function gridStep(zoom: number): number {
  let size = GRID * zoom
  while (size < MIN_SPACING) size *= 2
  return size
}

/**
 * CSS dotted grid driven directly from the React Flow store.
 *
 * Replaces the built-in SVG <Background>, which re-rendered React and mutated
 * pattern `x`/`y` on every pan frame. Here a single subscription writes two
 * style properties per frame — no React render, no SVG layout.
 */
export function GridBackground() {
  const ref = useRef<HTMLDivElement | null>(null)
  const storeApi = useStoreApi()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    const update = () => {
      raf = 0
      const [tx, ty, zoom] = storeApi.getState().transform
      const size = gridStep(zoom)
      el.style.backgroundSize = `${size}px ${size}px`
      el.style.backgroundPosition = `${tx}px ${ty}px`
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    const unsub = storeApi.subscribe((s, prev) => {
      if (s.transform !== prev.transform) schedule()
    })
    update()
    return () => {
      unsub()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [storeApi])

  return <div ref={ref} className="grid-background" aria-hidden="true" />
}
