import { create } from 'zustand'
import type { Rect } from '../canvas/folders'
import type { PluginInfo } from '../plugins/manifest'
import type { Placement } from '../screen/placement'
import { createTerminal, onTerminalEnded, resetTerminals } from '../terminal/terminals'

export const CLAUDE_PANEL = 'claude'
export const PREVIEW_PANEL = 'preview'
export const BROWSER_PANEL = 'browser'
export const WIDE_DOCK = 660

/** Claude Code, a terminal or the web preview: attached to the screen, or a card on the canvas. */
export interface Panel {
  id: string
  kind: 'claude' | 'preview' | 'browser' | 'terminal' | 'plugin'
  /** Id of the plugin it belongs to, for its window. */
  plugin?: string
  /** For terminals. */
  number?: number
  title: string
  accent: string
  open: boolean
  onCanvas: boolean
  placement: Placement
  z: number
  /** Where it is on the canvas; only its size counts until it is `placed`. */
  rect: Rect
  placed?: boolean
  /** Stays in the page once opened, also while closed: for the browser, whose music should go on. */
  kept?: boolean
}

/** Height of the windows on the screen, shared by all kinds of them. */
export const front = { current: 0 }

const CLAUDE: Panel = {
  id: CLAUDE_PANEL, kind: 'claude', title: 'Claude Code', accent: '#d97757', open: false, onCanvas: false, z: 0,
  placement: { x: 24, y: 24, fromRight: true, fromBottom: true, width: WIDE_DOCK, height: 520, dock: 'right' },
  rect: { x: 0, y: 0, width: 760, height: 560 },
}
const PREVIEW: Panel = {
  id: PREVIEW_PANEL, kind: 'preview', title: 'Web Preview', accent: '#22a6b8', open: false, onCanvas: false, z: 0,
  placement: { x: 24, y: 24, fromRight: true, fromBottom: false, width: 720, height: 560, dock: 'right' },
  rect: { x: 0, y: 0, width: 1024, height: 720 },
}

const BROWSER: Panel = {
  id: BROWSER_PANEL, kind: 'browser', title: 'Browser', accent: '#5b8def', open: false, onCanvas: false, z: 0,
  placement: { x: 24, y: 24, fromRight: true, fromBottom: false, width: 860, height: 640, dock: 'right' },
  rect: { x: 0, y: 0, width: 1100, height: 760 },
}

export const usePanels = create<{ panels: readonly Panel[]; /** On the canvas, the one that takes input. */ active: string | null }>(
  () => ({ panels: [CLAUDE, PREVIEW, BROWSER], active: null }),
)

export const getPanel = (id: string) => usePanels.getState().panels.find((p) => p.id === id)

export function updatePanel(id: string, patch: Partial<Panel>): void {
  usePanels.setState((s) => ({ panels: s.panels.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))
}

export const activatePanel = (active: string | null) => {
  if (usePanels.getState().active !== active) usePanels.setState({ active })
}

export function raisePanel(id: string): void {
  if (getPanel(id)?.z !== front.current) updatePanel(id, { z: ++front.current })
}

export const pluginPanel = (id: string) => `plugin:${id}`

/** The window of a plugin, made the first time it is asked for. */
export function needPluginPanel({ id, name, panelSize }: PluginInfo): string {
  const key = pluginPanel(id)
  if (getPanel(key)) return key
  const panel: Panel = {
    id: key, kind: 'plugin', plugin: id, title: name, accent: '#a06bd6', open: false, onCanvas: false, z: ++front.current,
    placement: { x: 24, y: 24, fromRight: true, fromBottom: false, ...panelSize, dock: 'right' },
    rect: { x: 0, y: 0, ...panelSize },
  }
  usePanels.setState((s) => ({ panels: [...s.panels, panel] }))
  return key
}

/** A shell; or, for a plugin, Claude Code in its folder. */
export function addTerminal(plugin?: PluginInfo): Panel {
  const number = createTerminal(plugin?.id)
  const beside = usePanels.getState().panels.filter((p) => p.kind === 'terminal').length % 6
  const panel: Panel = {
    id: `terminal-${number}`, kind: 'terminal', number, title: plugin ? `Claude on ${plugin.name}` : number === 1 ? 'Terminal' : `Terminal ${number}`,
    accent: plugin ? '#d97757' : '#7d9a2c', open: true, onCanvas: false, z: ++front.current,
    placement: {
      x: 24 + beside * 28, y: 24 + beside * 28, fromRight: false, fromBottom: true, width: 720, height: 320, dock: null,
    },
    rect: { x: 0, y: 0, width: 720, height: 420 },
  }
  usePanels.setState((s) => ({ panels: [...s.panels, panel] }))
  return panel
}

export function removePanel(id: string): void {
  usePanels.setState((s) => ({ panels: s.panels.filter((p) => p.id !== id), active: s.active === id ? null : s.active }))
}

onTerminalEnded((number) => removePanel(`terminal-${number}`))

/** Another folder was opened, which ends its terminals. */
export function dropTerminals(): void {
  resetTerminals()
  usePanels.setState((s) => ({ panels: s.panels.filter((p) => p.kind !== 'terminal') }))
}

export const canvasPanels = () => usePanels.getState().panels.filter((p) => p.open && p.onCanvas)
