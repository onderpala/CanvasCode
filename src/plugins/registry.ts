/**
 * Built-in plugin registry.
 *
 * Each entry is a feature flag the canvas UI reads from the store
 * (`plugins[id]`). Adding a plugin later means adding a descriptor here and
 * checking the flag wherever the feature is rendered — no other plumbing.
 */

export type PluginId =
  | 'claude-code'
  | 'terminal'
  | 'web-preview'
  | 'fit-cards'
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
    id: 'fit-cards',
    name: 'Fit Cards to Files',
    description:
      'Makes every card as wide as its longest line and as tall as its text, up to 120 columns and 80 lines, and lays the board out again. Turning it off restores the sizes.',
    version: '1.0.0',
    category: 'Canvas',
    defaultEnabled: false,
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

export const DEFAULT_PLUGINS: Record<string, boolean> = Object.fromEntries(
  PLUGIN_LIST.map((p) => [p.id, p.defaultEnabled]),
)
