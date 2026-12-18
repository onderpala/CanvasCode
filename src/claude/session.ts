import { create } from 'zustand'
import { noteOutput } from '../preview/address'
import { TerminalView } from '../terminal/TerminalView'

export type ClaudeEvent =
  | { type: 'data'; data: string }
  | { type: 'exit'; code: number }
  | { type: 'activity'; state: ActivityState; editing: string[]; touched?: string }

export type ClaudeStart = { status: 'running' } | { status: 'missing' } | { status: 'failed'; message: string }

type ActivityState = 'idle' | 'working' | 'waiting'

interface ClaudeState {
  status: 'off' | 'starting' | 'running' | 'ended' | 'missing' | 'failed'
  message: string | null
  activity: ActivityState
  /** Files Claude is editing right now. */
  editing: readonly string[]
  /** The file it turned to last; `n` tells two visits to one file apart. */
  touched: { path: string; n: number } | null
  /** Move the canvas to the file Claude is editing. */
  follow: boolean
}

const OFF = { status: 'off', message: null, activity: 'idle', editing: [], touched: null } as const

const FOLLOW_KEY = 'canvascode:follow-claude'
/** Off unless asked for: Claude often edits many files, and a moving canvas takes the eye away. */
const storedFollow = () => {
  try {
    return localStorage.getItem(FOLLOW_KEY) === 'true'
  } catch {
    return false
  }
}

export const useClaude = create<ClaudeState>(() => ({ ...OFF, follow: typeof localStorage === 'undefined' ? false : storedFollow() }))

export function setFollow(follow: boolean): void {
  useClaude.setState({ follow })
  try {
    localStorage.setItem(FOLLOW_KEY, String(follow))
  } catch {}
}

let visits = 0

/** Claude often edits with a command, which names no file: go by what changed meanwhile. */
export function noteDiskChange(path: string): void {
  const { activity, editing } = useClaude.getState()
  if (activity === 'working' && editing.length === 0) useClaude.setState({ touched: { path, n: ++visits } })
}

/** The terminal Claude Code runs in. */
class ClaudeTerminal extends TerminalView {
  constructor() {
    super({
      write: (data) => window.canvas?.claude.write(data),
      resize: (cols, rows) => window.canvas?.claude.resize(cols, rows),
      // What Claude Code expects from terminals that tell the two apart.
      shiftEnter: '\x1b\r',
      emptyPaste: '\x16',
    })
    window.canvas?.claude.onEvent((event) => this.onEvent(event))
  }

  private onEvent(event: ClaudeEvent): void {
    if (event.type === 'data') {
      this.print(event.data)
      noteOutput('claude', event.data)
    } else if (event.type === 'exit') useClaude.setState({ ...OFF, status: 'ended' })
    else {
      const { state: activity, editing, touched } = event
      useClaude.setState((s) => ({
        activity,
        editing: editing.length === 0 && s.editing.length === 0 ? s.editing : editing,
        touched: touched ? { path: touched, n: ++visits } : s.touched,
      }))
    }
  }

  async start(resume: boolean): Promise<void> {
    if (['starting', 'running'].includes(useClaude.getState().status)) return
    useClaude.setState({ ...OFF, status: 'starting' })
    this.reset()
    const { cols, rows } = this
    const result = await window.canvas!.claude.start({ cols, rows, resume })
    // Stopped, or the folder changed, in the meantime.
    if (useClaude.getState().status !== 'starting') return
    useClaude.setState({
      status: result.status,
      message: result.status === 'failed' ? result.message : null,
    })
    if (result.status !== 'running') return
    if (this.cols !== cols || this.rows !== rows) window.canvas!.claude.resize(this.cols, this.rows)
    this.focus()
  }

  /** Back to an empty terminal. The session itself is ended by the main process. */
  clear(): void {
    this.reset()
    useClaude.setState(OFF)
  }
}

let terminal: ClaudeTerminal | null = null

export const claudeTerminal = (): ClaudeTerminal => (terminal ??= new ClaudeTerminal())

/** The folder changed or was closed; its session is gone. */
export const resetClaude = () => terminal?.clear()

export function stopClaude(): void {
  window.canvas?.claude.stop()
  resetClaude()
}
