import { editText, getModel, onModelChange, peekModel } from '../canvas/models'
import { useApp } from '../store'
import type { InstalledPlugin, Permission } from './manifest'
import { dropFrame, setBadge, setProblem, usePlugins } from './plugins'

/** What the board offers to plugins; set by the app. */
export interface PluginBoard {
  files: () => Array<{ id: string; path: string; full: string; language: string; hidden: boolean }>
  /** Text as the board has it, for files without a buffer. */
  content: (id: string) => string
  selection: () => string[]
  select: (ids: string[]) => void
  focus: (id: string) => void
  setHidden: (ids: string[], hidden: boolean) => void
  openPanel: (plugin: string) => void
  closePanel: (plugin: string) => void
}

let board: PluginBoard | null = null
export const setPluginBoard = (next: PluginBoard) => {
  board = next
}

export interface Caller {
  /** Plugin and page. */
  key: string
  plugin: () => InstalledPlugin
  port: MessagePort
}

const callers = new Map<string, Caller>()
/** Colours set by plugins, by frame. */
const colours = new Map<string, Record<string, string>>()
const MOST_COMMANDS = 30
const EDIT_MS = 120

const THEME = ['--bg', '--surface', '--surface-raised', '--border', '--border-bright', '--text', '--muted', '--accent',
  '--accent-2', '--accent-strong', '--accent-text', '--accent-soft', '--accent-soft-border', '--good', '--warn', '--bad']

const may = (caller: Caller, permission: Permission) => caller.plugin().permissions.includes(permission)

function need(caller: Caller, permission: Permission): void {
  if (!may(caller, permission)) throw new Error(`Add "${permission}" to "permissions" in plugin.json to do this.`)
}

const findAll = (paths: unknown) => {
  if (!Array.isArray(paths)) throw new Error('Expected a list of paths.')
  const wanted = new Set(paths)
  return board!.files().filter((f) => wanted.has(f.path))
}

function find(path: unknown) {
  const file = board!.files().find((f) => f.path === path)
  if (!file) throw new Error(`There is no file “${String(path)}” in the opened folder.`)
  return file
}

const text = (value: unknown, length: number) => String(value ?? '').slice(0, length)
const isColour = (value: unknown): value is string => typeof value === 'string' && value.length < 80 && CSS.supports('color', value) && !/var\(|url\(/i.test(value)

const METHODS: Record<string, (caller: Caller, ...args: unknown[]) => unknown> = {
  'files.list': (caller) => {
    need(caller, 'files:read')
    return board!.files().map(({ path, language, hidden }) => ({ path, language, hidden }))
  },
  'files.read': (caller, path) => {
    need(caller, 'files:read')
    const file = find(path)
    return peekModel(file.full)?.getValue() ?? board!.content(file.id)
  },
  'files.edit': (caller, path, next) => {
    need(caller, 'files:edit')
    if (typeof next !== 'string') throw new Error('The new text must be a string.')
    const file = find(path)
    editText(getModel(file.full, board!.content(file.id), file.language), next)
  },
  'board.selection': (caller) => {
    need(caller, 'files:read')
    return board!.selection()
  },
  'board.select': (caller, paths) => {
    need(caller, 'files:read')
    board!.select(findAll(paths).map((f) => f.id))
  },
  'board.focus': (caller, path) => {
    need(caller, 'files:read')
    board!.focus(find(path).id)
  },
  'board.hide': (caller, paths) => {
    need(caller, 'files:read')
    board!.setHidden(findAll(paths).map((f) => f.id), true)
  },
  'board.show': (caller, paths) => {
    need(caller, 'files:read')
    board!.setHidden(findAll(paths).map((f) => f.id), false)
  },
  'board.badge': (caller, path, badge) => {
    need(caller, 'files:read')
    const mark = badge as { text?: unknown; title?: unknown; color?: unknown } | null
    const { full } = find(path)
    setBadge(caller.key, full, mark && {
      text: text(mark.text, 8), title: text(mark.title, 200), color: isColour(mark.color) || THEME.some((name) => mark.color === `var(${name})`) ? (mark.color as string) : null,
    })
  },
  'commands.add': (caller, value) => {
    const command = value as { id?: unknown; title?: unknown; files?: unknown }
    const id = text(command.id, 60)
    const title = text(command.title, 60)
    if (!id || !title) throw new Error('A command needs an "id" and a "title".')
    const files = Array.isArray(command.files) ? command.files.map((ending) => text(ending, 40).toLowerCase()) : null
    usePlugins.setState((s) => {
      const others = s.commands.filter((c) => c.frame !== caller.key || c.id !== id)
      if (others.filter((c) => c.frame === caller.key).length >= MOST_COMMANDS) return s
      return { commands: [...others, { frame: caller.key, plugin: caller.plugin().id, id, title, files }] }
    })
  },
  'panel.open': (caller) => {
    if (!caller.plugin().panel) throw new Error('Add "panel" to plugin.json to have a window.')
    board!.openPanel(caller.plugin().id)
  },
  'panel.close': (caller) => board!.closePanel(caller.plugin().id),
  'theme.set': (caller, value) => {
    need(caller, 'theme')
    const valid = Object.entries((value ?? {}) as object).filter(([name, colour]) => THEME.includes(name) && isColour(colour))
    const next = Object.fromEntries(valid)
    // Doing it again must not tell everyone again: a plugin may do this whenever the theme changes.
    if (JSON.stringify(next) === JSON.stringify(colours.get(caller.key) ?? {})) return
    colours.set(caller.key, next)
    applyColours()
  },
  notify: (caller, message) => useApp.getState().notify(`${caller.plugin().name}: ${text(message, 300)}`),
  openLink: (_caller, url) => {
    if (!navigator.userActivation.isActive) throw new Error('A link can only be opened right after a click or key press.')
    if (!/^https?:\/\//i.test(String(url))) throw new Error('Only web addresses can be opened.')
    window.canvas?.openOutside(String(url))
  },
}

function applyColours(): void {
  const { style } = document.documentElement
  for (const name of THEME) style.removeProperty(name)
  for (const set of colours.values()) for (const [name, colour] of Object.entries(set)) style.setProperty(name, colour)
  emitTheme()
}

function themeMessage() {
  const css = getComputedStyle(document.documentElement)
  return {
    event: 'theme',
    value: { name: useApp.getState().theme, colours: Object.fromEntries(THEME.map((name) => [name, css.getPropertyValue(name).trim()])) },
  }
}

const emitTheme = () => callers.forEach((caller) => caller.port.postMessage(themeMessage()))

type FileEvent = { event: 'selection'; value: string[] } | { event: 'edit'; value: string } | { event: 'files' }

/** Tell plugins that may read files. */
export function emit(message: FileEvent): void {
  for (const caller of callers.values()) if (may(caller, 'files:read')) caller.port.postMessage(message)
}

const edited = new Set<string>()
let timer = 0
/** The text of a file changed. Typing is reported once it pauses for a moment, or every so often. */
export function noteEdit(full: string): void {
  if (callers.size === 0) return
  edited.add(full)
  timer ||= window.setTimeout(() => {
    timer = 0
    const files = new Map(board?.files().map((f) => [f.full, f.path]))
    for (const path of edited) {
      const relative = files.get(path)
      if (relative) emit({ event: 'edit', value: relative })
    }
    edited.clear()
  }, EDIT_MS)
}
onModelChange(noteEdit)

useApp.subscribe((s, prev) => {
  // The attribute carrying the new colours is written by a layout effect.
  if (s.theme !== prev.theme) requestAnimationFrame(emitTheme)
})

export function runCommand(frame: string, command: string, paths: string[]): void {
  callers.get(frame)?.port.postMessage({ command, paths })
}

function report(id: string, problem: string): void {
  const line = problem.slice(0, 2000)
  setProblem(id, line.split('\n')[0])
  window.canvas?.plugins.log(id, line)
}

/** Answer one frame until it goes away. */
export function serve(caller: Caller): () => void {
  const { port, key } = caller
  callers.set(key, caller)
  port.onmessage = ({ data }: MessageEvent<{ id?: number; method?: string; args?: unknown[]; log?: unknown }>) => {
    if (data?.log !== undefined) return report(caller.plugin().id, String(data.log))
    const { id, method, args } = data ?? {}
    if (typeof id !== 'number') return
    try {
      if (typeof method !== 'string' || !Object.hasOwn(METHODS, method)) throw new Error(`There is no “${String(method)}”.`)
      const value = METHODS[method](caller, ...(Array.isArray(args) ? args : []))
      port.postMessage({ answer: id, value })
    } catch (error) {
      port.postMessage({ answer: id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  port.postMessage(themeMessage())
  return () => {
    port.close()
    if (callers.get(key) === caller) callers.delete(key)
    dropFrame(key)
    if (colours.delete(key)) applyColours()
  }
}
