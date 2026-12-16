import { create } from 'zustand'
import { useApp } from '../store'
import { needs, type InstalledPlugin, type PluginInfo } from './manifest'

export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string }

export interface PluginsBridge {
  list: () => Promise<Outcome<{ installed: InstalledPlugin[]; examples: PluginInfo[] }>>
  create: (name: string, request: string) => Promise<Outcome<string>>
  addExample: (id: string) => Promise<Outcome<string>>
  install: (address: string) => Promise<Outcome<string>>
  installFolder: () => Promise<Outcome<string | null>>
  update: (id: string) => Promise<Outcome<string | null>>
  remove: (id: string) => Promise<Outcome<boolean>>
  reveal: (id: string | null) => Promise<Outcome<void>>
  open: (id: string) => Promise<Outcome<import('../workspace').OpenedFolder | null>>
  log: (id: string, line: string) => void
  onChanged: (callback: (plugins: InstalledPlugin[]) => void) => () => void
  onProgress: (callback: (line: string) => void) => () => void
}

export interface Badge {
  text: string
  title: string
  color: string | null
}

export interface PluginCommand {
  /** The frame it came from; gone with it. */
  frame: string
  plugin: string
  id: string
  title: string
  /** Endings of the files it is for, or null for the Plugins menu. */
  files: string[] | null
}

interface PluginsState {
  installed: InstalledPlugin[]
  examples: PluginInfo[]
  /** Plugins that are on, with what the user has agreed to. */
  allowed: Readonly<Record<string, readonly string[]>>
  commands: readonly PluginCommand[]
  /** By full path of the file, then by frame. */
  badges: Readonly<Record<string, Readonly<Record<string, Badge>>>>
  /** The last thing that went wrong in each plugin, until it changes. */
  problems: Readonly<Record<string, string>>
}

const STORAGE = 'canvascode:allowed-plugins'

function stored(): Record<string, string[]> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? '{}')
    return typeof value === 'object' && value !== null ? (value as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

export const usePlugins = create<PluginsState>(() => ({
  installed: [], examples: [], allowed: stored(), commands: [], badges: {}, problems: {},
}))

function setAllowed(allowed: Record<string, readonly string[]>): void {
  localStorage.setItem(STORAGE, JSON.stringify(allowed))
  usePlugins.setState({ allowed })
}

/** Turn a plugin on, agreeing to all it asks for now. */
export function allowPlugin(plugin: PluginInfo): void {
  setAllowed({ ...usePlugins.getState().allowed, [plugin.id]: needs(plugin) })
}

export function turnOff(id: string): void {
  const { [id]: _, ...rest } = usePlugins.getState().allowed
  setAllowed(rest)
}

/** What a plugin that is on asks for, and the user has not agreed to: it waits until then. */
export const newNeeds = (plugin: PluginInfo, allowed: PluginsState['allowed']) =>
  needs(plugin).filter((need) => !allowed[plugin.id]?.includes(need))

export const isRunning = (plugin: PluginInfo, allowed: PluginsState['allowed']) =>
  plugin.problem === null && plugin.id in allowed && newNeeds(plugin, allowed).length === 0

/** Commands for files with these names, one for each that takes all of them. */
export const commandsFor = (names: string[]) =>
  usePlugins.getState().commands.filter(
    ({ files }) => files && names.every((name) => files.some((end) => end === '*' || name.toLowerCase().endsWith(end))),
  )

export function setProblem(id: string, problem: string | null): void {
  usePlugins.setState((s) => {
    const { [id]: old, ...rest } = s.problems
    if ((old ?? null) === problem) return s
    return { problems: problem === null ? rest : { ...rest, [id]: problem } }
  })
}

/** Forget what a frame has added. */
export function dropFrame(frame: string): void {
  usePlugins.setState((s) => ({
    commands: s.commands.some((c) => c.frame === frame) ? s.commands.filter((c) => c.frame !== frame) : s.commands,
    badges: Object.values(s.badges).some((marks) => frame in marks)
      ? Object.fromEntries(
          Object.entries(s.badges).flatMap(([path, { [frame]: _, ...marks }]) =>
            Object.keys(marks).length > 0 ? [[path, marks]] : [],
          ),
        )
      : s.badges,
  }))
}

export function setBadge(frame: string, path: string, badge: Badge | null): void {
  usePlugins.setState((s) => {
    const { [frame]: _, ...marks } = s.badges[path] ?? {}
    const next = badge ? { ...marks, [frame]: badge } : marks
    const { [path]: __, ...rest } = s.badges
    return { badges: Object.keys(next).length > 0 ? { ...rest, [path]: next } : rest }
  })
}

/** Follow the plugins folder: what is added, changed or removed there shows at once. */
export function startPlugins(): (() => void) | undefined {
  const bridge = window.canvas?.plugins
  if (!bridge) return undefined
  const take = (installed: InstalledPlugin[]) => {
    const before = new Map(usePlugins.getState().installed.map((p) => [p.id, p.revision]))
    for (const plugin of installed) if (before.get(plugin.id) !== plugin.revision) setProblem(plugin.id, null)
    const { allowed } = usePlugins.getState()
    const waiting = installed.find((p) => p.id in allowed && !p.problem && newNeeds(p, allowed).length > 0)
    if (waiting) useApp.getState().notify(`${waiting.name} wants to do more than you allowed. Look at it in the Plugins panel.`)
    usePlugins.setState({ installed })
  }
  const stop = bridge.onChanged(take)
  void bridge.list().then((result) => {
    if (!result.ok) return useApp.getState().notify(`The plugins could not be read: ${result.message}`)
    take(result.value.installed)
    usePlugins.setState({ examples: result.value.examples })
  })
  return stop
}
