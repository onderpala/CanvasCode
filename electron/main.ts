import { app, BrowserWindow, ipcMain, dialog, protocol, net, session, shell, Menu, webContents } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { leaveAppImage } from './appimage'
import { ClaudeSession, commandLine, describeBoard, findClaude, sortFiles, suggestMessage } from './claude'
import { clone, cloneName, Repository, runGit, type GitStatus } from './git'
import { GitHub } from './github'
import { Plugins } from './plugins'
import { BROWSER_PARTITION, guardPreview } from './preview'
import { findSignIns, readSignIns } from './signins'
import { devtoolsAddress, inspectAt } from './devtools'
import { applySync, backupFolder, planSync, SYNC_REPO } from './sync'
import { homeFolder, ShellSession } from './shell'
import { MAX_FILES, Workspace, type Entry, type LoadedFile, type OpenedFolder } from './workspace'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
leaveAppImage(process.env)

const DEV_URL = process.env.VITE_DEV_SERVER_URL
const RENDERER_DIR = path.join(__dirname, '../dist')

// Monaco spawns web workers. Chromium refuses to load workers over file://,
// so production builds are served from a custom scheme instead of loadFile().
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'plugin', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

let workspace: Workspace | null = null
/** Files with unsaved edits, as last reported by the page. */
let unsaved = 0
let claude: ClaudeSession | null = null
/** What Claude hears about the board, as last reported by the page. */
let board = { selected: [] as string[], unsaved: [] as string[], element: null as string | null }
/** Open terminals, by the number the page gave them. */
const shells = new Map<number, ShellSession>()

/** Told apart, as starting one can take a moment in which all are ended. */
let shellGeneration = 0

function stopShells(): void {
  for (const shell of shells.values()) shell.stop()
  shells.clear()
  shellGeneration++
}

const runningCommands = () => [...shells.values()].flatMap((shell) => shell.running ?? [])

async function confirmStopCommands(win: BrowserWindow, names: string[]): Promise<boolean> {
  if (names.length === 0) return true
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: names.length === 1 ? `${names[0]} is still running in a terminal.` : `${names.length} commands are still running in terminals.`,
    detail: names.length === 1 ? 'It will be stopped if you continue.' : `${names.join(', ')} will be stopped if you continue.`,
    buttons: ['Stop', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  })
  return response === 0
}

function stopClaude(): void {
  claude?.stop()
  claude = null
}

function senderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) throw new Error('No window for this request')
  return win
}

const files = (n: number) => (n === 1 ? '1 file has' : `${n} files have`)

/** True when Claude is not in the middle of something, or may be stopped. */
async function confirmStopClaude(win: BrowserWindow): Promise<boolean> {
  if (!claude?.busy) return true
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: 'Claude is still working.',
    detail: 'It will be stopped if you continue. The conversation can be continued later.',
    buttons: ['Stop Claude', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  })
  return response === 0
}

/** True when it is fine to drop the current board. */
async function confirmDiscard(win: BrowserWindow): Promise<boolean> {
  if (!(await confirmStopClaude(win))) return false
  if (!(await confirmStopCommands(win, runningCommands()))) return false
  if (unsaved === 0) return true
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: `${files(unsaved)} unsaved changes.`,
    detail: 'They will be lost if you continue.',
    buttons: ['Discard changes', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  })
  return response === 0
}

ipcMain.on('workspace:unsaved', (_event, count: number) => {
  unsaved = Number(count) || 0
})

ipcMain.handle('workspace:open', async (event): Promise<OpenedFolder | null> => {
  const win = senderWindow(event)
  if (!(await confirmDiscard(win))) return null
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
  if (result.canceled || result.filePaths.length === 0) return null
  return openWorkspace(win, result.filePaths[0])
})

async function openWorkspace(win: BrowserWindow, folder: string): Promise<OpenedFolder> {
  const { workspace: next, opened } = await Workspace.open(folder, (changes) => {
    if (next === workspace && !win.isDestroyed()) win.webContents.send('workspace:changes', changes)
  })
  if (opened.files.length === 0) {
    // Nothing to show: the current board stays, and so does its watcher.
    next.close()
    return opened
  }
  stopClaude()
  stopShells()
  closeRepository()
  workspace?.close()
  workspace = next
  return opened
}

/** Leave the opened folder, for the sample board. False when the user cancels. */
ipcMain.handle('workspace:close', async (event): Promise<boolean> => {
  if (!(await confirmDiscard(senderWindow(event)))) return false
  stopClaude()
  stopShells()
  closeRepository()
  workspace?.close()
  workspace = null
  return true
})

/** From the page, as it can be the last thing before the window closes. */
ipcMain.on('workspace:session', (event, root: string, text: string) => {
  try {
    if (workspace?.root === root) workspace.saveSession(String(text))
  } catch {
    // A folder that cannot be written to. The canvas works without.
  }
  event.returnValue = null
})

type SaveResult =
  | { status: 'saved'; mtimeMs: number }
  | { status: 'reloaded'; file: LoadedFile }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

ipcMain.handle(
  'workspace:save',
  async (event, file: { path: string; content: string; mtimeMs: number }): Promise<SaveResult> => {
    const target = workspace
    if (!target?.canWrite(file.path)) {
      return { status: 'failed', message: 'This file is not in the opened folder.' }
    }
    try {
      if (await target.changedSince(file.path, file.mtimeMs)) {
        const { response } = await dialog.showMessageBox(senderWindow(event), {
          type: 'warning',
          message: `${path.basename(file.path)} was changed by another program.`,
          detail: 'Overwrite it with your version, or load the version on disk and lose your edits?',
          buttons: ['Overwrite', 'Load from disk', 'Cancel'],
          defaultId: 2,
          cancelId: 2,
        })
        if (response === 2) return { status: 'cancelled' }
        if (response === 1) {
          const fresh = await target.reload(file.path)
          return fresh
            ? { status: 'reloaded', file: fresh }
            : { status: 'failed', message: 'The version on disk can no longer be read.' }
        }
      }
      return { status: 'saved', mtimeMs: await target.write(file.path, file.content) }
    } catch (error) {
      return { status: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  },
)

interface Restore {
  path: string
  /** The version to go back to, or null for a file that did not exist. */
  content: string | null
  /** The version on disk being replaced, or null when the file was deleted. */
  mtimeMs: number | null
}

/** Undo changes made on disk. Returns what went wrong, or null; undefined when cancelled. */
ipcMain.handle('workspace:restore', async (event, changes: Restore[]): Promise<string | null | undefined> => {
  const target = workspace
  if (!target || changes.some((change) => !target.canWrite(change.path))) {
    return 'This file is not in the opened folder.'
  }
  const created = changes.filter((change) => change.content === null).length
  const { response } = await dialog.showMessageBox(senderWindow(event), {
    type: 'warning',
    message:
      changes.length === 1
        ? `Undo the changes to ${path.basename(changes[0].path)}?`
        : `Undo the changes to ${changes.length} files?`,
    detail:
      'Everything since the first change goes back to how it was.' +
      (created > 0 ? ` ${created === 1 ? 'A new file moves' : `${created} new files move`} to the trash.` : ''),
    buttons: ['Undo changes', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 1) return undefined
  const failed: string[] = []
  for (const change of changes) {
    try {
      const now = (await fs.lstat(change.path).catch(() => null))?.mtimeMs ?? null
      if (now !== change.mtimeMs) throw new Error('it was changed again in the meantime')
      if (change.content === null) await shell.trashItem(change.path)
      else await target.restore(change.path, change.content)
    } catch (error) {
      failed.push(`${path.basename(change.path)}: ${error instanceof Error ? error.message : error}`)
    }
  }
  return failed.length > 0 ? `Could not undo ${failed.join('; ')}.` : null
})

// --- Git and GitHub ----------------------------------------------------------

let repository: Repository | null = null

function closeRepository(): void {
  repository?.close()
  repository = null
}

const broadcast = (channel: string, ...args: unknown[]) => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, ...args)
}
const github = new GitHub((state) => broadcast('github:state', state))

/** What the page gets back: errors as text to show, as IPC would wrap them in noise. */
type Outcome<T> = { ok: true; value: T } | { ok: false; message: string }

/** Only looked up on request: git can run programs named in a repository's config. */
async function openRepository(): Promise<Repository | null> {
  if (!workspace) return null
  if (repository) return repository
  const target = workspace
  const found = await Repository.find(target.root)
  if (workspace !== target || repository) return repository
  repository = found
  found?.watch(() => broadcast('git:changed'))
  return found
}

async function needRepository(): Promise<Repository> {
  const found = await openRepository()
  if (!found) throw new Error('This folder is not a git repository.')
  return found
}

function answer<A extends unknown[], T>(channel: string, action: (event: Electron.IpcMainInvokeEvent, ...args: A) => Promise<T>) {
  ipcMain.handle(channel, async (event, ...args): Promise<Outcome<T>> => {
    try {
      return { ok: true, value: await action(event, ...(args as A)) }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })
}

function needWorkspace(): Workspace {
  if (!workspace) throw new Error('Open a folder first.')
  return workspace
}

answer('browser:sign-in-sources', () => findSignIns())
/** Copies the sign-ins of a browser profile into the browser's own cookies. */
answer('browser:import-sign-ins', async (_event, id: string) => {
  const { cookies, unreadable } = await readSignIns(String(id))
  const jar = session.fromPartition(BROWSER_PARTITION).cookies
  let failed = 0
  // In groups, so thousands of cookies do not wait on each other one by one.
  for (let at = 0; at < cookies.length; at += 200) {
    const results = await Promise.allSettled(cookies.slice(at, at + 200).map((cookie) => jar.set(cookie)))
    failed += results.filter((r) => r.status === 'rejected').length
  }
  await jar.flushStore()
  return { imported: cookies.length - failed, skipped: failed + unreadable }
})
/** DevTools of a page in the web window, drawn inside another, empty, page of it. */
answer('browser:devtools', async (event, pageId: number, hostId: number | null) => {
  const page = webContents.fromId(Number(pageId))
  const own = (contents: Electron.WebContents | undefined) => contents?.getType() === 'webview' && contents.hostWebContents === event.sender
  if (!page || !own(page)) throw new Error('No such page.')
  if (hostId === null) return null
  const host = webContents.fromId(Number(hostId))
  if (!host || !own(host) || host === page) throw new Error('No such place for DevTools.')
  await host.loadURL(await devtoolsAddress(page))
  return null
})
answer('browser:inspect', async (event, pageId: number, x: number, y: number) => {
  const page = webContents.fromId(Number(pageId))
  if (!page || page.getType() !== 'webview' || page.hostWebContents !== event.sender) throw new Error('No such page.')
  await inspectAt(page, Number(x), Number(y))
  return null
})
answer('browser:clear', async () => {
  await session.fromPartition(BROWSER_PARTITION).clearStorageData()
  return null
})
answer('files:new-folder', (_event, parent: string, name: string) => needWorkspace().newFolder(String(parent), String(name)))
answer('files:new-file', (_event, parent: string, name: string) => needWorkspace().newFile(String(parent), String(name)))
answer('files:rename', (_event, entry: Entry, name: string) => needWorkspace().rename(entry, String(name)))
/** Null when the user cancels. */
answer('files:delete', async (event, entries: Entry[]) => {
  const target = needWorkspace()
  const paths = await Promise.all(entries.map((entry) => target.locate(entry)))
  if (paths.length === 0 || paths.includes(target.root)) throw new Error('The opened folder cannot be deleted here.')
  const lost = board.unsaved.filter((file) => paths.some((full) => file === full || file.startsWith(full + path.sep))).length
  const isFolder = 'folder' in entries[0]
  const { response } = await dialog.showMessageBox(senderWindow(event), {
    type: 'warning',
    message: paths.length === 1 ? `Delete “${path.basename(paths[0])}”?` : `Delete ${paths.length} files?`,
    detail:
      (paths.length > 1 ? 'They move to the trash.' : isFolder ? 'The folder moves to the trash with everything in it.' : 'It moves to the trash.') +
      (lost > 0 ? ` ${files(lost)} unsaved changes, which will be lost.` : ''),
    buttons: ['Delete', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  })
  if (response === 1) return null
  const done: Array<Awaited<ReturnType<Workspace['forget']>>> = []
  let problem: string | null = null
  for (const full of paths) {
    try {
      await shell.trashItem(full)
      done.push(await target.forget(full))
    } catch (error) {
      problem = `“${path.basename(full)}” could not be deleted: ${error instanceof Error ? error.message : error}`
      break
    }
  }
  return { done, problem }
})

answer('git:status', async (): Promise<GitStatus | null> => {
  const status = (await (await openRepository())?.status()) ?? null
  const target = workspace
  return status && { ...status, files: status.files.map((f) => ({ ...f, path: target?.match(f.path) ?? f.path })) }
})
answer('git:committed', async (_event, paths: string[]) => {
  const target = workspace
  return (await needRepository()).committed(paths.filter((file) => target?.canWrite(file)))
})
answer('git:branches', async () => (await needRepository()).branches())
answer('git:switch', async (_event, branch: string, create: boolean) => (await needRepository()).switchTo(branch, create))
answer('git:fetch', async () => (await needRepository()).fetch(await github.access()))
answer('git:pull', async () => (await needRepository()).pull(await github.access()))
answer('git:push', async () => (await needRepository()).push(await github.access()))
answer('git:commit', async (_event, files: string[], message: string) =>
  (await needRepository()).commit(files, message, await github.access()),
)
answer('git:suggest', async (_event, files: string[]) =>
  suggestMessage(await (await needRepository()).patch(files, 60_000)),
)
answer('git:init', async () => {
  if (!workspace) throw new Error('Open a folder first.')
  await Repository.init(workspace.root)
  closeRepository()
})
answer('git:publish', async (_event, name: string, isPrivate: boolean) => {
  const target = await needRepository()
  if (!/^[\w.-]{1,100}$/.test(name)) throw new Error('Use letters, digits, dots, dashes and underscores in the name.')
  if (!(await target.status()).head) throw new Error('Commit something first.')
  await target.addRemote(await github.createRepo(name, isPrivate))
  await target.push(await github.access())
})

/** Chats with Claude Code and the canvas of the open folder, to and from the user's private repository. */
answer('sync:run', async (event) => {
  const win = senderWindow(event)
  const root = workspace?.root
  if (!root) throw new Error('Open a folder first.')
  const state = await github.current()
  if (!state.account) throw new Error('Sign in to GitHub first: Git panel, or File → Open from GitHub.')
  const login = state.account.login
  const repo = await github.privateRepo(SYNC_REPO, 'Claude Code chats and canvases, kept by CanvasCode. Keep this private.')
  if (!repo) throw new Error(`${login}/${SYNC_REPO} is public, so nothing was sent. Make it private on GitHub, or delete it.`)
  const access = await github.access()
  const place = { clone: path.join(app.getPath('userData'), 'sync'), url: repo.url, access }
  const remote = await runGit(['remote', 'get-url', 'origin'], { cwd: root }).then((out) => out.toString().trim(), () => null)
  const plan = await planSync(place, root, remote)

  const chats = (n: number) => `${n} chat${n === 1 ? '' : 's'}`
  const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
  const sending = [plan.send.length > 0 && `${chats(plan.send.length)} (${size(plan.sendBytes)})`, plan.canvas === 'send' && 'the canvas'].filter(Boolean)
  const bringing = [plan.bring.length > 0 && `${chats(plan.bring.length)} (${size(plan.bringBytes)})`, plan.canvas === 'bring' && 'the canvas'].filter(Boolean)
  if (sending.length === 0 && bringing.length === 0) {
    return { up: 0, down: 0, skipped: plan.tooLarge.length, canvas: null, verified: true, differ: plan.differ.length, repo: `${login}/${SYNC_REPO}` }
  }
  const lines = [
    `Send from this computer to GitHub: ${sending.length > 0 ? sending.join(' and ') : 'nothing'}.`,
    `Bring from GitHub to this computer: ${bringing.length > 0 ? bringing.join(' and ') : 'nothing'}.`,
    ...(plan.differ.length > 0 ? [`Left as they are: ${chats(plan.differ.length)} that went on differently on two computers.`] : []),
    ...(plan.tooLarge.length > 0 ? [`Kept here only: ${chats(plan.tooLarge.length)} too large for GitHub.`] : []),
    '',
    'Nothing is deleted, here or on GitHub. A chat is only replaced by a longer copy of itself, and the copy it replaces is kept first in ' +
      `${backupFolder()}.`,
    ...(repo.created ? ['', `${login}/${SYNC_REPO} was just made on GitHub, private: only your account can see it. Chats can hold the contents of your files and anything you pasted, such as keys.`] : []),
  ]
  const buttons = bringing.length > 0 && sending.length > 0 ? ['Send and Bring', 'Only Send', 'Cancel'] : bringing.length > 0 ? ['Bring', 'Cancel'] : ['Send', 'Cancel']
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', message: `Sync with ${login}/${SYNC_REPO}?`, detail: lines.join('\n'), buttons, defaultId: 0, cancelId: buttons.length - 1,
  })
  if (response === buttons.length - 1) return null
  const result = await applySync(place, root, plan, buttons[response] === 'Only Send', access.identity ?? { name: login, email: `${login}@users.noreply.github.com` })
  return { ...result, differ: plan.differ.length, repo: `${login}/${SYNC_REPO}` }
})

answer('github:state', () => github.current())
answer('github:repos', () => github.repos())
ipcMain.on('github:sign-in', () => void github.signIn())
ipcMain.on('github:cancel', () => github.cancel())
ipcMain.on('github:use-gh', () => void github.useGh())
ipcMain.on('github:sign-out', () => void github.signOut())
/** Download a repository and open it. Null when the user cancels. */
answer('github:clone', async (event, url: string): Promise<OpenedFolder | null> => {
  const win = senderWindow(event)
  const name = cloneName(url)
  if (!name) throw new Error('This is not an address of a repository. It should look like https://github.com/owner/name.')
  if (!(await confirmDiscard(win))) return null
  const result = await dialog.showOpenDialog(win, {
    title: `Choose where to put ${name}`,
    buttonLabel: 'Download here',
    properties: ['openDirectory', 'createDirectory'],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const folder = await clone(url, result.filePaths[0], await github.access(), (line) => {
    if (!win.isDestroyed()) win.webContents.send('github:progress', line)
  })
  return openWorkspace(win, folder)
})

// --- Plugins -----------------------------------------------------------------

const plugins = new Plugins(path.join(app.getPath('userData'), 'plugins'), (list) => broadcast('plugins:changed', list))
const pluginProgress = (line: string) => broadcast('plugins:progress', line)

answer('plugins:list', async () => ({ installed: await plugins.start(), examples: plugins.examples }))
answer('plugins:create', (_event, name: string, request: string) => plugins.create(String(name), String(request)))
answer('plugins:add-example', (_event, id: string) => plugins.addExample(id))
answer('plugins:install', async (_event, address: string) =>
  plugins.install(String(address).trim(), await github.access(), pluginProgress),
)
/** Null when the user cancels. */
answer('plugins:install-folder', async (event): Promise<string | null> => {
  const result = await dialog.showOpenDialog(senderWindow(event), {
    title: 'Choose the folder of the plugin', buttonLabel: 'Install', properties: ['openDirectory'],
  })
  return result.canceled || !result.filePaths[0] ? null : plugins.installFrom(result.filePaths[0])
})
answer('plugins:update', async (_event, id: string) => plugins.update(id, await github.access()))
answer('plugins:remove', async (event, id: string): Promise<boolean> => {
  const folder = plugins.folder(id)
  const { response } = await dialog.showMessageBox(senderWindow(event), {
    type: 'warning', message: `Remove the plugin “${id}”?`, detail: 'Its folder moves to the trash.',
    buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1,
  })
  if (response === 1) return false
  // A link to a plugin kept elsewhere: only the link goes.
  if ((await fs.lstat(folder)).isSymbolicLink()) await fs.unlink(folder)
  else await shell.trashItem(folder)
  await plugins.removed()
  return true
})
answer('plugins:reveal', async (_event, id: string | null) => {
  await shell.openPath(id === null ? plugins.root : plugins.folder(id))
})
/** Open a plugin as the folder on the canvas, to work on it there. Null when the user cancels. */
answer('plugins:open', async (event, id: string): Promise<OpenedFolder | null> => {
  const folder = await fs.realpath(plugins.folder(id))
  const win = senderWindow(event)
  return (await confirmDiscard(win)) ? openWorkspace(win, folder) : null
})
ipcMain.on('plugins:log', (_event, id: string, line: string) => void plugins.log(id, String(line)).catch(() => {}))

/** Claude Code in the folder of a plugin, with all it needs to know in the first message. */
async function pluginAgent(id: string) {
  const command = await findClaude()
  if (!command) throw new Error('Claude Code is not installed.')
  const task = await plugins.task(id)
  return {
    cwd: await fs.realpath(plugins.folder(id)),
    // Edits need no question each: this folder only has the plugin. Commands still do.
    program: { name: 'Claude Code', ...commandLine(command, ['--permission-mode', 'acceptEdits', task]) },
  }
}

answer('ignore:ask', (_event, names: string[]) => sortFiles(names.filter((n) => typeof n === 'string').slice(0, MAX_FILES)))

// --- Claude Code -------------------------------------------------------------

type ClaudeStart = { status: 'running' } | { status: 'missing' } | { status: 'failed'; message: string }

ipcMain.handle(
  'claude:start',
  async (event, { cols, rows, resume }: { cols: number; rows: number; resume: boolean }): Promise<ClaudeStart> => {
    const target = workspace
    if (!target) return { status: 'failed', message: 'Open a folder first.' }
    const command = await findClaude()
    if (!command) return { status: 'missing' }
    stopClaude()
    const page = event.sender
    const report = (message: object) => {
      if (claude === session && !page.isDestroyed()) page.send('claude:event', message)
    }
    let session: ClaudeSession | null = null
    try {
      session = await ClaudeSession.start({
        command,
        cwd: target.root,
        cols,
        rows,
        resume,
        onData: (data) => report({ type: 'data', data }),
        onActivity: (activity) =>
          report({
            type: 'activity',
            ...activity,
            editing: activity.editing.map((file) => target.match(file)),
            touched: activity.touched && target.match(activity.touched),
          }),
        onExit: (code) => {
          report({ type: 'exit', code })
          if (claude === session) claude = null
        },
        context: () => {
          const known = (files: string[]) =>
            files.filter((file) => target.canWrite(file)).map((file) => target.relative(file))
          return describeBoard(known(board.selected), known(board.unsaved), board.element)
        },
      })
    } catch (error) {
      return { status: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
    if (workspace !== target) {
      session.stop()
      return { status: 'failed', message: 'The folder was closed.' }
    }
    claude = session
    return { status: 'running' }
  },
)

ipcMain.on('claude:write', (_event, data: string) => claude?.write(String(data)))
ipcMain.on('claude:resize', (_event, cols: number, rows: number) => {
  if (cols > 0 && rows > 0) claude?.resize(Math.floor(cols), Math.floor(rows))
})
ipcMain.on('claude:stop', stopClaude)
ipcMain.on('claude:board', (_event, next: typeof board) => {
  board = next
})
// Ctrl+O, Ctrl+B and others mean something to Claude Code while typing there.
// On macOS the app's own shortcuts use Cmd, so nothing collides.
ipcMain.on('claude:focus', (event, focused: boolean) => {
  if (process.platform !== 'darwin') event.sender.setIgnoreMenuShortcuts(!!focused)
})

// --- Terminals ---------------------------------------------------------------

ipcMain.handle(
  'terminal:start',
  async (event, { id, cols, rows, plugin }: { id: number; cols: number; rows: number; plugin?: string }): Promise<string | null> => {
    shells.get(id)?.stop()
    const page = event.sender
    const report = (message: object) => {
      if (shells.get(id) === shell && !page.isDestroyed()) page.send('terminal:event', { id, ...message })
    }
    let shell: ShellSession
    const generation = shellGeneration
    try {
      const agent = plugin === undefined ? undefined : await pluginAgent(plugin)
      if (generation !== shellGeneration) return 'The folder was closed.'
      shell = new ShellSession({
        cwd: agent?.cwd ?? workspace?.root ?? homeFolder(),
        program: agent?.program,
        cols,
        rows,
        onData: (data) => report({ type: 'data', data }),
        onExit: (code) => {
          report({ type: 'exit', code })
          if (shells.get(id) === shell) shells.delete(id)
        },
      })
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    shells.set(id, shell)
    return null
  },
)
ipcMain.on('terminal:write', (_event, id: number, data: string) => shells.get(id)?.write(String(data)))
ipcMain.on('terminal:drawn', (_event, id: number, length: number) => shells.get(id)?.drawn(Number(length)))
ipcMain.on('terminal:resize', (_event, id: number, cols: number, rows: number) => {
  if (cols > 0 && rows > 0) shells.get(id)?.resize(Math.floor(cols), Math.floor(rows))
})
/** End a terminal. False when a command runs in it and the user wants to keep that. */
ipcMain.handle('terminal:stop', async (event, id: number): Promise<boolean> => {
  const shell = shells.get(id)
  if (!shell) return true
  const { running } = shell
  if (running && !(await confirmStopCommands(senderWindow(event), [running]))) return false
  shell.stop()
  if (shells.get(id) === shell) shells.delete(id)
  return true
})

/** Show a web page in the user's browser. */
ipcMain.on('preview:open-outside', (_event, url: string) => {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
})

ipcMain.handle('workspace:reveal', async (_event, target: { path?: string; folder?: string }) => {
  if (target.path !== undefined) {
    if (workspace?.canWrite(target.path)) shell.showItemInFolder(target.path)
    return
  }
  const folder = workspace?.folderPath(String(target.folder))
  // Only ever a folder: openPath would run a program.
  if (folder && (await fs.stat(folder).catch(() => null))?.isDirectory()) await shell.openPath(folder)
})

const TEXT_COMMANDS = ['cut', 'copy', 'paste', 'selectAll'] as const

/** The right-click menu's text commands, on whatever has focus in the page. */
ipcMain.on('text:command', (event, name: string) => {
  const command = TEXT_COMMANDS.find((c) => c === name)
  if (command) event.sender[command]()
})

function sendAction(win: BrowserWindow, action: string) {
  return () => {
    if (!win.isDestroyed()) win.webContents.send('menu:action', action)
  }
}

function buildMenu(win: BrowserWindow): void {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Folder…', accelerator: 'CmdOrCtrl+O', click: sendAction(win, 'open-folder') },
        {
          label: 'Reset Board',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: sendAction(win, 'reset'),
        },
        { label: 'Open from GitHub…', click: sendAction(win, 'open-github') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: sendAction(win, 'save') },
        { label: 'Save All', accelerator: 'CmdOrCtrl+Shift+S', click: sendAction(win, 'save-all') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Explorer',
          accelerator: 'CmdOrCtrl+B',
          click: sendAction(win, 'toggle-explorer'),
        },
        { label: 'Git', accelerator: 'CmdOrCtrl+Shift+G', click: sendAction(win, 'toggle-git') },
        { label: 'Claude Code', accelerator: 'CmdOrCtrl+J', click: sendAction(win, 'toggle-claude') },
        { label: 'Terminal', accelerator: 'CmdOrCtrl+T', click: sendAction(win, 'toggle-terminal') },
        { label: 'New Terminal', accelerator: 'CmdOrCtrl+Shift+T', click: sendAction(win, 'new-terminal') },
        { label: 'Web', accelerator: 'CmdOrCtrl+Shift+B', click: sendAction(win, 'toggle-preview') },
        { label: 'Lock Canvas', accelerator: 'CmdOrCtrl+Shift+K', click: sendAction(win, 'toggle-lock') },
        {
          label: 'Plugins',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: sendAction(win, 'toggle-plugins'),
        },
        { label: 'Performance Stats', click: sendAction(win, 'toggle-stats') },
        {
          label: 'Toggle Light / Dark Theme',
          accelerator: 'CmdOrCtrl+Shift+L',
          click: sendAction(win, 'toggle-theme'),
        },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: sendAction(win, 'zoom-in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: sendAction(win, 'zoom-out') },
        { label: 'Fit View', click: sendAction(win, 'fit-view') },
        {
          label: 'Reset Zoom (100%)',
          accelerator: 'CmdOrCtrl+0',
          click: sendAction(win, 'zoom-reset'),
        },
        { type: 'separator' },
        { label: 'Naive', click: sendAction(win, 'mode-naive') },
        { label: 'Counter-scale', click: sendAction(win, 'mode-counter') },
        { label: 'Overlay', click: sendAction(win, 'mode-overlay') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        // The page decides: with the web preview in use, the preview is what reloads.
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: sendAction(win, 'reload') },
      ],
    },
    {
      label: 'Canvas',
      submenu: [
        { label: 'Select Everything in View', accelerator: 'CmdOrCtrl+Shift+A', click: sendAction(win, 'select-in-view') },
        { label: 'Hide Selected Files', click: sendAction(win, 'hide-selected') },
        { label: 'Show All Hidden Files', click: sendAction(win, 'show-hidden') },
        { label: 'Hide and Show Folders…', accelerator: 'CmdOrCtrl+Shift+H', click: sendAction(win, 'hidden-menu') },
        { type: 'separator' },
        { label: 'Tidy Up Board', click: sendAction(win, 'tidy') },
        { label: 'Run Click Test', click: sendAction(win, 'self-test') },
      ],
    },
    {
      label: 'Help',
      submenu: [{ label: 'Keyboard Shortcuts', click: sendAction(win, 'shortcuts') }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

const WINDOW_CONTROLS: Record<string, (win: BrowserWindow) => void> = {
  minimize: (win) => win.minimize(),
  'toggle-maximize': (win) => (win.isMaximized() ? win.unmaximize() : win.maximize()),
  close: (win) => win.close(),
}

ipcMain.on('window:control', (event, action: string) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win && Object.hasOwn(WINDOW_CONTROLS, action)) WINDOW_CONTROLS[action](win)
})

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    backgroundColor: '#0f1115',
    title: 'CanvasCode',
    // The app's own menu bar is the title bar: it drags the window and holds the
    // window buttons. macOS keeps its traffic lights, drawn over that bar.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' as const } : { frame: false }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // For the web preview; see guardPreview.
      webviewTag: true,
    },
  })
  guardPreview(win)

  // Never shown on Windows and Linux, but it has to exist: its accelerators are
  // the app's keyboard shortcuts.
  buildMenu(win)
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false)

  const reportMaximized = () => win.webContents.send('window:maximized', win.isMaximized())
  win.on('maximize', reportMaximized)
  win.on('unmaximize', reportMaximized)
  win.webContents.on('did-finish-load', reportMaximized)

  win.on('close', (event) => {
    const commands = runningCommands()
    if (claude?.busy || commands.length > 0) {
      event.preventDefault()
      void (async () => (await confirmStopClaude(win)) && (await confirmStopCommands(win, commands)))().then((stop) => {
        if (!stop) return
        stopClaude()
        stopShells()
        // Comes back here for unsaved files.
        win.close()
      })
      return
    }
    if (unsaved === 0) return
    event.preventDefault()
    void dialog
      .showMessageBox(win, {
        type: 'warning',
        message: `${files(unsaved)} unsaved changes.`,
        detail: 'Save before closing?',
        buttons: ['Save all', "Don't save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
      })
      .then(({ response }) => {
        // The page saves, reports nothing unsaved, and closes the window again.
        if (response === 0) sendAction(win, 'save-all-and-close')()
        if (response === 1) win.destroy()
      })
  })
  win.on('closed', () => {
    stopClaude()
    stopShells()
  })
  // A reload starts over with the sample board.
  win.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    unsaved = 0
    stopClaude()
    stopShells()
    closeRepository()
    win.webContents.setIgnoreMenuShortcuts(false)
    workspace?.close()
    workspace = null
  })

  if (DEV_URL) {
    void win.loadURL(DEV_URL)
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    void win.loadURL('app://canvascode/index.html')
  }
}

app.whenReady().then(() => {
  protocol.handle('app', (request) => {
    const url = new URL(request.url)
    // Strip the leading slash so resolution stays inside RENDERER_DIR.
    let relative: string
    try {
      relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    } catch {
      return new Response('bad request', { status: 400 })
    }
    const resolved = path.resolve(RENDERER_DIR, relative)
    // path.relative (not startsWith) so a sibling like dist-electron or dist-old
    // cannot be reached via %2e%2e traversal.
    const rel = path.relative(RENDERER_DIR, resolved)
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return new Response('forbidden', { status: 403 })
    }
    return net.fetch(pathToFileURL(resolved).toString())
  })

  protocol.handle('plugin', (request) => plugins.serve(new URL(request.url)))

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
