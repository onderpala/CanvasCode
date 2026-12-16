import { useEffect, useRef } from 'react'
import { useReactFlow, useStoreApi } from '@xyflow/react'
import { useApp } from '../store'
import { nodeHeight, nodeWidth, useBoard } from './board'
import { centreOn, useCovered } from './view'
import { languageColor } from './languages'
import { canvasPanels, usePanels } from '../panels/panels'

const W = 200
const H = 132
const PAD = 10
const WORLD_PAD = 60

interface ViewMapping {
  ox: number
  oy: number
  scale: number
  offX: number
  offY: number
}

/**
 * Lightweight bitmap minimap.
 *
 * React Flow's built-in MiniMap is SVG + React state: every pan frame it
 * re-renders 40+ node rects and mutates viewBox / mask `d`, which showed up as
 * ~1 layout per pointermove. This canvas version subscribes to the store
 * outside React and repaints directly (one 2D draw, no layout, no commit).
 */
export function MiniMapCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const mappingRef = useRef<ViewMapping | null>(null)
  const storeApi = useStoreApi()
  const rf = useReactFlow()

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    // The tiles only change with the board; panning just moves the view outline.
    const tiles = document.createElement('canvas')
    tiles.width = W
    tiles.height = H
    const tileCtx = tiles.getContext('2d')!
    let tilesDirty = true

    const drawTiles = () => {
      const ctx = tileCtx
      const { nodes } = useBoard.getState()
      const panels = canvasPanels()
      ctx.clearRect(0, 0, W, H)
      if (nodes.length === 0) {
        mappingRef.current = null
        return
      }

      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const n of nodes) {
        const w = nodeWidth(n)
        const h = nodeHeight(n)
        minX = Math.min(minX, n.position.x)
        minY = Math.min(minY, n.position.y)
        maxX = Math.max(maxX, n.position.x + w)
        maxY = Math.max(maxY, n.position.y + h)
      }

      for (const { rect } of panels) {
        minX = Math.min(minX, rect.x)
        minY = Math.min(minY, rect.y)
        maxX = Math.max(maxX, rect.x + rect.width)
        maxY = Math.max(maxY, rect.y + rect.height)
      }

      const ox = minX - WORLD_PAD
      const oy = minY - WORLD_PAD
      const worldW = Math.max(1, maxX - minX + WORLD_PAD * 2)
      const worldH = Math.max(1, maxY - minY + WORLD_PAD * 2)
      const scale = Math.min((W - PAD * 2) / worldW, (H - PAD * 2) / worldH)
      const offX = (W - worldW * scale) / 2
      const offY = (H - worldH * scale) / 2
      mappingRef.current = { ox, oy, scale, offX, offY }
      const toX = (x: number) => offX + (x - ox) * scale
      const toY = (y: number) => offY + (y - oy) * scale

      const app = useApp.getState()
      const light = app.theme === 'light'
      const accentsOn = !!app.plugins['language-accents']

      ctx.fillStyle = light ? '#f8f4ea' : '#111824'
      ctx.fillRect(0, 0, W, H)

      ctx.globalAlpha = 0.55
      for (const n of nodes) {
        const w = nodeWidth(n)
        const h = nodeHeight(n)
        const { language } = n.data
        ctx.fillStyle = accentsOn ? languageColor(language) : light ? '#c8bfab' : '#2a3242'
        ctx.fillRect(
          toX(n.position.x),
          toY(n.position.y),
          Math.max(1.5, w * scale),
          Math.max(1.5, h * scale),
        )
      }
      ctx.globalAlpha = 0.8
      for (const { rect, accent } of panels) {
        ctx.fillStyle = accent
        ctx.fillRect(toX(rect.x), toY(rect.y), Math.max(2, rect.width * scale), Math.max(2, rect.height * scale))
      }
      ctx.globalAlpha = 1
    }

    const draw = () => {
      raf = 0
      if (tilesDirty) {
        tilesDirty = false
        drawTiles()
      }
      const mapping = mappingRef.current
      ctx.clearRect(0, 0, W, H)
      if (!mapping) return
      const { ox, oy, scale, offX, offY } = mapping
      const toX = (x: number) => offX + (x - ox) * scale
      const toY = (y: number) => offY + (y - oy) * scale
      const light = useApp.getState().theme === 'light'
      const s = storeApi.getState()
      ctx.drawImage(tiles, 0, 0)
      const [tx, ty, zoom] = s.transform
      const { left, right } = useCovered.getState()
      const viewX = toX((left - tx) / zoom)
      const viewY = toY(-ty / zoom)
      const viewW = ((s.width - left - right) / zoom) * scale
      const viewH = (s.height / zoom) * scale
      ctx.strokeStyle = light ? '#2f5bd1' : '#6b9bff'
      ctx.lineWidth = 1.25
      ctx.strokeRect(viewX + 0.5, viewY + 0.5, viewW, viewH)
    }

    const scheduleDraw = () => {
      if (!raf) raf = requestAnimationFrame(draw)
    }
    const unsubFlow = storeApi.subscribe((s, prev) => {
      if (
        s.transform !== prev.transform ||
        s.width !== prev.width ||
        s.height !== prev.height
      ) {
        scheduleDraw()
      }
    })
    const redrawTiles = () => {
      tilesDirty = true
      scheduleDraw()
    }
    const unsubBoard = useBoard.subscribe((s, prev) => {
      if (s.nodes !== prev.nodes) redrawTiles()
    })
    const unsubApp = useApp.subscribe((s, prev) => {
      if (
        s.plugins['language-accents'] !== prev.plugins['language-accents'] ||
        s.theme !== prev.theme
      ) {
        redrawTiles()
      }
    })
    const unsubPanels = usePanels.subscribe((s, prev) => {
      if (s.panels !== prev.panels) redrawTiles()
    })
    const unsubCovered = useCovered.subscribe(scheduleDraw)
    scheduleDraw()
    return () => {
      unsubCovered()
      unsubPanels()
      unsubFlow()
      unsubBoard()
      unsubApp()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [storeApi])

  const panTo = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    const mapping = mappingRef.current
    if (!canvas || !mapping) return
    const rect = canvas.getBoundingClientRect()
    const px = clientX - rect.left
    const py = clientY - rect.top
    const worldX = mapping.ox + (px - mapping.offX) / mapping.scale
    const worldY = mapping.oy + (py - mapping.offY) / mapping.scale
    const zoom = storeApi.getState().transform[2]
    centreOn(rf, worldX, worldY, zoom, 120)
  }

  return (
    <div className="canvas-minimap" title="Minimap — click or drag to pan">
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          panTo(e.clientX, e.clientY)
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) panTo(e.clientX, e.clientY)
        }}
      />
    </div>
  )
}
