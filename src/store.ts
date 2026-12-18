import { create } from 'zustand'
import type { HitTestReport } from './canvas/hitTest'
import { storedSize, storeSize, toPx } from './canvas/fontSize'
import { storedPlugins, storePlugins } from './plugins/registry'

/**
 * Zoom compensation strategy. Switched from the View menu.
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

/** How strongly folders are coloured on the canvas. */
export type FolderColors = 'off' | 'subtle' | 'full'

/** View choices that stay from one start of the app to the next. */
export interface Preferences {
  folderColors: FolderColors
  /** Colours give way to the code as you zoom in. */
  fadeFolderColors: boolean
  /** Softer, less saturated colours. */
  calmColors: boolean
  /** File sizes next to the names in the Explorer. */
  showFileSizes: boolean
  /** Locking the canvas also lays out what is in view to fill it. */
  arrangeOnLock: boolean
}

const PREFERENCES_KEY = 'canvascode:preferences'
const DEFAULT_PREFERENCES: Preferences = {
  folderColors: 'subtle', fadeFolderColors: true, calmColors: true, showFileSizes: false, arrangeOnLock: true,
}

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}') as Partial<Preferences>
    const merged = { ...DEFAULT_PREFERENCES }
    for (const key of Object.keys(DEFAULT_PREFERENCES) as Array<keyof Preferences>) {
      if (typeof saved[key] === typeof DEFAULT_PREFERENCES[key]) (merged as Record<string, unknown>)[key] = saved[key]
    }
    if (!['off', 'subtle', 'full'].includes(merged.folderColors)) merged.folderColors = 'subtle'
    return merged
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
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
  /** Text size of files without one of their own, from 0 to 100; see `fontSize.ts`. */
  fontSize: number
  /** Files with a size of their own, by path. */
  fontSizes: Readonly<Record<string, number>>
  showStats: boolean

  theme: Theme
  preferences: Preferences
  /** The view stays put: the wheel scrolls what is under the pointer, and nothing pans or zooms. */
  canvasLocked: boolean

  /** App shell layout. */
  explorerOpen: boolean
  pluginsOpen: boolean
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
  setFontSize: (size: number) => void
  /** For these files; null to go with the others again. */
  setFontSizes: (paths: string[], size: number | null) => void
  toggleStats: () => void
  setPreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void
  setCanvasLocked: (locked: boolean) => void
  toggleTheme: () => void
  toggleExplorer: () => void
  togglePluginsPanel: () => void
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
  mode: 'naive',
  poolMax: 6,
  liveThreshold: 0.6,
  previewThreshold: 0.25,
  fontSize: storedSize(),
  fontSizes: {},
  showStats: false,

  theme: readStoredTheme(),
  preferences: readPreferences(),
  canvasLocked: false,
  explorerOpen: true,
  pluginsOpen: false,
  plugins: storedPlugins(),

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
  setFontSize: (fontSize) => {
    storeSize(fontSize)
    set({ fontSize })
  },
  setFontSizes: (paths, size) =>
    set((s) => {
      const fontSizes = { ...s.fontSizes }
      for (const path of paths) {
        if (size === null) delete fontSizes[path]
        else fontSizes[path] = size
      }
      return { fontSizes }
    }),
  toggleStats: () => set((s) => ({ showStats: !s.showStats })),
  setPreference: (key, value) =>
    set((s) => {
      const preferences = { ...s.preferences, [key]: value }
      try {
        localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences))
      } catch {}
      return { preferences }
    }),
  setCanvasLocked: (canvasLocked) => set({ canvasLocked }),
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
  togglePluginsPanel: () => set((s) => ({ pluginsOpen: !s.pluginsOpen })),
  togglePlugin: (id) =>
    set((s) => {
      const plugins = { ...s.plugins, [id]: !s.plugins[id] }
      storePlugins(plugins)
      return { plugins }
    }),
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

/** Text size of a file in pixels, at 100% zoom. */
export const selectFontPx = (path: string) => (s: AppState) => toPx(s.fontSizes[path] ?? s.fontSize)

/** Selector helper — a node re-renders only when *its own* tier changes. */
export const selectTier = (id: string) => (s: AppState) => s.tierById[id] ?? 'block'
