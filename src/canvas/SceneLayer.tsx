import { useEffect, useRef } from 'react'
import { useStoreApi } from '@xyflow/react'
import { onModelChange, peekModel } from './models'
import { paintCard } from './colorize'
import { languageColor } from './languages'
import { scheduleCanvasWork, type WorkHandle } from './workQueue'
import { gridStep } from './GridBackground'
import { type FolderRegion } from './folders'
import { hueColor, regionAlpha, zoomFade } from './folderColors'
import {
  CARD_TEX_H,
  CARD_TEX_W,
  LARGE_LAYERS,
  SceneRenderer,
  type Rgb,
  type SceneCard,
  type SceneColors,
} from './sceneRenderer'
import { nodeHeight, nodeWidth, useBoard } from './board'
import { NEUTRAL_ACCENT, type FileNodeData, type FileNodeType } from './FileNode'
import { useChanges } from '../changes/changes'
import { changedHunks, highlightsOn } from '../changes/highlights'
import { useClaude } from '../claude/session'
import { selectFontPx, useApp } from '../store'

interface SceneLayerProps {
  regions: FolderRegion[]
}

interface CardSlot {
  small: number
  /** Borrowed while the card is near enough to read, one per tile, else none. */
  large: number[]
  /** Position in the scene currently on the GPU. */
  index: number
  data: FileNodeData
  smallReady: boolean
  largeReady: boolean
  /** The bitmap is missing or out of date. */
  stale: boolean
}

/** Cards narrower than this on screen are served by the small texture. */
const LARGE_MIN_ZOOM = 0.2
/** How often the set of nearby cards is re-evaluated while the view moves. */
const LARGE_UPDATE_MS = 60
const EDIT_REPAINT_MS = 120

/** A card this much larger than a layer still gets one; past it, more. */
const TILE_SLACK = 1.2
const MOST_TILES = 24

/** How many large layers a card needs for text as sharp as that of an ordinary one. */
function tilesOf({ width, height }: FileNodeData): { columns: number; rows: number; count: number } {
  const columns = Math.min(4, Math.max(1, Math.ceil(width / (CARD_TEX_W * TILE_SLACK))))
  const rows = Math.min(Math.floor(MOST_TILES / columns), Math.max(1, Math.ceil(height / (CARD_TEX_H * TILE_SLACK))))
  return { columns, rows, count: columns * rows }
}

const parsed = new Map<string, Rgb>()

function hexToRgb(hex: string): Rgb {
  let rgb = parsed.get(hex)
  if (!rgb) {
    const n = parseInt(hex.slice(1), 16)
    rgb = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
    parsed.set(hex, rgb)
  }
  return rgb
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
    changed: get('--accent-2'),
    editing: get('--good'),
  }
}

/**
 * Feeds the WebGL scene from the board store, outside React.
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
    const freeSmall: number[] = []
    const freeLarge = Array.from({ length: LARGE_LAYERS }, (_, i) => i)
    let largeTimer: number | undefined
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

    const dropLarge = (slot: CardSlot) => {
      freeLarge.push(...slot.large)
      slot.large = []
      slot.largeReady = false
    }

    const syncSlots = (nodes: FileNodeType[]) => {
      const present = new Set(nodes.map((n) => n.id))
      for (const [id, slot] of slots) {
        if (present.has(id)) continue
        if (slot.small >= 0) freeSmall.push(slot.small)
        dropLarge(slot)
        slots.delete(id)
      }
      if (renderer!.ensureCards(nodes.length)) {
        for (const slot of slots.values()) {
          slot.smallReady = false
          slot.stale = true
        }
      }
      let next = slots.size + freeSmall.length
      for (const { id, data } of nodes) {
        const slot = slots.get(id)
        if (!slot) {
          const small = freeSmall.pop() ?? (next < renderer!.maxCards ? next++ : -1)
          slots.set(id, {
            small, large: [], index: -1, data, smallReady: false, largeReady: false, stale: true,
          })
        } else if (slot.data !== data) {
          // A different file in a reused id must not show the old file's text.
          if (slot.data.path !== data.path) slot.smallReady = slot.largeReady = false
          // Resized: it needs another number of layers.
          if (slot.large.length > 0 && slot.large.length !== tilesOf(data).count) dropLarge(slot)
          slot.data = data
          slot.stale = true
        }
      }
    }

    /** Distance from the middle of the view, in screen px; null when out of view. */
    const distanceInView = (node: FileNodeType): number | null => {
      const [tx, ty, zoom] = storeApi.getState().transform
      const x = (node.position.x + nodeWidth(node) / 2) * zoom + tx - size.width / 2
      const y = (node.position.y + nodeHeight(node) / 2) * zoom + ty - size.height / 2
      const reachX = size.width * 0.7 + (nodeWidth(node) * zoom) / 2
      const reachY = size.height * 0.7 + (nodeHeight(node) * zoom) / 2
      return Math.abs(x) > reachX || Math.abs(y) > reachY ? null : Math.hypot(x, y)
    }

    /** Hand the large layers to the cards nearest the middle of the view. */
    const assignLarge = () => {
      largeTimer = undefined
      if (disposed || !renderer) return
      if (storeApi.getState().transform[2] >= LARGE_MIN_ZOOM) {
        let left = LARGE_LAYERS
        const wanted = useBoard
          .getState()
          .nodes.flatMap((node) => {
            const distance = distanceInView(node)
            const slot = slots.get(node.id)
            return distance !== null && slot && slot.small >= 0 ? [{ slot, distance, count: tilesOf(slot.data).count }] : []
          })
          .sort((a, b) => a.distance - b.distance)
          .filter(({ count }) => (left -= count) >= 0)
        const keep = new Set(wanted.map((w) => w.slot))
        const spare = [...slots.values()].filter((slot) => slot.large.length > 0 && !keep.has(slot))
        for (const { slot, count } of wanted) {
          if (slot.large.length > 0) continue
          while (freeLarge.length < count && spare.length > 0) {
            const victim = spare.pop()!
            const single = victim.large.length === 1
            dropLarge(victim)
            if (!single) invalidateScene()
            else if (victim.index >= 0) renderer.setCardLayers(victim.index, victim.smallReady ? victim.small : -1, -1)
          }
          if (freeLarge.length < count) break
          slot.large = freeLarge.splice(-count)
          slot.stale = true
        }
      }
      schedulePaint()
    }

    const scheduleLarge = () => {
      largeTimer ??= window.setTimeout(assignLarge, LARGE_UPDATE_MS)
    }

    /** Paint one stale card per idle slice, the ones nearest the view first. */
    const schedulePaint = () => {
      if (work || painting || disposed) return
      work = scheduleCanvasWork(() => {
        work = null
        const id = nextStale()
        if (id) void paint(id)
      })
    }

    const nextStale = (): string | null => {
      const [tx, ty, zoom] = storeApi.getState().transform
      let best: string | null = null
      let bestDistance = Infinity
      for (const node of useBoard.getState().nodes) {
        const slot = slots.get(node.id)
        if (!slot?.stale || slot.small < 0) continue
        const distance = Math.hypot(
          node.position.x * zoom + tx - size.width / 2,
          node.position.y * zoom + ty - size.height / 2,
        )
        if (distance < bestDistance) {
          best = node.id
          bestDistance = distance
        }
      }
      return best
    }

    const paint = async (id: string) => {
      const slot = slots.get(id)
      if (!slot) return
      painting = true
      slot.stale = false
      const { data } = slot
      const target = renderer
      // Not more pixels than there are layers to put them in.
      const tiles = slot.large.length > 1 ? tilesOf(data) : { columns: 1, rows: 1, count: 1 }
      const { large } = slot
      const app = useApp.getState()
      try {
        const source = peekModel(data.path)?.getValue() ?? data.content
        const bitmap = await paintCard({
          name: data.path in app.unsaved ? `● ${data.name}` : data.name,
          source,
          language: data.language,
          width: data.width,
          height: data.height,
          fontPx: selectFontPx(data.path)(app),
          light: app.theme === 'light',
          metrics: !!app.plugins['line-metrics'],
          hunks: changedHunks(data.path, source),
          texWidth: CARD_TEX_W * tiles.columns,
          texHeight: CARD_TEX_H * tiles.rows,
        })
        // The board, theme or GL context may have moved on while tokenizing.
        const current = !disposed && target && target === renderer && slots.get(id) === slot && slot.large === large
        if (current && slot.data === data && useApp.getState().theme === app.theme) {
          slot.smallReady = true
          slot.largeReady = large.length > 0
          if (large.length > 1) {
            target.uploadTiles(slot.small, large, tiles.columns, bitmap)
            invalidateScene()
          } else {
            target.uploadCard(slot.small, large[0] ?? -1, bitmap)
            if (slot.index >= 0) target.setCardLayers(slot.index, slot.small, large[0] ?? -1)
            invalidate()
          }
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

    const repaintFiles = (wanted: (path: string) => boolean) => {
      for (const slot of slots.values()) if (wanted(slot.data.path)) slot.stale = true
      schedulePaint()
    }

    const buildScene = (nodes: FileNodeType[]) => {
      const accents = !!useApp.getState().plugins['language-accents']
      const byPath = highlightsOn() ? useChanges.getState().byPath : {}
      const { editing } = useClaude.getState()
      // Selected cards are drawn last, so they end up on top.
      const ordered = [...nodes.filter((n) => !n.selected), ...nodes.filter((n) => n.selected)]
      let index = 0
      const cards: SceneCard[] = ordered.map((node) => {
        const slot = slots.get(node.id)!
        const tiled = slot.largeReady && slot.large.length > 1
        slot.index = index
        index += 1 + (tiled ? slot.large.length : 0)
        return {
          x: node.position.x,
          y: node.position.y,
          width: nodeWidth(node),
          height: nodeHeight(node),
          accent: hexToRgb(accents ? languageColor(node.data.language) : NEUTRAL_ACCENT),
          mark: editing.includes(node.data.path) ? 'editing' : node.data.path in byPath ? 'changed' : 'none',
          small: slot.smallReady && !tiled ? slot.small : -1,
          large: slot.largeReady && !tiled ? (slot.large[0] ?? -1) : -1,
          tiles: tiled ? { ...tilesOf(slot.data), layers: slot.large } : undefined,
        }
      })
      const look = useApp.getState().preferences
      const alpha = regionAlpha(look)
      renderer!.setScene(
        regionsRef.current.map((r) => ({
          ...r,
          color: hueColor(r.hue, look) ? hexToRgb(hueColor(r.hue, look)!) : colors.border,
          fill: r.hue === null ? 0.22 : alpha.fill,
          border: r.hue === null ? 1 : alpha.border,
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
        const { nodes } = useBoard.getState()
        syncSlots(nodes)
        buildScene(nodes)
        scheduleLarge()
      }
      const grid = useApp.getState().plugins['grid-background']
      renderer.draw(transform, size.width, size.height, grid ? gridStep(transform[2]) : 0, colors, zoomFade(transform[2], useApp.getState().preferences))
    }

    const start = () => {
      renderer = SceneRenderer.create(canvas)
      useApp.getState().setGpuReady(!!renderer)
      slots.clear()
      freeSmall.length = 0
      freeLarge.splice(0, Infinity, ...Array.from({ length: LARGE_LAYERS }, (_, i) => i))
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
      if (s.transform === prev.transform) return
      invalidate()
      scheduleLarge()
    })
    const unsubBoard = useBoard.subscribe((s, prev) => {
      if (s.nodes !== prev.nodes) invalidateScene()
    })
    const unsubChanges = useChanges.subscribe((s, prev) => {
      repaintFiles((path) => s.byPath[path] !== prev.byPath[path])
      invalidateScene()
    })
    const unsubClaude = useClaude.subscribe((s, prev) => {
      if (s.editing !== prev.editing) invalidateScene()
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
        const changed = (id: string) => s.plugins[id] !== prev.plugins[id]
        if (changed('line-metrics') || changed('change-highlights')) repaintAll()
        invalidateScene()
      }
      if (s.preferences !== prev.preferences) invalidateScene()
      if (s.fontSize !== prev.fontSize || s.fontSizes !== prev.fontSizes) {
        repaintFiles((path) => selectFontPx(path)(s) !== selectFontPx(path)(prev))
      }
      if (s.unsaved !== prev.unsaved) {
        repaintFiles((path) => path in s.unsaved !== path in prev.unsaved)
      }
    })
    // Typing in a live editor: refresh every card showing that file.
    const unsubModels = onModelChange((path) => {
      window.clearTimeout(editTimers.get(path))
      editTimers.set(
        path,
        window.setTimeout(() => {
          editTimers.delete(path)
          repaintFiles((candidate) => candidate === path)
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
      window.clearTimeout(largeTimer)
      unsubFlow()
      unsubBoard()
      unsubApp()
      unsubChanges()
      unsubClaude()
      unsubModels()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', start)
      renderer?.dispose()
      useApp.getState().setGpuReady(false)
    }
  }, [storeApi])

  return <canvas ref={canvasRef} className="scene-layer" aria-hidden="true" />
}
