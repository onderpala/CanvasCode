import { app, BrowserWindow, ipcMain, dialog, protocol, net, shell, Menu } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Workspace, type LoadedFile, type OpenedFolder } from './workspace'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEV_URL = process.env.VITE_DEV_SERVER_URL
const RENDERER_DIR = path.join(__dirname, '../dist')

// Monaco spawns web workers. Chromium refuses to load workers over file://,
// so production builds are served from a custom scheme instead of loadFile().
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

let workspace: Workspace | null = null
/** Files with unsaved edits, as last reported by the page. */
let unsaved = 0

function senderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) throw new Error('No window for this request')
  return win
}

const files = (n: number) => (n === 1 ? '1 file has' : `${n} files have`)

/** True when it is fine to drop the current board. */
async function confirmDiscard(win: BrowserWindow): Promise<boolean> {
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
  const { workspace: next, opened } = await Workspace.open(result.filePaths[0], (changes) => {
    if (next === workspace && !win.isDestroyed()) win.webContents.send('workspace:changes', changes)
  })
  if (opened.files.length === 0) {
    // Nothing to show: the current board stays, and so does its watcher.
    next.close()
    return opened
  }
  workspace?.close()
  workspace = next
  return opened
})

/** Leave the opened folder, for the sample board. False when the user cancels. */
ipcMain.handle('workspace:close', async (event): Promise<boolean> => {
  if (!(await confirmDiscard(senderWindow(event)))) return false
  workspace?.close()
  workspace = null
  return true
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
        { label: 'AI Chat', accelerator: 'CmdOrCtrl+J', click: sendAction(win, 'toggle-chat') },
        {
          label: 'Plugins',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: sendAction(win, 'toggle-plugins'),
        },
        { label: 'Stats HUD', click: sendAction(win, 'toggle-stats') },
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
        { role: 'toggleDevTools' },
        { role: 'reload' },
      ],
    },
    {
      label: 'Canvas',
      submenu: [
        { label: 'Naive', click: sendAction(win, 'mode-naive') },
        { label: 'Counter-scale', click: sendAction(win, 'mode-counter') },
        { label: 'Overlay', click: sendAction(win, 'mode-overlay') },
        { type: 'separator' },
        { label: 'Hide Selected Files', click: sendAction(win, 'hide-selected') },
        { label: 'Show All Hidden Files', click: sendAction(win, 'show-hidden') },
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
    },
  })

  // Never shown on Windows and Linux, but it has to exist: its accelerators are
  // the app's keyboard shortcuts.
  buildMenu(win)
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false)

  const reportMaximized = () => win.webContents.send('window:maximized', win.isMaximized())
  win.on('maximize', reportMaximized)
  win.on('unmaximize', reportMaximized)
  win.webContents.on('did-finish-load', reportMaximized)

  win.on('close', (event) => {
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
  // A reload starts over with the sample board.
  win.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    unsaved = 0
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

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
