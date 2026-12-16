import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { create } from 'zustand'
import { useApp } from '../store'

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

export const useClaude = create<ClaudeState>(() => ({ ...OFF, follow: true }))

let visits = 0

/** Claude often edits with a command, which names no file: go by what changed meanwhile. */
export function noteDiskChange(path: string): void {
  const { activity, editing } = useClaude.getState()
  if (activity === 'working' && editing.length === 0) useClaude.setState({ touched: { path, n: ++visits } })
}

/**
 * The one terminal, kept outside React: closing its window or moving it between
 * places must not lose what is on it, or stop what runs in it.
 */
class ClaudeTerminal {
  readonly element = document.createElement('div')
  private readonly fit = new FitAddon()
  private readonly terminal: Terminal
  private opened = false

  constructor() {
    this.element.className = 'claude__terminal'
    const build = Number(window.canvas?.systemVersion?.split('.')[2])
    this.terminal = new Terminal({
      fontFamily: '"Adwaita Mono", ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      // Keeps Claude's colours readable on the light theme too.
      minimumContrastRatio: 4.5,
      windowsPty: window.canvas?.platform === 'win32' ? { backend: 'conpty', buildNumber: build || undefined } : undefined,
      theme: this.theme(),
    })
    this.terminal.loadAddon(this.fit)
    this.terminal.onData((data) => window.canvas?.claude.write(data))
    this.terminal.onResize(({ cols, rows }) => window.canvas?.claude.resize(cols, rows))
    this.terminal.attachCustomKeyEventHandler((event) => this.onKey(event))
    this.element.addEventListener('focusin', () => window.canvas?.claude.setFocused(true))
    this.element.addEventListener('focusout', () => window.canvas?.claude.setFocused(false))
    // With an image on the clipboard there is no text to paste: Claude Code
    // fetches the image itself when it gets the key.
    this.element.addEventListener(
      'paste',
      (event) => {
        if (!event.clipboardData?.getData('text/plain')) window.canvas?.claude.write('\x16')
      },
      true,
    )
    useApp.subscribe((s, prev) => {
      // The attribute carrying the new colours is written by a layout effect.
      if (s.theme !== prev.theme) requestAnimationFrame(() => (this.terminal.options.theme = this.theme()))
    })
    window.canvas?.claude.onEvent((event) => this.onEvent(event))
  }

  private theme() {
    const css = getComputedStyle(document.documentElement)
    const get = (name: string) => css.getPropertyValue(name).trim()
    return {
      background: get('--surface'),
      foreground: get('--text'),
      cursor: get('--accent'),
      cursorAccent: get('--surface'),
      selectionBackground: get('--accent-soft-border'),
    }
  }

  /** False keeps the terminal from handling the key itself. */
  private onKey(event: KeyboardEvent): boolean {
    const key = event.key.toLowerCase()
    if (event.key === 'Enter' && event.shiftKey) {
      // What Claude Code expects from terminals that tell the two apart.
      if (event.type === 'keydown') window.canvas?.claude.write('\x1b\r')
      event.preventDefault()
      return false
    }
    if (!event.ctrlKey || event.altKey || event.metaKey) return true
    // Left to the browser, which turns it into a paste.
    if (key === 'v') return false
    if (key === 'c' && (event.shiftKey || this.terminal.hasSelection())) {
      if (event.type === 'keydown') this.copy()
      event.preventDefault()
      return false
    }
    return true
  }

  private onEvent(event: ClaudeEvent): void {
    if (event.type === 'data') this.terminal.write(event.data)
    else if (event.type === 'exit') useClaude.setState({ ...OFF, status: 'ended' })
    else {
      const { state: activity, editing, touched } = event
      useClaude.setState((s) => ({
        activity,
        editing: editing.length === 0 && s.editing.length === 0 ? s.editing : editing,
        touched: touched ? { path: touched, n: ++visits } : s.touched,
      }))
    }
  }

  mount(host: HTMLElement): () => void {
    host.appendChild(this.element)
    if (!this.opened) {
      this.opened = true
      this.terminal.open(this.element)
      try {
        const webgl = new WebglAddon()
        webgl.onContextLoss(() => webgl.dispose())
        this.terminal.loadAddon(webgl)
      } catch {
        // Draws with the DOM instead.
      }
    }
    const resize = new ResizeObserver(() => this.fit.fit())
    resize.observe(host)
    this.fit.fit()
    return () => {
      resize.disconnect()
      this.element.remove()
      window.canvas?.claude.setFocused(false)
    }
  }

  async start(resume: boolean): Promise<void> {
    if (['starting', 'running'].includes(useClaude.getState().status)) return
    useClaude.setState({ ...OFF, status: 'starting' })
    this.terminal.reset()
    const { cols, rows } = this.terminal
    const result = await window.canvas!.claude.start({ cols, rows, resume })
    // Stopped, or the folder changed, in the meantime.
    if (useClaude.getState().status !== 'starting') return
    useClaude.setState({
      status: result.status,
      message: result.status === 'failed' ? result.message : null,
    })
    if (result.status !== 'running') return
    if (this.terminal.cols !== cols || this.terminal.rows !== rows) {
      window.canvas!.claude.resize(this.terminal.cols, this.terminal.rows)
    }
    this.terminal.focus()
  }

  /** Back to an empty terminal. The session itself is ended by the main process. */
  clear(): void {
    this.terminal.reset()
    useClaude.setState(OFF)
  }

  focus(): void {
    this.terminal.focus()
  }

  hasSelection(): boolean {
    return this.terminal.hasSelection()
  }

  copy(): void {
    void navigator.clipboard.writeText(this.terminal.getSelection())
    this.terminal.clearSelection()
  }

  async paste(): Promise<void> {
    this.terminal.focus()
    const text = await navigator.clipboard.readText().catch(() => '')
    if (text) this.terminal.paste(text)
    else window.canvas?.claude.write('\x16')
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
