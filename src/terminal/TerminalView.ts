import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useApp } from '../store'

export interface TerminalIo {
  write: (data: string) => void
  resize: (cols: number, rows: number) => void
  /** Sent for Shift+Enter, where the program tells it from Enter. */
  shiftEnter?: string
  /** Sent for a paste without text: the program may fetch an image itself. */
  emptyPaste?: string
}

/**
 * A terminal kept outside React: closing its window or moving it between places
 * must not lose what is on it, or stop what runs in it.
 */
export class TerminalView {
  readonly element = document.createElement('div')
  protected readonly terminal: Terminal
  private readonly fit = new FitAddon()
  private webgl: WebglAddon | null = null
  private opened = false
  private selecting = false
  private readonly unsubscribe: () => void

  constructor(private readonly io: TerminalIo) {
    this.element.className = 'terminal__screen'
    const build = Number(window.canvas?.systemVersion?.split('.')[2])
    this.terminal = new Terminal({
      fontFamily: '"Adwaita Mono", ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      // Keeps colours meant for dark terminals readable on the light theme too.
      minimumContrastRatio: 4.5,
      windowsPty: window.canvas?.platform === 'win32' ? { backend: 'conpty', buildNumber: build || undefined } : undefined,
      theme: this.theme(),
    })
    this.terminal.loadAddon(this.fit)
    this.terminal.onData(io.write)
    this.terminal.onResize(({ cols, rows }) => io.resize(cols, rows))
    this.terminal.attachCustomKeyEventHandler((event) => this.onKey(event))
    this.element.addEventListener('focusin', () => window.canvas?.claude.setFocused(true))
    this.element.addEventListener('focusout', () => window.canvas?.claude.setFocused(false))
    if (io.emptyPaste) {
      this.element.addEventListener(
        'paste',
        (event) => {
          if (!event.clipboardData?.getData('text/plain')) io.write(io.emptyPaste!)
        },
        true,
      )
    }
    this.unsubscribe = useApp.subscribe((s, prev) => {
      // The attribute carrying the new colours is written by a layout effect.
      if (s.theme !== prev.theme) requestAnimationFrame(() => (this.terminal.options.theme = this.theme()))
    })
    for (const type of ['mousedown', 'mousemove', 'mouseup', 'wheel'] as const) {
      window.addEventListener(type, this.undoZoom, { capture: true, passive: true })
    }
  }

  get cols(): number {
    return this.terminal.cols
  }

  get rows(): number {
    return this.terminal.rows
  }

  /**
   * The terminal works out the cell under the pointer as if it was not scaled.
   * On the canvas it is, so the pointer is moved to where it would be then.
   */
  private readonly undoZoom = (event: MouseEvent): void => {
    if (event.type === 'mousedown') this.selecting = this.element.contains(event.target as Node)
    const inside = this.selecting || (event.target instanceof Node && this.element.contains(event.target))
    if (event.type === 'mouseup') this.selecting = false
    const screen = inside ? this.element.querySelector<HTMLElement>('.xterm-screen') : null
    if (!screen?.offsetWidth) return
    const rect = screen.getBoundingClientRect()
    const scale = rect.width / screen.offsetWidth
    if (Math.abs(scale - 1) < 0.001) return
    const { clientX, clientY } = event
    Object.defineProperties(event, {
      clientX: { value: rect.left + (clientX - rect.left) / scale },
      clientY: { value: rect.top + (clientY - rect.top) / scale },
    })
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
    if (event.key === 'Enter' && event.shiftKey && this.io.shiftEnter) {
      if (event.type === 'keydown') this.io.write(this.io.shiftEnter)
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

  /**
   * Show it in `host`. On the canvas the browser draws the text, which stays
   * sharp when zoomed; on the screen the GPU does, which is faster.
   */
  mount(host: HTMLElement, onCanvas: boolean): () => void {
    host.appendChild(this.element)
    if (!this.opened) {
      this.opened = true
      this.terminal.open(this.element)
    }
    if (!onCanvas) {
      try {
        const webgl = new WebglAddon()
        webgl.onContextLoss(() => this.dropWebgl())
        this.terminal.loadAddon(webgl)
        this.webgl = webgl
      } catch {
        // The browser draws it here too, then.
      }
    }
    const resize = new ResizeObserver(() => this.fit.fit())
    resize.observe(host)
    this.fit.fit()
    return () => {
      resize.disconnect()
      this.dropWebgl()
      this.element.remove()
      window.canvas?.claude.setFocused(false)
    }
  }

  private dropWebgl(): void {
    this.webgl?.dispose()
    this.webgl = null
  }

  print(data: string, drawn?: () => void): void {
    this.terminal.write(data, drawn)
  }

  reset(): void {
    this.terminal.reset()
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
    else if (this.io.emptyPaste) this.io.write(this.io.emptyPaste)
  }

  dispose(): void {
    this.unsubscribe()
    for (const type of ['mousedown', 'mousemove', 'mouseup', 'wheel'] as const) {
      window.removeEventListener(type, this.undoZoom, { capture: true })
    }
    this.terminal.dispose()
    this.element.remove()
  }
}
