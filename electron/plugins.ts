import { createHash } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { clone, runGit, type GitAccess } from './git'
import { pluginId, readManifest, type InstalledPlugin } from '../src/plugins/manifest'
import CLIENT_JS from '../src/plugins/client/canvascode.js?raw'
import CLIENT_CSS from '../src/plugins/client/canvascode.css?raw'
import CLIENT_TYPES from '../src/plugins/client/canvascode.d.ts?raw'
import GUIDE from '../docs/plugins.md?raw'

const EXAMPLES: Record<string, string> = import.meta.glob('../examples/plugins/*/*', {
  query: '?raw', import: 'default', eager: true,
})

const SETTLE_MS = 150
const MOST_FILES = 1000
const MAX_LOG = 100_000
/** Files of a plugin that go along with the first message to Claude. */
const MOST_SENT = 10
const MAX_SENT = 20_000

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
}

const BACKGROUND = (main: string) =>
  `<!doctype html><meta charset="utf-8"><script type="module" src="/canvascode.js"></script><script type="module" src="/${main}"></script>`

/** What a plugin for the window and one for the board look like. The Markdown parser itself teaches nothing here. */
const SHOWN = ['todo-finder/', 'markdown-preview/'].flatMap((folder) =>
  Object.entries(EXAMPLES).filter(([file]) => file.includes(`/${folder}`) && !file.endsWith('/markdown.js')),
)

/**
 * All that is needed to write a plugin, in one file. It goes along with the first
 * message to Claude, so nothing has to be looked up, here or in the app's own code.
 */
function writeBrief(title: string, request: string | null): string {
  const block = (name: string, text: string) => `### ${name}\n\n~~~~\n${text.trim()}\n~~~~\n`
  // How to start one and how to share one are for people.
  const guide = GUIDE.split(/^(?=## )/m).slice(1).filter((part) => !/^## (Start|Sharing)/.test(part)).join('')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Links lead to files that are not here.
  return [
    `# Writing the CanvasCode plugin “${title}”\n`,
    `CanvasCode is a desktop app that shows the files of a folder as cards with code editors on a canvas. This folder
is one plugin for it. Everything a plugin can do is in this file, which the app wrote for its own version. CanvasCode's source
code is not here and not needed: do not search for it, for documentation, or outside this folder.\n`,
    `## How to work

- Write and change files with your tools for files (Write, Edit, Read), never with shell commands. Saving a file here needs no
  approval, but each command stops to ask the user, who wants to go on with other work. No command is needed for a plugin, checks included.
- Plain JavaScript modules, HTML and CSS: no build step, no packages to install, no Git needed.
- Keep \`id\` in plugin.json, and give it a \`description\` that says what the plugin does. Leave out \`main\` or \`panel\`, and delete
  its files, when the plugin does not need it.
- The plugin is on while you work, and reloads by itself after each save. Write files that others import first.
- You cannot see its window. When done, read \`.canvascode/log.txt\` if it exists: errors and \`console.error\` of the plugin go there, with the time.
  No such file means no errors so far.
- If the request needs something a plugin cannot do, say so and offer what comes closest.
- End with one or two sentences on how to use the plugin, and name any new permission or site: it waits until the user agrees to it
  on the plugin's card.
- Do not change anything in \`.canvascode\`.\n`,
    guide,
    `## canvascode.d.ts: everything \`/canvascode.js\` offers\n\n~~~~ts\n${CLIENT_TYPES.trim()}\n~~~~\n`,
    `## canvascode.css: the looks that come with it\n\n~~~~css\n${CLIENT_CSS.trim()}\n~~~~\n`,
    '## Two plugins that work\n',
    ...SHOWN.map(([file, text]) => block(file.split('/').slice(-2).join('/'), text)),
    '## What the user asked for\n',
    request
      ? `${request}\n\nIf the plugin already does this, ask the user what to change instead.\n`
      : 'Nothing yet. Say in a sentence what the plugin does now, and ask the user what to change.\n',
  ].join('\n')
}

/** Files the app makes for whoever writes a plugin, Claude included. Not part of the plugin. */
const HELP_FOLDER = '.canvascode'

const hidden = (name: string) => name.startsWith('.') || name === 'node_modules'

export class Plugins {
  private list: InstalledPlugin[] = []
  private readonly watchers = new Map<string, FSWatcher>()
  private timer: NodeJS.Timeout | undefined
  private scanning: Promise<void> | null = null
  private again = false

  constructor(
    readonly root: string,
    private readonly onChange: (plugins: InstalledPlugin[]) => void,
  ) {}

  async start(): Promise<InstalledPlugin[]> {
    await fs.mkdir(this.root, { recursive: true })
    await this.rescan()
    return this.list
  }

  /** One scan at a time; asked for during one, another follows. */
  private async rescan(): Promise<void> {
    if (this.scanning) {
      this.again = true
      return this.scanning
    }
    this.scanning = (async () => {
      do {
        this.again = false
        await this.scan()
      } while (this.again)
    })().finally(() => (this.scanning = null))
    return this.scanning
  }

  private async scan(): Promise<void> {
    const dirs = new Set([this.root])
    const found: InstalledPlugin[] = []
    for (const entry of await fs.readdir(this.root, { withFileTypes: true }).catch(() => [])) {
      if (hidden(entry.name)) continue
      const folder = path.join(this.root, entry.name)
      // A link is fine too: that is how one plugin is worked on somewhere else.
      if (!(await fs.stat(folder).catch(() => null))?.isDirectory()) continue
      const revision = await this.fingerprint(folder, dirs)
      const text = await fs.readFile(path.join(folder, 'plugin.json'), 'utf8').catch(() => null)
      const plugin = readManifest(entry.name, text)
      const git = !!(await fs.stat(path.join(folder, '.git')).catch(() => null))
      found.push({ ...plugin, revision, git })
    }
    for (const [dir, watcher] of this.watchers) {
      if (dirs.has(dir)) continue
      watcher.close()
      this.watchers.delete(dir)
    }
    for (const dir of dirs) this.watchDir(dir)
    const before = JSON.stringify(this.list)
    this.list = found.sort((a, b) => a.name.localeCompare(b.name))
    if (JSON.stringify(this.list) !== before) this.onChange(this.list)
  }

  /** Changes whenever a file of the plugin does. Collects the folders to watch on the way. */
  private async fingerprint(folder: string, dirs: Set<string>): Promise<string> {
    const hash = createHash('sha1')
    const queue = [folder]
    let files = 0
    for (let dir = queue.shift(); dir && files < MOST_FILES; dir = queue.shift()) {
      dirs.add(dir)
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (hidden(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) queue.push(full)
        else {
          files++
          const stat = await fs.stat(full).catch(() => null)
          if (stat) hash.update(`${full}\0${stat.mtimeMs}\0${stat.size}\n`)
        }
      }
    }
    return hash.digest('hex').slice(0, 12)
  }

  private watchDir(dir: string): void {
    if (this.watchers.has(dir)) return
    try {
      const watcher = watch(dir, { persistent: false }, (_event, name) => {
        // The log and the help files change without the plugin changing.
        if (name && hidden(name.toString())) return
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.rescan(), SETTLE_MS)
      })
      watcher.on('error', () => {
        watcher.close()
        this.watchers.delete(dir)
      })
      this.watchers.set(dir, watcher)
    } catch {
      // Gone again already.
    }
  }

  /** Folder of an installed plugin. Ids come from the page, so they are looked up. */
  folder(id: unknown): string {
    if (!this.list.some((p) => p.id === id)) throw new Error('This plugin is not installed.')
    return path.join(this.root, id as string)
  }

  // --- Serving: plugin://<id>/<file> ------------------------------------------

  async serve(url: URL): Promise<Response> {
    const plugin = this.list.find((p) => p.id === url.hostname && !p.problem)
    if (!plugin) return new Response('no such plugin', { status: 404 })
    const sites = plugin.network.map((site) => (site === '*' ? 'https: wss:' : site)).join(' ')
    const headers = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
        "style-src 'self' 'unsafe-inline'",
        `img-src 'self' data: blob: ${sites}`,
        `media-src 'self' data: blob: ${sites}`,
        "font-src 'self' data:",
        `connect-src 'self' data: blob: ${sites}`,
        "worker-src 'self' blob:",
        "frame-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
      ].join('; '),
    }
    const answer = (body: BodyInit, extension: string) =>
      new Response(body, { headers: { ...headers, 'Content-Type': `${TYPES[extension] ?? 'application/octet-stream'}; charset=utf-8` } })

    if (url.pathname === '/canvascode.js') return answer(CLIENT_JS, '.js')
    if (url.pathname === '/canvascode.css') return answer(CLIENT_CSS, '.css')
    if (url.pathname === '/__background') return answer(BACKGROUND(plugin.main ?? ''), '.html')
    try {
      const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean)
      if (parts.some((part) => hidden(part) || part.includes('\\') || part.includes('\0'))) throw new Error()
      const base = await fs.realpath(path.join(this.root, plugin.id))
      const full = await fs.realpath(path.join(base, ...parts))
      // After links are followed, so one cannot lead to a file outside.
      const relative = path.relative(base, full)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error()
      return answer(new Uint8Array(await fs.readFile(full)), path.extname(full).toLowerCase())
    } catch {
      return new Response('not found', { status: 404, headers })
    }
  }

  // --- Adding and removing ----------------------------------------------------

  readonly examples = Object.entries(EXAMPLES)
    .filter(([file]) => file.endsWith('/plugin.json'))
    .map(([file, text]) => readManifest(file.split('/').at(-2)!, text))

  private async add(id: string, files: Record<string, string>): Promise<string> {
    const folder = path.join(this.root, id)
    await fs.mkdir(folder)
    for (const [name, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(folder, name)), { recursive: true })
      await fs.writeFile(path.join(folder, name), text)
    }
    await this.rescan()
    return id
  }

  async addExample(id: string): Promise<string> {
    if (!this.examples.some((p) => p.id === id)) throw new Error('There is no such example.')
    await this.mustBeFree(id)
    const files = Object.entries(EXAMPLES).filter(([file]) => file.split('/').at(-2) === id)
    return this.add(id, Object.fromEntries(files.map(([file, text]) => [file.split('/').at(-1)!, text])))
  }

  /** A new plugin that already works, for the user or Claude to go on from. */
  async create(name: string, request: string): Promise<string> {
    const title = name.trim().slice(0, 60)
    const base = pluginId(title)
    let id = base
    for (let n = 2; await this.exists(id); n++) id = `${base}-${n}`
    const manifest = {
      id, name: title, version: '0.1.0', description: request.trim().split('\n')[0].slice(0, 200) || 'A new plugin.',
      api: 1, main: 'main.js', panel: 'panel.html', permissions: ['files:read'],
    }
    await this.add(id, {
      'plugin.json': `${JSON.stringify(manifest, null, 2)}\n`,
      'main.js': `import { canvas } from '/canvascode.js'\n\n// Runs while the plugin is on. Adds an entry to the Plugins menu.\ncanvas.commands.add({\n  id: 'open',\n  title: ${JSON.stringify(title)},\n  run: () => canvas.panel.open(),\n})\n`,
      'panel.html': `<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8" />\n    <link rel="stylesheet" href="/canvascode.css" />\n    <script type="module" src="panel.js"></script>\n  </head>\n  <body>\n    <main id="app">Nothing selected.</main>\n  </body>\n</html>\n`,
      'panel.js': `import { canvas } from '/canvascode.js'\n\nconst app = document.getElementById('app')\n\nasync function show() {\n  const [path] = await canvas.board.selection()\n  app.textContent = path ? \`Selected: \${path}\` : 'Select a file on the canvas.'\n}\n\ncanvas.on('selection', show)\nshow()\n`,
      ...(request.trim() ? { [`${HELP_FOLDER}/REQUEST.md`]: `# ${title}\n\n${request.trim()}\n` } : {}),
    })
    await this.writeHelp(id)
    return id
  }

  /** The guide of this version of the app, and the same with all the rest Claude needs. */
  async writeHelp(id: string): Promise<string> {
    const folder = this.folder(id)
    const title = this.list.find((p) => p.id === id)!.name
    const help = path.join(folder, HELP_FOLDER)
    await fs.mkdir(help, { recursive: true })
    await fs.writeFile(path.join(help, 'GUIDE.md'), GUIDE)
    await fs.writeFile(path.join(help, 'canvascode.d.ts'), CLIENT_TYPES)
    const request = await fs.readFile(path.join(help, 'REQUEST.md'), 'utf8').catch(() => '')
    await fs.writeFile(path.join(help, 'BRIEF.md'), writeBrief(title, request.replace(/^# .*\n/, '').trim() || null))
    // Keeps these out of the plugin's own repository.
    await fs.writeFile(path.join(help, '.gitignore'), '*\n')
    return folder
  }

  /** The first message to Claude. Files named with @ are sent along with it. */
  async task(id: string): Promise<string> {
    const folder = await this.writeHelp(id)
    const files: string[] = []
    for (const name of (await fs.readdir(folder)).sort()) {
      // The message is part of a command line.
      if (files.length === MOST_SENT || !/^[\w-][\w.-]*\.(json|js|mjs|html|css)$/.test(name)) continue
      const stat = await fs.lstat(path.join(folder, name))
      if (stat.isFile() && stat.size <= MAX_SENT) files.push(`@${name}`)
    }
    return (
      `Work on this CanvasCode plugin as @${HELP_FOLDER}/BRIEF.md says. It has the request, the whole API and examples, so there is nothing to look up. ` +
      `The files so far: ${files.join(' ')}`
    )
  }

  async install(address: string, access: GitAccess, onProgress: (line: string) => void): Promise<string> {
    // Next to the plugins, so that moving it into place is a rename.
    const temporary = await fs.mkdtemp(path.join(this.root, '.install-'))
    try {
      return await this.adopt(await clone(address, temporary, access, onProgress))
    } finally {
      await fs.rm(temporary, { recursive: true, force: true })
    }
  }

  async installFrom(folder: string): Promise<string> {
    const temporary = await fs.mkdtemp(path.join(this.root, '.install-'))
    try {
      const copy = path.join(temporary, 'plugin')
      await fs.cp(folder, copy, {
        recursive: true,
        filter: (source) => !/[\\/](node_modules|\.git|\.canvascode|\.log)$/.test(source),
      })
      return await this.adopt(copy)
    } finally {
      await fs.rm(temporary, { recursive: true, force: true })
    }
  }

  /** Give a downloaded plugin its place, once it turns out to be one. */
  private async adopt(folder: string): Promise<string> {
    const text = await fs.readFile(path.join(folder, 'plugin.json'), 'utf8').catch(() => null)
    if (text === null) throw new Error('This is not a CanvasCode plugin: it has no plugin.json at the top.')
    let id: string
    try {
      id = String((JSON.parse(text) as { id?: unknown }).id)
    } catch {
      throw new Error('The plugin.json of this plugin cannot be read.')
    }
    const { problem } = readManifest(id, text)
    if (problem) throw new Error(`This plugin cannot be used: ${problem}`)
    await this.mustBeFree(id)
    await fs.rename(folder, path.join(this.root, id))
    await this.rescan()
    return id
  }

  private exists = async (id: string) => !!(await fs.lstat(path.join(this.root, id)).catch(() => null))

  private async mustBeFree(id: string): Promise<void> {
    if (await this.exists(id)) throw new Error(`A plugin named “${id}” is installed already. Remove it first.`)
  }

  /** Get the newest version. Returns its number, or null when there was nothing new. */
  async update(id: string, access: GitAccess): Promise<string | null> {
    const cwd = this.folder(id)
    const head = async () => (await runGit(['rev-parse', 'HEAD'], { cwd })).toString('utf8').trim()
    const before = await head()
    await runGit(['pull', '--ff-only', '--no-recurse-submodules'], { cwd, access, env: { GIT_ALLOW_PROTOCOL: 'https:ssh' } })
    if ((await head()) === before) return null
    await this.rescan()
    return this.list.find((p) => p.id === id)?.version ?? ''
  }

  async removed(): Promise<void> {
    await this.rescan()
  }

  /** What went wrong in a plugin, kept in its folder for whoever is working on it. */
  async log(id: string, line: string): Promise<void> {
    const file = path.join(this.folder(id), HELP_FOLDER, 'log.txt')
    // Only while someone works on it: others have no such folder.
    const stat = await fs.stat(path.dirname(file)).catch(() => null)
    if (!stat) return
    const size = (await fs.stat(file).catch(() => null))?.size ?? 0
    const text = `${new Date().toISOString()} ${line.slice(0, 2000)}\n`
    await (size > MAX_LOG ? fs.writeFile(file, text) : fs.appendFile(file, text))
  }
}
