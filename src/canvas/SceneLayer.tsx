import { useEffect, useRef } from 'react'
import { useStoreApi } from '@xyflow/react'
import { onModelChange, peekModel } from './models'
import { paintCard } from './colorize'
import { languageColor } from './languages'
import { scheduleCanvasWork, type WorkHandle } from './workQueue'
import { gridStep } from './GridBackground'
import { FOLDER_HUES, type FolderRegion } from './folders'
import {
  CARD_TEX_H,
  CARD_TEX_W,
  SceneRenderer,
  type Rgb,
  type SceneCard,
  type SceneColors,
} from './sceneRenderer'
import { NEUTRAL_ACCENT, type FileNodeData } from './FileNode'
import { useApp } from '../store'

interface SceneLayerProps {
  regions: FolderRegion[]
}

interface CardSlot {
  layer: number
  /** What the uploaded (or in-progress) bitmap was made from. */
  data: FileNodeData | null
  painted: boolean
  stale: boolean
}

const EDIT_REPAINT_MS = 120

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function readColors(): SceneColors {
  const css = getComputedStyle(document.documentElement)
  const get = (name: string) => hexToRgb(css.getPropertyValue(name).trim())
  return {
    bg: get('--bg'),
    surface: get('--surface'),
    header: get('--surface-raised'),
    border: get('--border'),
    dot: get('--grid-dot'),
  }
}

/**
 * Feeds the WebGL scene from the React Flow store, outside React.
 *
 * File nodes stay in the DOM as invisible hit targets, so dragging, selecting
 * and connecting keep working unchanged; this canvas only supplies the pixels.
 * Live editors are ordinary DOM on top of it.
 */
export function SceneLayer({ regions }: SceneLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const storeApi = useStoreApi()
  const regionsRef = useRef(regions)
  const invalidateRef = useRef<() => void>(() => {})

  useEffect(() => {
    regionsRef.current = regions
    invalidateRef.current()
  }, [regions])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let renderer: SceneRenderer | null = null
    let colors = readColors()
    let sceneDirty = true
    let queued = false
    let disposed = false
    let work: WorkHandle | null = null
    let painting = false
    let size = { width: canvas.clientWidth, height: canvas.clientHeight }
    const slots = new Map<string, CardSlot>()
    const freeLayers: number[] = []
    const editTimers = new Map<string, number>()

    // A microtask, not requestAnimationFrame: React commits the matching DOM
    // transform in a microtask too. Waiting for the next frame would leave the
    // cards one frame behind live editors whenever an animation drives the view.
    const invalidate = () => {
      if (queued || disposed) return
      queued = true
      queueMicrotask(draw)
    }
    const invalidateScene = () => {
      sceneDirty = true
      invalidate()
    }
    invalidateRef.current = invalidateScene

    const syncSlots = () => {
      const { nodeLookup } = storeApi.getState()
      for (const [id, slot] of slots) {
        if (nodeLookup.has(id)) continue
        if (slot.layer >= 0) freeLayers.push(slot.layer)
        slots.delete(id)
      }
      if (renderer!.ensureLayers(Math.min(nodeLookup.size, renderer!.maxLayers))) {
        for (const slot of slots.values()) {
          slot.painted = false
          slot.stale = true
        }
      }
      let next = slots.size + freeLayers.length
      for (const [id, node] of nodeLookup) {
        const data = node.data as FileNodeData
        let slot = slots.get(id)
        if (!slot) {
          const layer = freeLayers.pop() ?? (next < renderer!.maxLayers ? next++ : -1)
          slot = { layer, data: null, painted: false, stale: true }
          slots.set(id, slot)
        }
        if (slot.data !== data) {
          // A different file in a reused id must not show the old file's text.
          if (slot.data && slot.data.content !== data.content) slot.painted = false
          slot.data = data
          slot.stale = true
        }
      }
      schedulePaint()
    }

    /** Paint one stale card per idle slice, the ones on screen first. */
    const schedulePaint = () => {
      if (work || painting || disposed) return
      work = scheduleCanvasWork(() => {
        work = null
        const id = nextStale()
        if (id) void paint(id)
      })
    }

    const nextStale = (): string | null => {
      const { nodeLookup, transform, width, height } = storeApi.getState()
      const [tx, ty, zoom] = transform
      let best: string | null = null
      let bestDistance = Infinity
      for (const [id, slot] of slots) {
        if (!slot.stale || slot.layer < 0) continue
        const node = nodeLookup.get(id)
        if (!node) continue
        const distance = Math.hypot(
          node.position.x * zoom + tx - width / 2,
          node.position.y * zoom + ty - height / 2,
        )
        if (distance < bestDistance) {
          best = id
          bestDistance = distance
        }
      }
      return best
    }

    const paint = async (id: string) => {
      const slot = slots.get(id)
      if (!slot?.data) return
      painting = true
      slot.stale = false
      const { data, layer } = slot
      const target = renderer
      const app = useApp.getState()
      try {
        const source = peekModel(data.path)?.getValue() ?? data.content
        const bitmap = await paintCard({
          name: data.name,
          source,
          language: data.language,
          width: data.width,
          height: data.height,
          light: app.theme === 'light',
          metrics: !!app.plugins['line-metrics'],
          texWidth: CARD_TEX_W,
          texHeight: CARD_TEX_H,
        })
        // The board, theme or GL context may have moved on while tokenizing.
        const current = !disposed && target === renderer && slots.get(id) === slot
        if (current && slot.data === data && useApp.getState().theme === app.theme) {
          target!.uploadCard(layer, bitmap)
          slot.painted = true
          invalidateScene()
        } else {
          slot.stale = true
        }
      } catch (error) {
        console.error(`Could not draw ${data.path}`, error)
      } finally {
        painting = false
        schedulePaint()
      }
    }

    const repaintAll = () => {
      for (const slot of slots.values()) slot.stale = true
      schedulePaint()
    }

    const buildScene = () => {
      const { nodeLookup } = storeApi.getState()
      const { plugins } = useApp.getState()
      const accents = !!plugins['language-accents']
      const ordered = [...nodeLookup.values()].sort((a, b) => a.internals.z - b.internals.z)
      const cards: SceneCard[] = ordered.map((node) => {
        const data = node.data as FileNodeData
        const slot = slots.get(node.id)
        return {
          x: node.position.x,
          y: node.position.y,
          width: node.width ?? node.measured.width ?? data.width,
          height: node.height ?? node.measured.height ?? data.height,
          accent: hexToRgb(accents ? languageColor(data.language) : NEUTRAL_ACCENT),
          layer: slot?.painted ? slot.layer : -1,
        }
      })
      renderer!.setScene(
        regionsRef.current.map((r) => ({
          ...r,
          color: r.hue === null ? colors.border : hexToRgb(FOLDER_HUES[r.hue % FOLDER_HUES.length]),
          fill: r.hue === null ? 0.22 : 0.08,
          border: r.hue === null ? 1 : 0.42,
        })),
        cards,
      )
    }

    const draw = () => {
      queued = false
      if (disposed || !renderer) return
      const { transform } = storeApi.getState()
      if (sceneDirty) {
        sceneDirty = false
        syncSlots()
        buildScene()
      }
      const grid = useApp.getState().plugins['grid-background']
      renderer.draw(transform, size.width, size.height, grid ? gridStep(transform[2]) : 0, colors)
    }

    const start = () => {
      renderer = SceneRenderer.create(canvas)
      useApp.getState().setGpuReady(!!renderer)
      slots.clear()
      freeLayers.length = 0
      invalidateScene()
    }
    const onLost = (event: Event) => {
      event.preventDefault()
      renderer = null
      useApp.getState().setGpuReady(false)
    }
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', start)

    const unsubFlow = storeApi.subscribe((s, prev) => {
      if (s.nodes !== prev.nodes) invalidateScene()
      else if (s.transform !== prev.transform) invalidate()
    })
    const unsubApp = useApp.subscribe((s, prev) => {
      if (s.theme !== prev.theme) {
        // The attribute carrying the new colours is written by a layout effect.
        requestAnimationFrame(() => {
          colors = readColors()
          repaintAll()
          invalidateScene()
        })
      } else if (s.plugins !== prev.plugins) {
        if (s.plugins['line-metrics'] !== prev.plugins['line-metrics']) repaintAll()
        invalidateScene()
      }
    })
    // Typing in a live editor: refresh every card showing that file.
    const unsubModels = onModelChange((path) => {
      window.clearTimeout(editTimers.get(path))
      editTimers.set(
        path,
        window.setTimeout(() => {
          editTimers.delete(path)
          for (const slot of slots.values()) if (slot.data?.path === path) slot.stale = true
          schedulePaint()
        }, EDIT_REPAINT_MS),
      )
    })
    // Resizing clears the drawing buffer, so repaint before the browser presents.
    const resize = new ResizeObserver(([entry]) => {
      size = entry.contentRect
      invalidate()
    })
    resize.observe(canvas)

    start()
    return () => {
      disposed = true
      invalidateRef.current = () => {}
      work?.cancel()
      for (const timer of editTimers.values()) window.clearTimeout(timer)
      resize.disconnect()
      unsubFlow()
      unsubApp()
      unsubModels()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', start)
      renderer?.dispose()
      useApp.getState().setGpuReady(false)
    }
  }, [storeApi])

  return <canvas ref={canvasRef} className="scene-layer" aria-hidden="true" />
}
