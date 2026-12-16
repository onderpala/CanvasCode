import { memo, useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { useStoreApi, ViewportPortal } from '@xyflow/react'
import { canvasPanels, updatePanel } from '../panels/panels'
import { nodeHeight, nodeWidth, useBoard } from './board'
import { FAR_ZOOM, farTarget, type FarTarget } from './farTarget'
import type { FolderRegion } from './folders'

const DRAG_THRESHOLD = 4
/** The name goes to the other side of the pointer this close to the edge. */
const LABEL_ROOM = 260

interface FarGrabProps {
  regions: FolderRegion[]
  onMove: (fileIds: string[], dx: number, dy: number) => void
  onSelect: (id: string, add: boolean) => void
  /** Go there: a click on a folder or panel, a double click on a card. */
  onOpen: (target: FarTarget) => void
}

/**
 * Help with taking hold of things when zoomed far out. What is nearest to the
 * pointer is outlined and named, and a small pad that follows the pointer
 * takes the press, so it does not have to hit a card of a few pixels.
 */
export const FarGrab = memo(function FarGrab({ regions, onMove, onSelect, onOpen }: FarGrabProps) {
  const storeApi = useStoreApi()
  const padRef = useRef<HTMLDivElement | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean; target: FarTarget } | null>(null)
  const [state, setState] = useState<{ target: FarTarget; zoom: number; flip: boolean } | null>(null)
  const regionsRef = useRef(regions)
  regionsRef.current = regions

  const look = useCallback(() => {
    const { transform: [tx, ty, zoom], domNode } = storeApi.getState()
    const at = pointer.current
    if (!at || zoom >= FAR_ZOOM || !domNode) {
      setState(null)
      return
    }
    const box = domNode.getBoundingClientRect()
    const x = (at.x - box.x - tx) / zoom
    const y = (at.y - box.y - ty) / zoom
    padRef.current?.classList.add('nopan')
    if (padRef.current) padRef.current.style.transform = padTransform(x, y, zoom)
    const held = drag.current?.target
    const cards = useBoard.getState().nodes.map((n) => ({
      id: n.id, name: n.data.name, folder: n.data.folder, selected: !!n.selected,
      rect: { ...n.position, width: nodeWidth(n), height: nodeHeight(n) },
    }))
    const target = held
      ? { ...held, rect: rectOf(held, cards, regionsRef.current) ?? held.rect }
      : farTarget(x, y, zoom, cards, regionsRef.current, canvasPanels())
    const flip = at.x > box.right - LABEL_ROOM
    setState((now) =>
      !target ? null
      : now && same(now.target, target) && now.zoom === zoom && now.flip === flip ? now
      : { target, zoom, flip },
    )
  }, [storeApi])

  useEffect(() => {
    const { domNode } = storeApi.getState()
    if (!domNode) return
    let raf = 0
    let space = false
    const soon = () => {
      raf ||= requestAnimationFrame(() => {
        raf = 0
        look()
      })
    }
    const onMove = (e: globalThis.PointerEvent) => {
      // While the canvas is being dragged, or with Shift for drawing a selection, stay out of the way.
      const free = e.pointerType !== 'touch' && (drag.current || (e.buttons === 0 && !e.shiftKey && !space))
      pointer.current = free ? { x: e.clientX, y: e.clientY } : null
      if (storeApi.getState().transform[2] < FAR_ZOOM) soon()
    }
    const onLeave = () => {
      if (drag.current) return
      pointer.current = null
      soon()
    }
    // Space and drag moves the canvas.
    const onKey = (e: globalThis.KeyboardEvent) => {
      space = e.code === 'Space' && e.type === 'keydown'
      if (space && !drag.current) onLeave()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    domNode.addEventListener('pointermove', onMove)
    domNode.addEventListener('pointerleave', onLeave)
    // The pad covers the resize corners, so they are not shown either.
    const mark = (zoom: number) => domNode.classList.toggle('is-far', zoom < FAR_ZOOM)
    mark(storeApi.getState().transform[2])
    const unsubscribe = storeApi.subscribe((s, prev) => {
      if (s.transform[2] < FAR_ZOOM !== prev.transform[2] < FAR_ZOOM) mark(s.transform[2])
      if (s.transform !== prev.transform && pointer.current) soon()
    })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      domNode.removeEventListener('pointermove', onMove)
      domNode.removeEventListener('pointerleave', onLeave)
      unsubscribe()
    }
  }, [storeApi, look])

  // The outline follows what is being moved, and goes when it is hidden.
  useEffect(() => useBoard.subscribe((s, prev) => {
    if (s.nodes !== prev.nodes && pointer.current) look()
  }), [look])

  if (!state) return null
  const { target, zoom, flip } = state

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      // The middle button moves the canvas: let the press through.
      e.currentTarget.classList.remove('nopan')
      pointer.current = null
      return
    }
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, moved: false, target }
  }
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    drag.current = { ...d, x: e.clientX, y: e.clientY, moved: true }
    if (d.target.kind === 'panel') {
      const panel = canvasPanels().find((p) => p.id === d.target.id)
      if (panel) updatePanel(panel.id, { rect: { ...panel.rect, x: panel.rect.x + dx / zoom, y: panel.rect.y + dy / zoom } })
      return
    }
    const selected = useBoard.getState().nodes.filter((n) => n.selected).map((n) => n.id)
    const together = d.target.kind === 'card' && selected.includes(d.target.id)
    if (d.target.kind === 'card' && !together) onSelect(d.target.id, false)
    onMove(together ? selected : d.target.fileIds, dx / zoom, dy / zoom)
  }
  const onPointerUp = (e: PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || d.moved) return
    if (d.target.kind === 'card') onSelect(d.target.id, e.ctrlKey || e.metaKey)
    else onOpen(d.target)
  }

  const { rect } = target
  const at = padPosition(pointer.current, storeApi.getState())
  return (
    <ViewportPortal>
      <div
        className="far-outline"
        style={{ transform: `translate(${rect.x}px, ${rect.y}px) scale(${1 / zoom})`, width: rect.width * zoom, height: rect.height * zoom }}
      />
      <div
        ref={padRef}
        className="far-pad nopan nodrag"
        data-kind={target.kind}
        data-id={target.id}
        style={{ transform: at && padTransform(at.x, at.y, zoom) }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => target.kind === 'card' && onOpen(target)}
      >
        <span className={`far-pad__label${flip ? ' is-flipped' : ''}`}>
          {target.label}
          {target.kind === 'folder' && <small>{target.fileIds.length} {target.fileIds.length === 1 ? 'file' : 'files'}</small>}
        </span>
      </div>
    </ViewportPortal>
  )
})

const padTransform = (x: number, y: number, zoom: number) => `translate(${x}px, ${y}px) scale(${1 / zoom})`

function padPosition(
  at: { x: number; y: number } | null,
  { transform: [tx, ty, zoom], domNode }: { transform: [number, number, number]; domNode: HTMLDivElement | null },
) {
  if (!at || !domNode) return undefined
  const box = domNode.getBoundingClientRect()
  return { x: (at.x - box.x - tx) / zoom, y: (at.y - box.y - ty) / zoom }
}

const same = (a: FarTarget, b: FarTarget) =>
  a.kind === b.kind && a.id === b.id && a.fileIds.length === b.fileIds.length &&
  a.rect.x === b.rect.x && a.rect.y === b.rect.y && a.rect.width === b.rect.width && a.rect.height === b.rect.height

function rectOf(target: FarTarget, cards: { id: string; rect: FarTarget['rect'] }[], regions: FolderRegion[]) {
  if (target.kind === 'card') return cards.find((c) => c.id === target.id)?.rect
  if (target.kind === 'folder') return regions.find((r) => r.path === target.id)
  return canvasPanels().find((p) => p.id === target.id)?.rect
}
