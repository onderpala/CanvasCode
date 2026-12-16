/** Shared by the page and the main process: what a plugin.json may say. */

export const API_VERSION = 1

export const PERMISSIONS = {
  'files:read': 'Read the files in the opened folder',
  'files:edit': 'Edit files, as unsaved changes you can undo',
  theme: 'Change the colours of the app',
} as const
export type Permission = keyof typeof PERMISSIONS

export interface PluginInfo {
  id: string
  name: string
  version: string
  description: string
  author: string
  /** Script that runs while the plugin is on. */
  main: string | null
  /** Page shown in the plugin's window. */
  panel: string | null
  panelSize: { width: number; height: number }
  permissions: Permission[]
  /** Sites it may connect to, or '*' for all. */
  network: string[]
  /** Why it cannot be used, if so. */
  problem: string | null
}

export interface InstalledPlugin extends PluginInfo {
  /** Different whenever a file of the plugin has changed. */
  revision: string
  /** Came from a repository, so it can be updated from there. */
  git: boolean
}

/** An id is also a host name, which must not look like a number to the browser. */
const ID = /^[a-z][a-z0-9-]{0,48}$/
const FILE = /^(?!\/)(?!.*(^|\/)\.)[\w./-]+$/
const SITE = /^(https|wss):\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$|^http:\/\/localhost(:\d+)?$/

export function pluginId(name: string): string {
  const plain = name
    // Letters of other alphabets that have a plain one inside, and the Turkish one that has not.
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 40)
  return plain || 'plugin'
}

const clamp = (value: unknown, low: number, high: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback

/** Read a plugin.json. Never throws: what is wrong is shown on the plugin's card. */
export function readManifest(folder: string, text: string | null): PluginInfo {
  const info: PluginInfo = {
    id: folder, name: folder, version: '', description: '', author: '', main: null, panel: null,
    panelSize: { width: 480, height: 560 }, permissions: [], network: [], problem: null,
  }
  const fail = (problem: string) => ({ ...info, problem })
  if (text === null) return fail('There is no plugin.json in its folder.')
  let json: Record<string, unknown>
  try {
    json = JSON.parse(text) as Record<string, unknown>
  } catch (error) {
    return fail(`plugin.json is not valid JSON. ${error instanceof Error ? error.message : ''}`.trim())
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return fail('plugin.json must be an object.')
  const string = (key: string, length: number) => (typeof json[key] === 'string' ? (json[key] as string).slice(0, length) : '')
  info.name = string('name', 60) || folder
  info.version = string('version', 20)
  info.description = string('description', 300)
  info.author = string('author', 80)
  if (!ID.test(folder)) return fail('The folder name may only have small letters, digits and dashes, and starts with a letter.')
  if (json.id !== folder) return fail(`"id" in plugin.json must be the name of its folder, “${folder}”.`)
  if (json.api !== API_VERSION) {
    return fail(
      typeof json.api === 'number' && json.api > API_VERSION
        ? 'It needs a newer version of CanvasCode.'
        : `"api" in plugin.json must be ${API_VERSION}.`,
    )
  }
  for (const key of ['main', 'panel'] as const) {
    if (json[key] === undefined) continue
    if (typeof json[key] !== 'string' || !FILE.test(json[key] as string)) return fail(`"${key}" must be a file in the plugin's folder.`)
    info[key] = json[key] as string
  }
  if (!info.main && !info.panel) return fail('plugin.json needs "main", "panel" or both.')
  const size = (json.panelSize ?? {}) as Record<string, unknown>
  info.panelSize = { width: clamp(size.width, 320, 1600, 480), height: clamp(size.height, 200, 1200, 560) }
  const permissions = json.permissions ?? []
  if (!Array.isArray(permissions)) return fail('"permissions" must be a list.')
  const unknown = permissions.find((p) => typeof p !== 'string' || !Object.hasOwn(PERMISSIONS, p))
  if (unknown !== undefined) return fail(`There is no permission “${String(unknown)}”.`)
  info.permissions = [...new Set(permissions as Permission[])]
  const network = json.network ?? []
  if (!Array.isArray(network) || network.some((site) => typeof site !== 'string' || (site !== '*' && !SITE.test(site)))) {
    return fail('"network" must be a list of addresses such as "https://api.example.com", or "*".')
  }
  info.network = [...new Set(network as string[])]
  return info
}

/** What the user agrees to by turning the plugin on. */
export const needs = (plugin: PluginInfo): string[] => [
  ...plugin.permissions,
  ...plugin.network.map((site) => `network:${site}`),
]

export function describeNeed(need: string): string {
  if (need === 'network:*') return 'Connect to any website'
  if (need.startsWith('network:')) return `Connect to ${need.slice('network:'.length).replace(/^\w+:\/\//, '')}`
  return PERMISSIONS[need as Permission]
}
