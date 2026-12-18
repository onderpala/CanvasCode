import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { useStoreApi, ViewportPortal } from '@xyflow/react'
import { type FolderRegion } from './folders'
import { hueColor, regionAlpha, zoomFade } from './folderColors'
import { useApp } from '../store'

/** Pointer travel, in screen px, before a press on a folder name counts as a drag. */
const DRAG_THRESHOLD = 4
/** Folder names are re-laid out only after this much zoom, then once at rest. */
const LABEL_STEP = 1.12
const LABEL_SETTLE_MS = 100
/** Narrower than this on screen, a folder's name is unreadable and is left out. */
const MIN_LABEL_WIDTH = 48

interface FolderRegionsProps {
  regions: FolderRegion[]
  /** Outlines are drawn elsewhere (GPU canvas); only names are needed here. */
  labelsOnly: boolean
  onFocus: (region: FolderRegion) => void
  onMove: (fileIds: string[], dx: number, dy: number) => void
}

/**
 * Nested folder areas behind the file windows.
 *
 * Lives inside React Flow's transformed viewport, so panning costs nothing
 * here. Zoom updates one CSS variable, which keeps folder names at a steady
 * on-screen size until they run out of header to fill. That re-lays out every
 * name, so it happens in steps rather than on each zoom frame.
 */
export const FolderRegions = memo(function FolderRegions({
  regions,
  labelsOnly,
  onFocus,
  onMove,
}: FolderRegionsProps) {
  const storeApi = useStoreApi()
  const zoomRef = useRef(0)
  const [labelZoom, setLabelZoom] = useState(1)
  const layerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let settle: number | undefined
    const apply = () => {
      window.clearTimeout(settle)
      const zoom = storeApi.getState().transform[2]
      if (zoom === zoomRef.current || !layerRef.current) return
      zoomRef.current = zoom
      layerRef.current.style.setProperty('--inv-zoom', String(1 / zoom))
      setLabelZoom(zoom)
    }
    setLabelZoom(storeApi.getState().transform[2])
    apply()
    const unsubscribe = storeApi.subscribe((s, prev) => {
      const zoom = s.transform[2]
      if (zoom === prev.transform[2]) return
      const ratio = zoom / zoomRef.current
      if (ratio > LABEL_STEP || ratio < 1 / LABEL_STEP) {
        apply()
      } else {
        window.clearTimeout(settle)
        settle = window.setTimeout(apply, LABEL_SETTLE_MS)
      }
    })
    return () => {
      window.clearTimeout(settle)
      unsubscribe()
    }
  }, [storeApi])

  const look = useApp((s) => s.preferences)
  const alpha = regionAlpha(look)
  const fade = zoomFade(labelZoom, look)
  const shown = labelsOnly
    ? regions.filter((r) => r.width * labelZoom >= MIN_LABEL_WIDTH)
    : regions

  return (
    <ViewportPortal>
      <div
        className="folder-regions"
        style={{ '--region-fill': `${alpha.fill * fade.fill * 100}%`, '--region-border': `${alpha.border * fade.border * 100}%` } as CSSProperties}
        ref={(el) => {
          layerRef.current = el
          if (el) {
            zoomRef.current = storeApi.getState().transform[2]
            el.style.setProperty('--inv-zoom', String(1 / zoomRef.current))
          }
        }}
      >
        {shown.map((region) => (
          <Region key={region.path} region={region} hue={hueColor(region.hue, look)} onFocus={onFocus} onMove={onMove} />
        ))}
      </div>
    </ViewportPortal>
  )
})

function Region({
  region,
  hue,
  onFocus,
  onMove,
}: {
  region: FolderRegion
  hue: string | null
  onFocus: FolderRegionsProps['onFocus']
  onMove: FolderRegionsProps['onMove']
}) {
  const storeApi = useStoreApi()
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  // A drag ends in a click event too; this tells the two apart while leaving
  // keyboard activation (Enter / Space) working through the same handler.
  const suppressClick = useRef(false)

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    suppressClick.current = false
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
  }

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    const zoom = storeApi.getState().transform[2]
    drag.current = { x: e.clientX, y: e.clientY, moved: true }
    suppressClick.current = true
    onMove(region.fileIds, dx / zoom, dy / zoom)
  }

  const endDrag = () => {
    drag.current = null
  }

  const count = region.fileIds.length
  return (
    <div
      className="folder-region"
      data-root={region.hue === null || undefined}
      data-folder={region.path}
      style={
        {
          transform: `translate(${region.x}px, ${region.y}px)`,
          width: region.width,
          height: region.height,
          '--hue': hue ?? undefined,
          '--folder-header': `${region.header}px`,
        } as CSSProperties
      }
    >
      <button
        type="button"
        className="folder-region__label nopan nodrag"
        title={`${region.path}\nClick to zoom to this folder, drag to move it`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={() => {
          if (suppressClick.current) suppressClick.current = false
          else onFocus(region)
        }}
      >
        <span className="folder-region__name">{region.label}</span>
        <span className="folder-region__count">
          {count} {count === 1 ? 'file' : 'files'}
        </span>
      </button>
    </div>
  )
}
