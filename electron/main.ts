import { app, BrowserWindow, ipcMain, dialog, protocol, net, Menu } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEV_URL = process.env.VITE_DEV_SERVER_URL
const RENDERER_DIR = path.join(__dirname, '../dist')

// Monaco spawns web workers. Chromium refuses to load workers over file://,
// so production builds are served from a custom scheme instead of loadFile().
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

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
const MAX_FILES = 200
const MAX_BYTES = 400_000

interface LoadedFile {
  path: string
  folder: string
  name: string
  language: string
  content: string
}

async function walk(dir: string, folder: string, acc: LoadedFile[]): Promise<void> {
  if (acc.length >= MAX_FILES) return
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (acc.length >= MAX_FILES) return
    if (entry.name.startsWith('.') && entry.name !== '.') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(full, `${folder}/${entry.name}`, acc)
      continue
    }
    if (!entry.isFile()) continue
    const language = EXTENSIONS.get(path.extname(entry.name).toLowerCase())
    if (!language) continue
    try {
      const stat = await fs.stat(full)
      if (stat.size > MAX_BYTES) continue
      acc.push({
        // Absolute path: models are keyed by path, so two folders that both
        // contain e.g. `src/index.ts` must not share one buffer.
        path: full,
        folder,
        name: entry.name,
        language,
        content: await fs.readFile(full, 'utf8'),
      })
    } catch {
      /* unreadable file — skip */
    }
  }
}

ipcMain.handle('canvas:openFolder', async (): Promise<LoadedFile[]> => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
  if (result.canceled || result.filePaths.length === 0) return []
  const root = result.filePaths[0]
  const acc: LoadedFile[] = []
  // basename is empty when the filesystem root itself is opened.
  await walk(root, path.basename(root) || 'root', acc)
  return acc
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
