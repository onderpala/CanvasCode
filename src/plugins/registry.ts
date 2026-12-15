/**
 * Built-in plugin registry.
 *
 * Each entry is a feature flag the canvas UI reads from the store
 * (`plugins[id]`). Adding a plugin later means adding a descriptor here and
 * checking the flag wherever the feature is rendered — no other plumbing.
 */

export type PluginId =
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
  category: 'Canvas' | 'Theme' | 'Overlay'
  defaultEnabled: boolean
}

export const PLUGIN_LIST: PluginDef[] = [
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

export function getPlugin(id: string): PluginDef | undefined {
  return PLUGIN_LIST.find((p) => p.id === id)
}
