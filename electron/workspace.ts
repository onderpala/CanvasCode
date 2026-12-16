import { execFile } from 'node:child_process'
import { watch, type FSWatcher, type Stats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { noiseInName } from '../src/ignore/noise'

const run = promisify(execFile)

const EXTENSIONS = new Map<string, string>([
  ['.ts', 'typescript'],
  ['.tsx', 'typescript'],
  ['.js', 'javascript'],
  ['.jsx', 'javascript'],
  ['.json', 'json'],
  ['.css', 'css'],
  ['.html', 'html'],
  ['.md', 'markdown'],
  ['.py', 'python'],
  ['.rs', 'rust'],
  ['.go', 'go'],
])

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-electron', 'build', 'out', '.next'])
export const MAX_FILES = 2000
const MAX_BYTES = 400_000
/** Stop counting here, so opening a home directory does not crawl the whole disk. */
const MAX_LISTED = 50_000
const READ_CONCURRENCY = 32
const GIT_BATCH = 80
/** Quiet time before a burst of disk events (a checkout, a build) is processed. */
const SETTLE_MS = 80

export interface LoadedFile {
  path: string
  /** '/'-separated, starting with the opened folder's name. */
  folder: string
  name: string
  language: string
  content: string
  /** Version of the file on disk this content came from. */
  mtimeMs: number
}

export interface OpenedFolder {
  name: string
  /** Full path. */
  root: string
  files: LoadedFile[]
  /** Source files found, including the ones left out. */
  total: number
  tooLarge: number
  unreadable: number
  watching: boolean
}

export interface WorkspaceChanges {
  changed: LoadedFile[]
  removed: string[]
}

type ReadResult = LoadedFile | 'too-large' | 'unreadable' | 'missing'

/** Files inside `dir` as '/'-separated relative paths, shallowest first. */
interface Listing {
  files: string[]
  git: boolean
}

function isWanted(relative: string): boolean {
  if (!EXTENSIONS.has(path.extname(relative).toLowerCase())) return false
  return relative.split('/').every((part) => !part.startsWith('.') && !SKIP_DIRS.has(part))
}

/**
 * `core.fsmonitor` is switched off because a repository's own config can name a
 * program there, and merely opening a folder must not run code from it.
 */
async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', '-C', cwd, ...args], {
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

async function list(root: string): Promise<Listing> {
  let files: string[] = []
  let usedGit = false
  try {
    const out = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    files = [...new Set(out.split('\0'))].filter(isWanted)
    usedGit = true
  } catch {
    // No git, or not a repository.
  }
  // Also when git lists nothing: the folder may itself be ignored by a parent repository.
  if (files.length === 0) {
    usedGit = false
    files = await walk(root)
  }
  const depth = (file: string) => file.split('/').length
  files.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b, undefined, { numeric: true }))
  // Not all will fit: generated files and the like make room for the others.
  if (files.length > MAX_FILES) {
    const noise = new Set(files.filter((file) => noiseInName(file)))
    files = [...files.filter((file) => !noise.has(file)), ...noise]
  }
  return { files, git: usedGit }
}

/** Breadth first, so a cut-off keeps the top of the tree. */
async function walk(root: string): Promise<string[]> {
  const found: string[] = []
  const queue = ['']
  for (let dir = queue.shift(); dir !== undefined; dir = queue.shift()) {
    if (found.length >= MAX_LISTED) break
    let entries
    try {
      entries = await fs.readdir(path.join(root, dir), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) queue.push(relative)
      } else if (entry.isFile() && isWanted(relative)) {
        found.push(relative)
      }
    }
  }
  return found
}

/** Null unless the bytes are valid UTF-8 text: saving anything else would corrupt it. */
function decode(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker))
  return results
}

export class Workspace {
  /** Files on the board, and the version of each we last reported. */
  private readonly known = new Map<string, { mtimeMs: number; size: number }>()
  /** Everything ever on the board. Only these may be written. */
  private readonly writable = new Set<string>()
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly pending = new Set<string>()
  private timer: NodeJS.Timeout | undefined
  private flushing = false
  private loaded = false
  private closed = false
  private usesGit = false

  private constructor(
    readonly root: string,
    private readonly onChanges: (changes: WorkspaceChanges) => void,
  ) {}

  static async open(
    root: string,
    onChanges: (changes: WorkspaceChanges) => void,
  ): Promise<{ workspace: Workspace; opened: OpenedFolder }> {
    const workspace = new Workspace(root, onChanges)
    return { workspace, opened: await workspace.load() }
  }

  private get name(): string {
    // basename is empty when the filesystem root itself is opened.
    return path.basename(this.root) || 'root'
  }

  private async load(): Promise<OpenedFolder> {
    const listing = await list(this.root)
    this.usesGit = listing.git
    // Watch before reading, so an edit made in between is not missed.
    const watching = this.startWatching(listing.files)

    const opened: OpenedFolder = {
      name: this.name,
      root: this.root,
      files: [],
      total: listing.files.length,
      tooLarge: 0,
      unreadable: 0,
      watching,
    }
    for (let at = 0; at < listing.files.length && opened.files.length < MAX_FILES; ) {
      const batch = listing.files.slice(at, at + MAX_FILES - opened.files.length)
      at += batch.length
      for (const result of await mapLimit(batch, (relative) => this.read(relative))) {
        if (result === 'too-large') opened.tooLarge++
        else if (result === 'unreadable') opened.unreadable++
        else if (result === 'missing') opened.total--
        else opened.files.push(result)
      }
    }
    this.loaded = true
    if (this.pending.size > 0) this.scheduleFlush()
    return opened
  }

  /** A path from outside, spelled the way the board spells it. */
  match(full: string): string {
    if (this.known.has(full) || process.platform === 'linux') return full
    const lower = full.toLowerCase()
    return [...this.known.keys()].find((file) => file.toLowerCase() === lower) ?? full
  }

  relative(full: string): string {
    return path.relative(this.root, full).split(path.sep).join('/')
  }

  private async read(relative: string): Promise<ReadResult> {
    const full = path.join(this.root, relative)
    try {
      // lstat: a link could point outside the folder, and saving would follow it.
      const stat = await fs.lstat(full)
      if (!stat.isFile()) return 'missing'
      if (stat.size > MAX_BYTES) return 'too-large'
      const content = decode(await fs.readFile(full))
      if (content === null) return 'unreadable'
      this.remember(full, stat)
      const parent = path.posix.dirname(relative)
      return {
        path: full,
        folder: parent === '.' ? this.name : `${this.name}/${parent}`,
        name: path.posix.basename(relative),
        language: EXTENSIONS.get(path.extname(relative).toLowerCase()) ?? 'plaintext',
        content,
        mtimeMs: stat.mtimeMs,
      }
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'
    }
  }

  private remember(full: string, stat: Stats): void {
    this.known.set(full, { mtimeMs: stat.mtimeMs, size: stat.size })
    this.writable.add(full)
  }

  // --- Watching -------------------------------------------------------------

  private startWatching(files: string[]): boolean {
    if (process.platform !== 'linux') return this.watchDir(this.root, true)
    // Recursive watching on Linux would also cover node_modules and friends,
    // one inotify watch per directory. Watch only directories that matter.
    const dirs = new Set([''])
    for (const file of files) {
      for (let dir = path.posix.dirname(file); dir !== '.'; dir = path.posix.dirname(dir)) {
        if (dirs.has(dir)) break
        dirs.add(dir)
      }
    }
    return [...dirs].every((dir) => this.watchDir(path.join(this.root, dir), false))
  }

  private watchDir(dir: string, recursive: boolean): boolean {
    if (this.watchers.has(dir)) return true
    try {
      const watcher = watch(dir, { recursive }, (_event, filename) => {
        if (filename) this.enqueue(path.join(dir, filename))
        // No name means events were dropped: check everything we know about.
        else for (const full of this.known.keys()) this.enqueue(full)
      })
      const stop = () => {
        watcher.close()
        this.watchers.delete(dir)
      }
      watcher.on('error', stop)
      this.watchers.set(dir, watcher)
      return true
    } catch {
      return false
    }
  }

  private enqueue(full: string): void {
    const parts = this.relative(full).split('/')
    if (parts.some((part) => part.startsWith('.') || SKIP_DIRS.has(part))) return
    this.pending.add(full)
    if (this.loaded) this.scheduleFlush()
  }

  private scheduleFlush(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SETTLE_MS)
  }

  private async flush(): Promise<void> {
    if (this.flushing || this.closed) return
    this.flushing = true
    try {
      const changes: WorkspaceChanges = { changed: [], removed: [] }
      const fresh: string[] = []
      const batch = [...this.pending]
      this.pending.clear()

      for (const full of batch) {
        const stat = await fs.lstat(full).catch(() => null)
        if (!stat) {
          this.watchers.get(full)?.close()
          this.watchers.delete(full)
          for (const known of [...this.known.keys()]) {
            if (known !== full && !known.startsWith(full + path.sep)) continue
            this.known.delete(known)
            changes.removed.push(known)
          }
        } else if (stat.isDirectory()) {
          // A directory that is new to us, by creation or rename: look inside, as
          // its files may predate the watch, or never be reported one by one.
          if (process.platform === 'linux') {
            if (this.watchers.has(full)) continue
            this.watchDir(full, false)
          } else if ([...this.known.keys()].some((file) => file.startsWith(full + path.sep))) {
            continue
          }
          for (const name of await fs.readdir(full).catch(() => [])) this.enqueue(path.join(full, name))
        } else if (isWanted(this.relative(full))) {
          const known = this.known.get(full)
          if (!known) fresh.push(full)
          else if (known.mtimeMs !== stat.mtimeMs || known.size !== stat.size) {
            const result = await this.read(this.relative(full))
            if (typeof result === 'object') changes.changed.push(result)
          }
        }
      }

      for (const full of await this.withoutIgnored(fresh)) {
        if (this.known.size >= MAX_FILES) break
        const result = await this.read(this.relative(full))
        if (typeof result === 'object') changes.changed.push(result)
      }
      if (!this.closed && changes.changed.length + changes.removed.length > 0) this.onChanges(changes)
    } finally {
      this.flushing = false
      if (this.pending.size > 0 && !this.closed) this.scheduleFlush()
    }
  }

  private async withoutIgnored(files: string[]): Promise<string[]> {
    if (files.length === 0 || !this.usesGit) return files
    try {
      const visible = new Set<string>()
      // In batches: Windows limits a command line to 32,767 characters.
      for (let at = 0; at < files.length; at += GIT_BATCH) {
        const out = await git(this.root, [
          '--literal-pathspecs', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
          ...files.slice(at, at + GIT_BATCH).map((full) => this.relative(full)),
        ])
        for (const file of out.split('\0')) visible.add(file)
      }
      return files.filter((full) => visible.has(this.relative(full)))
    } catch {
      return files
    }
  }

  // --- Saving ---------------------------------------------------------------

  /** Full path of a folder on the board ('name/src/ui'), or null if it is not in this one. */
  folderPath(folder: string): string | null {
    const [name, ...rest] = folder.split('/')
    if (name !== this.name || rest.some((part) => !part || part === '..' || part.includes('\\'))) return null
    return path.join(this.root, ...rest)
  }

  canWrite(full: string): boolean {
    return this.writable.has(full)
  }

  /** Whether the file is no longer the version the editor started from. */
  async changedSince(full: string, mtimeMs: number): Promise<boolean> {
    const stat = await fs.lstat(full).catch(() => null)
    return stat !== null && stat.mtimeMs !== mtimeMs
  }

  async write(full: string, content: string): Promise<number> {
    const before = await fs.lstat(full).catch(() => null)
    if (before && !before.isFile()) throw new Error('This is no longer a regular file.')
    await fs.writeFile(full, content, 'utf8')
    const stat = await fs.lstat(full)
    this.remember(full, stat)
    return stat.mtimeMs
  }

  /** Put back an earlier version. The change is then reported like any other. */
  async restore(full: string, content: string): Promise<void> {
    const before = await fs.lstat(full).catch(() => null)
    if (before && !before.isFile()) throw new Error('This is no longer a regular file.')
    await fs.mkdir(path.dirname(full), { recursive: true })
    await fs.writeFile(full, content, 'utf8')
  }

  async reload(full: string): Promise<LoadedFile | null> {
    const result = await this.read(this.relative(full))
    return typeof result === 'object' ? result : null
  }

  close(): void {
    this.closed = true
    clearTimeout(this.timer)
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }
}
