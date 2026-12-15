import { create } from 'zustand'
import type { HitTestReport } from './canvas/hitTest'
import { DEFAULT_PLUGINS } from './plugins/registry'

/**
 * Zoom compensation strategy. This is the question the spike exists to answer.
 *
 * - `naive`   Monaco sits inside the transformed viewport with no compensation.
 *             React Flow's CSS scale stretches already-rasterised glyphs, so text
 *             blurs and Monaco's hit-testing drifts from what you see.
 * - `counter` Monaco is laid out at `fontSize * settledZoom` inside a wrapper
 *             scaled by `1 / settledZoom`. The net transform on the editor's box
 *             is ~1, so glyphs rasterise at their true size and getBoundingClientRect
 *             agrees with Monaco's internal layout.
 * - `overlay` Monaco lives in a layer outside the transformed viewport entirely,
 *             positioned by hand from the node rect. No ancestor transform at all.
 */
export type ZoomMode = 'naive' | 'counter' | 'overlay'

/** What a node is currently rendered as. Cost per tier differs by ~100x. */
export type Tier = 'block' | 'preview' | 'live'

/** Right-hand dock tab. */
export type PanelTab = 'chat' | 'plugins'

/** Light / dark colour scheme. */
export type Theme = 'dark' | 'light'

function readStoredTheme(): Theme {
  try {
    const v = localStorage.getItem('canvascode:theme')
    if (v === 'light' || v === 'dark') return v
  } catch {
    /* storage unavailable */
  }
  return 'dark'
}

export interface Stats {
  fps: number
  /** 95th percentile frame interval over the last ~500 ms window, ms. */
  frameP95: number
  frameMax: number
  /** Frames slower than 25 ms in the last window. */
  slowFrames: number
  liveEditors: number
  poolSlots: number
  models: number
  /** Document element count, sampled with the frame stats. */
  domNodes: number
  tierCounts: Record<Tier, number>
}

interface AppState {
  mode: ZoomMode
  poolMax: number
  /** Zoom at or above which a node may hold a live Monaco instance. */
  liveThreshold: number
  /** Zoom at or above which a node renders colorised static HTML. */
  previewThreshold: number
  baseFontSize: number
  showStats: boolean

  theme: Theme

  /** App shell layout. */
  explorerOpen: boolean
  sidePanelOpen: boolean
  sidePanelTab: PanelTab
  /** Plugin feature flags, keyed by PluginId. */
  plugins: Record<string, boolean>

  /** Paths of files with unsaved edits. */
  unsaved: Readonly<Record<string, true>>
  /** One-line message shown over the canvas until dismissed. */
  notice: string | null

  /** The WebGL scene is up; until then, or without WebGL2, the DOM tiers draw. */
  gpuReady: boolean

  /** Continuous viewport zoom, updated every frame. */
  zoom: number
  /** Zoom debounced to gesture-end; drives Monaco font size so we don't relayout per frame. */
  settledZoom: number
  /** Per-node LOD tier, recomputed by LodController. Nodes left out are 'block'. */
  tierById: Record<string, Tier>
  /** Nodes that currently hold a pooled editor, nearest-to-viewport-centre first. */
  liveIds: string[]
  stats: Stats
  /** Latest click-to-caret measurement, or null before the first run. */
  selfTest: HitTestReport | null

  setMode: (mode: ZoomMode) => void
  setPoolMax: (n: number) => void
  setLiveThreshold: (n: number) => void
  setPreviewThreshold: (n: number) => void
  toggleStats: () => void
  setTheme: (theme: Theme) => void
  toggleTheme: () => void
  toggleExplorer: () => void
  toggleSidePanel: (tab?: PanelTab) => void
  openSidePanel: (tab: PanelTab) => void
  setPluginEnabled: (id: string, enabled: boolean) => void
  togglePlugin: (id: string) => void
  setUnsaved: (path: string, unsaved: boolean) => void
  clearUnsaved: () => void
  notify: (notice: string | null) => void
  setGpuReady: (ready: boolean) => void
  setZoom: (zoom: number, settledZoom: number) => void
  setLod: (tierById: Record<string, Tier>, liveIds: string[]) => void
  setStats: (patch: Partial<Stats>) => void
  setSelfTest: (report: HitTestReport | null) => void
}

export const useApp = create<AppState>((set) => ({
  mode: 'counter',
  poolMax: 6,
  liveThreshold: 0.6,
  previewThreshold: 0.25,
  baseFontSize: 12,
  showStats: true,

  theme: readStoredTheme(),
  explorerOpen: true,
  sidePanelOpen: true,
  sidePanelTab: 'chat',
  plugins: { ...DEFAULT_PLUGINS },

  unsaved: {},
  notice: null,

  gpuReady: false,

  zoom: 1,
  settledZoom: 1,
  tierById: {},
  liveIds: [],
  stats: {
    fps: 0,
    frameP95: 0,
    frameMax: 0,
    slowFrames: 0,
    liveEditors: 0,
    poolSlots: 0,
    models: 0,
    domNodes: 0,
    tierCounts: { block: 0, preview: 0, live: 0 },
  },
  selfTest: null,

  setMode: (mode) => set({ mode }),
  setPoolMax: (poolMax) => set({ poolMax }),
  setLiveThreshold: (liveThreshold) => set({ liveThreshold }),
  setPreviewThreshold: (previewThreshold) => set({ previewThreshold }),
  toggleStats: () => set((s) => ({ showStats: !s.showStats })),
  setTheme: (theme) => {
    try {
      localStorage.setItem('canvascode:theme', theme)
    } catch {
      /* ignore */
    }
    set({ theme })
  },
  toggleTheme: () =>
    set((s) => {
      const theme: Theme = s.theme === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem('canvascode:theme', theme)
      } catch {
        /* ignore */
      }
      return { theme }
    }),
  toggleExplorer: () => set((s) => ({ explorerOpen: !s.explorerOpen })),
  toggleSidePanel: (tab) =>
    set((s) => {
      if (!tab) return { sidePanelOpen: !s.sidePanelOpen }
      if (s.sidePanelOpen && s.sidePanelTab === tab) return { sidePanelOpen: false }
      return { sidePanelOpen: true, sidePanelTab: tab }
    }),
  openSidePanel: (sidePanelTab) => set({ sidePanelOpen: true, sidePanelTab }),
  setPluginEnabled: (id, enabled) =>
    set((s) => ({ plugins: { ...s.plugins, [id]: enabled } })),
  togglePlugin: (id) =>
    set((s) => ({ plugins: { ...s.plugins, [id]: !s.plugins[id] } })),
  setUnsaved: (path, unsaved) =>
    set((s) => {
      if (unsaved === path in s.unsaved) return s
      const next = { ...s.unsaved }
      if (unsaved) next[path] = true
      else delete next[path]
      return { unsaved: next }
    }),
  clearUnsaved: () => set({ unsaved: {} }),
  notify: (notice) => set({ notice }),
  setGpuReady: (gpuReady) => set({ gpuReady }),
  setZoom: (zoom, settledZoom) => set({ zoom, settledZoom }),
  setLod: (tierById, liveIds) => set({ tierById, liveIds }),
  setStats: (patch) => set((s) => ({ stats: { ...s.stats, ...patch } })),
  setSelfTest: (selfTest) => set({ selfTest }),
}))

/** Whether the WebGL scene, rather than the DOM, is drawing the board. */
export const selectGpu = (s: AppState) => s.gpuReady && !!s.plugins['gpu-canvas']

/** Selector helper — a node re-renders only when *its own* tier changes. */
export const selectTier = (id: string) => (s: AppState) => s.tierById[id] ?? 'block'
