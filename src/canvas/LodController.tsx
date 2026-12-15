import { useEffect, useRef } from 'react'
import { useStore, type ReactFlowState } from '@xyflow/react'
import { useApp, type Tier } from '../store'
import { modelCount } from './models'

const SETTLE_MS = 130
/** Cull margin, as a fraction of viewport size, so panning doesn't pop nodes in late. */
const CULL_MARGIN = 0.35

const selectTransform = (s: ReactFlowState) => s.transform

/**
 * Owns the level-of-detail decision for every node, once per frame.
 *
 * Nodes deliberately do *not* subscribe to zoom themselves — if they did, all
 * of them would re-render on every wheel event. Instead this component watches
 * the transform, writes each node's tier into the app store, and each node
 * selects only its own tier. A node re-renders when it crosses a threshold,
 * not while the viewport is merely moving.
 */
export function LodController() {
  const transform = useStore(selectTransform)
  const nodeLookup = useStore((s: ReactFlowState) => s.nodeLookup)
  // nodeLookup is mutated in place, so its identity never signals moved or
  // replaced nodes; the nodes array does.
  const nodes = useStore((s: ReactFlowState) => s.nodes)
  const width = useStore((s: ReactFlowState) => s.width)
  const height = useStore((s: ReactFlowState) => s.height)
  // Subscribed so toolbar changes re-run tier assignment immediately, instead
  // of waiting for the next pan/zoom to happen to change the transform.
  const liveThreshold = useApp((s) => s.liveThreshold)
  const previewThreshold = useApp((s) => s.previewThreshold)
  const poolMax = useApp((s) => s.poolMax)

  const settleTimer = useRef<number | undefined>(undefined)
  const frame = useRef<number | undefined>(undefined)
  const fpsState = useRef({
    frames: 0,
    last: performance.now(),
    prevFrame: performance.now(),
    deltas: [] as number[],
  })

  // --- Frame counter + frame-time distribution ------------------------------
  useEffect(() => {
    let raf = 0
    const loop = (now: number) => {
      const s = fpsState.current
      const delta = now - s.prevFrame
      s.prevFrame = now
      // Ignore gaps from a hidden tab / window so wake-up spikes don't count.
      if (document.visibilityState === 'visible' && delta > 0 && delta < 250) {
        s.deltas.push(delta)
      }
      s.frames++
      if (now - s.last >= 500) {
        const sorted = [...s.deltas].sort((a, b) => a - b)
        const at = (q: number) =>
          sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0
        useApp.getState().setStats({
          fps: Math.round((s.frames * 1000) / (now - s.last)),
          frameP95: Math.round(at(0.95) * 10) / 10,
          frameMax: Math.round((sorted.length ? sorted[sorted.length - 1] : 0) * 10) / 10,
          slowFrames: s.deltas.filter((d) => d > 25).length,
          domNodes: document.getElementsByTagName('*').length,
        })
        s.frames = 0
        s.last = now
        s.deltas = []
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  // --- Zoom tracking, with a debounced "settled" value ----------------------
  useEffect(() => {
    const zoom = transform[2]
    const state = useApp.getState()
    if (state.zoom !== zoom) {
      state.setZoom(zoom, state.settledZoom)
    }
    // Panning changes the transform but not the zoom: skip the store write and
    // the settle timer entirely so a pan does not re-render stats or reschedule.
    if (state.settledZoom === zoom) {
      window.clearTimeout(settleTimer.current)
      return
    }

    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => {
      // Snap Monaco's font size to the final zoom once the gesture stops.
      // Doing this per-frame would relayout the editor on every wheel tick.
      const s = useApp.getState()
      if (s.settledZoom !== zoom || s.zoom !== zoom) s.setZoom(zoom, zoom)
    }, SETTLE_MS)

    return () => window.clearTimeout(settleTimer.current)
  }, [transform])

  // --- Tier assignment ------------------------------------------------------
  useEffect(() => {
    cancelAnimationFrame(frame.current ?? 0)
    frame.current = requestAnimationFrame(() => {
      const {
        setLod,
        setStats,
        tierById: prevTiers,
        liveIds: prevLive,
        stats: prevStats,
      } = useApp.getState()
      const [tx, ty, zoom] = transform

      const marginX = width * CULL_MARGIN
      const marginY = height * CULL_MARGIN

      const tierById: Record<string, Tier> = {}
      const counts: Record<Tier, number> = { block: 0, preview: 0, live: 0 }
      const candidates: Array<{ id: string; distance: number }> = []

      const centreX = width / 2
      const centreY = height / 2

      for (const [id, node] of nodeLookup) {
        const w = node.measured?.width ?? (node.width as number | undefined) ?? 420
        const h = node.measured?.height ?? (node.height as number | undefined) ?? 300

        // Node rect in screen space.
        const left = node.position.x * zoom + tx
        const top = node.position.y * zoom + ty
        const right = left + w * zoom
        const bottom = top + h * zoom

        const visible =
          right >= -marginX && left <= width + marginX && bottom >= -marginY && top <= height + marginY

        if (!visible || zoom < previewThreshold) {
          tierById[id] = 'block'
          counts.block++
          continue
        }

        if (zoom < liveThreshold) {
          tierById[id] = 'preview'
          counts.preview++
          continue
        }

        const dx = (left + right) / 2 - centreX
        const dy = (top + bottom) / 2 - centreY
        candidates.push({ id, distance: Math.hypot(dx, dy) })
      }

      // Only the nodes nearest the viewport centre get a real editor; the rest
      // fall back to the preview tier. This is the budget that makes the whole
      // thing tractable — live editor count never exceeds the pool.
      candidates.sort((a, b) => a.distance - b.distance)
      const liveIds: string[] = []
      for (let i = 0; i < candidates.length; i++) {
        const { id } = candidates[i]
        if (i < poolMax) {
          tierById[id] = 'live'
          counts.live++
          liveIds.push(id)
        } else {
          tierById[id] = 'preview'
          counts.preview++
        }
      }

      // Panning without crossing a threshold produces the same assignment;
      // skip the store write so subscribers don't churn every frame.
      if (!sameLod(prevTiers, tierById, prevLive, liveIds)) {
        setLod(tierById, liveIds)
      }
      // Only write stats when the tier counts actually changed; editor counts
      // are reported by the pool on acquire/release and FPS/DOM by the 500 ms
      // frame loop. Calling setStats every pan frame re-rendered Stats needlessly.
      const models = modelCount()
      const prevCounts = prevStats.tierCounts
      if (
        prevCounts.live !== counts.live ||
        prevCounts.preview !== counts.preview ||
        prevCounts.block !== counts.block ||
        prevStats.models !== models
      ) {
        setStats({ tierCounts: counts, models })
      }
    })

    return () => cancelAnimationFrame(frame.current ?? 0)
  }, [transform, nodes, nodeLookup, width, height, liveThreshold, previewThreshold, poolMax])

  return null
}

function sameLod(
  prevTiers: Record<string, Tier>,
  nextTiers: Record<string, Tier>,
  prevLive: string[],
  nextLive: string[],
): boolean {
  if (prevLive.length !== nextLive.length) return false
  for (let i = 0; i < prevLive.length; i++) {
    if (prevLive[i] !== nextLive[i]) return false
  }
  const prevKeys = Object.keys(prevTiers)
  if (prevKeys.length !== Object.keys(nextTiers).length) return false
  for (const key of prevKeys) {
    if (prevTiers[key] !== nextTiers[key]) return false
  }
  return true
}
