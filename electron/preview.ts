import { session, type BrowserWindow } from 'electron'

/** Cookies and storage of previewed pages, apart from the app's own. */
const PARTITION = 'persist:preview'
/** The browser's: kept apart from the preview, so signing in there stays out of the pages you build. */
export const BROWSER_PARTITION = 'persist:browser'
const ALLOWED = new Set(['clipboard-sanitized-write', 'fullscreen'])

const isWeb = (url: string) => /^https?:\/\//i.test(url)

/**
 * The page in the web preview is like a page in a browser: it gets nothing of
 * this app, cannot open local files, and is not given the camera or the like.
 */
export function guardPreview(win: BrowserWindow): void {
  // Plugins run in frames of their own. A frame may only load files of its plugin:
  // going to any other address would be a way to send something out.
  win.webContents.on('will-frame-navigate', (details) => {
    if (details.isMainFrame) return
    const from = details.frame?.origin ?? ''
    const inPlugin = from.startsWith('plugin://')
    const ownFile = inPlugin
      ? details.url.startsWith(`${from}/`) || details.url.startsWith(`blob:${from}/`)
      : details.url.startsWith('plugin://')
    if (!ownFile && details.url !== 'about:blank') details.preventDefault()
  })
  const { session: own } = win.webContents
  const allowed = (permission: string, origin: string) =>
    !origin.startsWith('plugin:') || permission === 'clipboard-sanitized-write'
  own.setPermissionRequestHandler((_page, permission, answer, details) => answer(allowed(permission, details.requestingUrl)))
  own.setPermissionCheckHandler((_page, permission, origin) => allowed(permission, origin))

  for (const name of [PARTITION, BROWSER_PARTITION]) {
    const pages = session.fromPartition(name)
    pages.setPermissionRequestHandler((_page, permission, answer) => answer(ALLOWED.has(permission)))
    pages.setPermissionCheckHandler((_page, permission) => ALLOWED.has(permission))
  }
  // Sites, Google's sign-in among them, turn away browsers that say they are an app.
  const browser = session.fromPartition(BROWSER_PARTITION)
  browser.setUserAgent(browser.getUserAgent().replace(/ (Electron|canvascode)\/\S+/gi, ''))

  win.webContents.on('will-attach-webview', (event, preferences, params) => {
    delete preferences.preload
    preferences.nodeIntegration = false
    preferences.nodeIntegrationInSubFrames = false
    preferences.contextIsolation = true
    preferences.sandbox = true
    preferences.webSecurity = true
    preferences.partition = params.partition = params.partition === BROWSER_PARTITION ? BROWSER_PARTITION : PARTITION
    if (!isWeb(params.src)) event.preventDefault()
  })
  win.webContents.on('did-attach-webview', (_event, page) => {
    const inBrowser = page.session === browser
    page.setWindowOpenHandler(({ url, disposition }) => {
      if (!isWeb(url)) return { action: 'deny' }
      // The browser has tabs; the preview is one view, so a link for a new tab opens in it.
      if (inBrowser) win.webContents.send('browser:open', { url, background: disposition === 'background-tab' })
      else void page.loadURL(url).catch(() => {})
      return { action: 'deny' }
    })
    page.on('will-frame-navigate', (details) => {
      if (details.isMainFrame && !isWeb(details.url)) details.preventDefault()
    })
  })
}
