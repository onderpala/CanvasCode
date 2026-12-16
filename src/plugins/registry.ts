/**
 * Built-in plugin registry.
 *
 * Each entry is a feature flag the canvas UI reads from the store
 * (`plugins[id]`). Adding a plugin later means adding a descriptor here and
 * checking the flag wherever the feature is rendered — no other plumbing.
 */

export type PluginId =
  | 'claude-code'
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
  category: 'Agent' | 'Canvas' | 'Theme' | 'Overlay'
  defaultEnabled: boolean
}

export const PLUGIN_LIST: PluginDef[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    description:
      'Runs your own Claude Code in a window, tells it which cards are selected and shows its edits on the canvas.',
    version: '1.0.0',
    category: 'Agent',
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

export const DEFAULT_PLUGINS: Record<string, boolean> = Object.fromEntries(
  PLUGIN_LIST.map((p) => [p.id, p.defaultEnabled]),
)
