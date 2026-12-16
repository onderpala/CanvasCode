import { session, type BrowserWindow } from 'electron'

/** Cookies and storage of previewed pages, apart from the app's own. */
const PARTITION = 'persist:preview'
const ALLOWED = new Set(['clipboard-sanitized-write', 'fullscreen'])

const isWeb = (url: string) => /^https?:\/\//i.test(url)

/**
 * The page in the web preview is like a page in a browser: it gets nothing of
 * this app, cannot open local files, and is not given the camera or the like.
 */
export function guardPreview(win: BrowserWindow): void {
  const pages = session.fromPartition(PARTITION)
  pages.setPermissionRequestHandler((_page, permission, answer) => answer(ALLOWED.has(permission)))
  pages.setPermissionCheckHandler((_page, permission) => ALLOWED.has(permission))

  win.webContents.on('will-attach-webview', (event, preferences, params) => {
    delete preferences.preload
    preferences.nodeIntegration = false
    preferences.nodeIntegrationInSubFrames = false
    preferences.contextIsolation = true
    preferences.sandbox = true
    preferences.webSecurity = true
    preferences.partition = params.partition = PARTITION
    if (!isWeb(params.src)) event.preventDefault()
  })
  win.webContents.on('did-attach-webview', (_event, page) => {
    page.setWindowOpenHandler(({ url }) => {
      // One view, so a link for a new tab opens in it.
      if (isWeb(url)) void page.loadURL(url).catch(() => {})
      return { action: 'deny' }
    })
    page.on('will-frame-navigate', (details) => {
      if (details.isMainFrame && !isWeb(details.url)) details.preventDefault()
    })
  })
}
