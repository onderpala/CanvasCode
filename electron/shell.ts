import os from 'node:os'
import path from 'node:path'
import { spawn, type IPty } from 'node-pty'
import { withoutParentSession } from './claude'

export interface ShellOptions {
  /** A program to run instead of the user's shell, under this name. */
  program?: { file: string; args: string[] | string; name: string }
  cwd: string
  cols: number
  rows: number
  onData: (data: string) => void
  onExit: (code: number) => void
}

/** Output is sent in batches this far apart; a busy command writes thousands of times a second. */
const BATCH_MS = 6
/** Text the page has not drawn yet before the command is made to wait, and when it goes on. */
const PAUSE_AT = 1_000_000
const RESUME_AT = 200_000

const shellPath = () =>
  process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')

/** The user's own shell, in a terminal. */
export class ShellSession {
  private readonly shell = shellPath()
  private readonly terminal: IPty
  private closed = false
  private batch = ''
  private timer: NodeJS.Timeout | undefined
  private pending = 0
  private paused = false

  constructor(private readonly options: ShellOptions) {
    const { program } = options
    this.terminal = spawn(program?.file ?? this.shell, program?.args ?? (process.platform === 'darwin' ? ['-l'] : []), {
      name: 'xterm-256color',
      cwd: options.cwd,
      cols: options.cols,
      rows: options.rows,
      env: { ...withoutParentSession(), COLORTERM: 'truecolor', TERM_PROGRAM: 'CanvasCode' },
    })
    this.terminal.onData((data) => {
      if (this.closed) return
      this.batch += data
      this.timer ??= setTimeout(() => this.flush(), BATCH_MS)
    })
    this.terminal.onExit(({ exitCode }) => {
      if (this.closed) return
      this.flush()
      this.closed = true
      options.onExit(exitCode)
    })
  }

  private flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    const { batch } = this
    if (!batch) return
    this.batch = ''
    this.pending += batch.length
    if (!this.paused && this.pending > PAUSE_AT) {
      this.paused = true
      this.terminal.pause()
    }
    this.options.onData(batch)
  }

  /** The page has drawn this much. */
  drawn(length: number): void {
    this.pending = Math.max(0, this.pending - length)
    if (this.closed || !this.paused || this.pending > RESUME_AT) return
    this.paused = false
    this.terminal.resume()
  }

  /** The command running in it, or null at the prompt. Windows cannot tell. */
  get running(): string | null {
    if (!this.closed && this.options.program) return this.options.program.name
    if (this.closed || process.platform === 'win32') return null
    const name = path.basename(this.terminal.process).replace(/^-/, '')
    return !name || name === path.basename(this.shell) ? null : name
  }

  write(data: string): void {
    if (!this.closed) this.terminal.write(data)
  }

  resize(cols: number, rows: number): void {
    if (!this.closed) this.terminal.resize(cols, rows)
  }

  stop(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    this.terminal.kill()
  }
}

export const homeFolder = () => os.homedir()
