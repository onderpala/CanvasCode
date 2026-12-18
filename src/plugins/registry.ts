/**
 * Plugins that are part of the app: feature flags the UI reads from the store
 * (`plugins[id]`). Plugins people install or write themselves live in a folder of
 * their own instead; see `plugins.ts` and docs/plugins.md.
 */

export type PluginId =
  | 'claude-code'
  | 'terminal'
  | 'web-preview'
  | 'web-browser'
  | 'fit-cards'
  | 'auto-ignore'
  | 'change-highlights'
  | 'gpu-canvas'
  | 'folder-regions'
  | 'minimap'
  | 'language-accents'
  | 'line-metrics'
  | 'grid-background'

export interface PluginDef {
  id: PluginId
  name: string
  description: string
  version: string
  category: 'Agent' | 'Tools' | 'Canvas' | 'Theme' | 'Overlay'
  defaultEnabled: boolean
}

export const PLUGIN_LIST: PluginDef[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    description:
      'Runs your own Claude Code in a window or on the canvas, tells it which cards are selected and shows its edits on the canvas.',
    version: '1.0.0',
    category: 'Agent',
    defaultEnabled: true,
  },
  {
    id: 'terminal',
    name: 'Terminal',
    description: 'Your own shell in the opened folder, in windows or on the canvas.',
    version: '1.0.0',
    category: 'Tools',
    defaultEnabled: true,
  },
  {
    id: 'web-preview',
    name: 'Web Preview',
    description: 'Shows a web page, such as your dev server, and lets you inspect and point Claude to parts of it.',
    version: '1.0.0',
    category: 'Tools',
    defaultEnabled: true,
  },
  {
    id: 'web-browser',
    name: 'Browser',
    description: 'A web browser with tabs, for reading up on things or music while you work. Its sign-ins can come from Brave or Chrome, and stay apart from the preview.',
    version: '1.0.0',
    category: 'Tools',
    defaultEnabled: true,
  },
  {
    id: 'fit-cards',
    name: 'Fit Cards to Files',
    description:
      'Makes every card as wide as its longest line and as tall as its text, up to 120 columns and 80 lines, and lays the board out again. Turning it off restores the sizes.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: false,
  },
  {
    id: 'auto-ignore',
    name: 'Automatic Ignore',
    description:
      'Suggests generated, minified and other files you are unlikely to read to be left off the canvas, and learns from what you hide and open.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: true,
  },
  {
    id: 'change-highlights',
    name: 'Change Highlights',
    description: 'Colours the lines that Claude or another program changed, on cards and in editors.',
    version: '1.0.0',
    category: 'Overlay',
    defaultEnabled: true,
  },
  {
    id: 'gpu-canvas',
    name: 'GPU Canvas',
    description: 'Draws files, folders and grid with WebGL. Turn off to compare with DOM rendering.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: true,
  },
  {
    id: 'folder-regions',
    name: 'Folder Regions',
    description: 'Outlines each folder behind its files. Click a name to zoom in, drag it to move.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: true,
  },
  {
    id: 'minimap',
    name: 'Canvas Minimap',
    description: 'Panoramic preview of the board with click-to-pan and drag support.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: true,
  },
  {
    id: 'grid-background',
    name: 'Dotted Grid',
    description: 'Draws the dotted grid behind file nodes.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: true,
  },
  {
    id: 'language-accents',
    name: 'Language Accents',
    description: 'Colours node dots, borders and minimap tiles by file language.',
    version: '1.0.0',
    category: 'Theme',
    defaultEnabled: true,
  },
  {
    id: 'line-metrics',
    name: 'Line Metrics',
    description: 'Shows line and character counts in every node header.',
    version: '0.1.0',
    category: 'Overlay',
    defaultEnabled: false,
  },
]

const STORAGE = 'canvascode:plugins'

/** As the user left them; only what differs from the default is kept. */
export function storedPlugins(): Record<string, boolean> {
  let stored: Record<string, unknown> = {}
  try {
    stored = (JSON.parse(localStorage.getItem(STORAGE) ?? '{}') ?? {}) as Record<string, unknown>
  } catch {
    // Not readable: the defaults, then.
  }
  return Object.fromEntries(
    PLUGIN_LIST.map(({ id, defaultEnabled }) => [id, typeof stored[id] === 'boolean' ? (stored[id] as boolean) : defaultEnabled]),
  )
}

export function storePlugins(plugins: Record<string, boolean>): void {
  const changed = PLUGIN_LIST.filter((p) => plugins[p.id] !== p.defaultEnabled).map((p) => [p.id, plugins[p.id]])
  try {
    localStorage.setItem(STORAGE, JSON.stringify(Object.fromEntries(changed)))
  } catch {
    // Lasts until the app closes, then.
  }
}
