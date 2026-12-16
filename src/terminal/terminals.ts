import { create } from 'zustand'
import { forgetOutput, noteOutput } from '../preview/address'
import { TerminalView } from './TerminalView'

export type TerminalEvent = { id: number; type: 'data'; data: string } | { id: number; type: 'exit'; code: number }

/** Why a terminal is not running, by its number. */
export const useTerminals = create<{ problems: Readonly<Record<number, string>> }>(() => ({ problems: {} }))

const views = new Map<number, { view: TerminalView; startedAt: number; /** Runs Claude Code in the folder of this plugin. */ plugin?: string }>()
let sequence = 0
let onEnded: (id: number) => void = () => {}
let listening = false

/** A shell that ends sooner than this did not work, so its message stays to be read. */
const FAILED_WITHIN_MS = 1500

const source = (id: number) => `terminal-${id}`

function setProblem(id: number, problem: string): void {
  useTerminals.setState((s) => ({ problems: { ...s.problems, [id]: problem } }))
}

function onEvent(event: TerminalEvent): void {
  const entry = views.get(event.id)
  if (!entry) return
  if (event.type === 'data') {
    const { length } = event.data
    entry.view.print(event.data, () => window.canvas?.terminal.drawn(event.id, length))
    noteOutput(source(event.id), event.data)
  } else if (Date.now() - entry.startedAt < FAILED_WITHIN_MS && event.code !== 0) {
    setProblem(event.id, `The shell ended with code ${event.code}.`)
  } else {
    discard(event.id)
    onEnded(event.id)
  }
}

function discard(id: number): void {
  views.get(id)?.view.dispose()
  views.delete(id)
  forgetOutput(source(id))
}

/** Called when a shell ends by itself, such as after `exit`. */
export function onTerminalEnded(listener: (id: number) => void): void {
  onEnded = listener
}

export function createTerminal(plugin?: string): number {
  const { terminal } = window.canvas!
  if (!listening) {
    listening = true
    terminal.onEvent(onEvent as (event: unknown) => void)
  }
  const id = ++sequence
  const view = new TerminalView({
    write: (data) => terminal.write(id, data),
    resize: (cols, rows) => terminal.resize(id, cols, rows),
    // What Claude Code expects, as in its own window.
    ...(plugin ? { shiftEnter: '\x1b\r', emptyPaste: '\x16' } : {}),
  })
  views.set(id, { view, startedAt: 0, plugin })
  return id
}

export const terminalView = (id: number): TerminalView | undefined => views.get(id)?.view

/** Start the shell, once the size of the terminal is known. */
export async function startTerminal(id: number): Promise<void> {
  const entry = views.get(id)
  if (!entry || entry.startedAt > 0) return
  entry.startedAt = Date.now()
  const { cols, rows } = entry.view
  const problem = await window.canvas!.terminal.start({ id, cols, rows, plugin: entry.plugin })
  if (problem) setProblem(id, entry.plugin ? problem : `The shell did not start: ${problem}`)
  else if (entry.view.cols !== cols || entry.view.rows !== rows) {
    window.canvas!.terminal.resize(id, entry.view.cols, entry.view.rows)
  }
}

/** End a terminal. False when the user kept it because of what runs in it. */
export async function endTerminal(id: number): Promise<boolean> {
  if (!(await window.canvas!.terminal.stop(id))) return false
  discard(id)
  return true
}

/** The folder changed; the main process has ended the shells. */
export function resetTerminals(): void {
  for (const id of [...views.keys()]) discard(id)
}
