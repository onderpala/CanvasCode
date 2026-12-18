import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

/**
 * Sign-ins from a browser on this computer: the cookies of one of its profiles,
 * read the way the browser itself reads them. Chromium keeps them in SQLite, each
 * value encrypted with a key from the system's keyring (Linux), Keychain (macOS)
 * or DPAPI (Windows).
 */

const run = promisify(execFile)

interface Browser {
  name: string
  /** Its folder of profiles, under the user's own. */
  folder: Record<'linux' | 'darwin' | 'win32', string>
  /** What the browser calls its key: in the Linux keyring and the macOS Keychain. */
  linuxApp: string
  macService: string
}

const BROWSERS: Browser[] = [
  {
    name: 'Brave',
    folder: { linux: '.config/BraveSoftware/Brave-Browser', darwin: 'Library/Application Support/BraveSoftware/Brave-Browser', win32: 'AppData/Local/BraveSoftware/Brave-Browser/User Data' },
    linuxApp: 'brave', macService: 'Brave Safe Storage',
  },
  {
    name: 'Google Chrome',
    folder: { linux: '.config/google-chrome', darwin: 'Library/Application Support/Google/Chrome', win32: 'AppData/Local/Google/Chrome/User Data' },
    linuxApp: 'chrome', macService: 'Chrome Safe Storage',
  },
  {
    name: 'Chromium',
    folder: { linux: '.config/chromium', darwin: 'Library/Application Support/Chromium', win32: 'AppData/Local/Chromium/User Data' },
    linuxApp: 'chromium', macService: 'Chromium Safe Storage',
  },
  {
    name: 'Microsoft Edge',
    folder: { linux: '.config/microsoft-edge', darwin: 'Library/Application Support/Microsoft Edge', win32: 'AppData/Local/Microsoft/Edge/User Data' },
    linuxApp: 'microsoft-edge', macService: 'Microsoft Edge Safe Storage',
  },
]

export interface SignInSource {
  /** Browser index and profile folder, as given back to `readSignIns`. */
  id: string
  browser: string
  profile: string
  /** The account the profile is signed in with, if the browser says. */
  account: string | null
}

export interface ImportedCookie {
  url: string
  name: string
  value: string
  domain?: string
  path: string
  secure: boolean
  httpOnly: boolean
  expirationDate?: number
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
}

const platform = () => (['linux', 'darwin', 'win32'].includes(process.platform) ? process.platform : 'linux') as keyof Browser['folder']
const home = () => process.env.CANVASCODE_BROWSERS_HOME || os.homedir()
const folderOf = (browser: Browser) => path.join(home(), browser.folder[platform()])

async function localState(browser: Browser): Promise<Record<string, any> | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(folderOf(browser), 'Local State'), 'utf8'))
  } catch {
    return null
  }
}

async function cookieFile(profileFolder: string): Promise<string | null> {
  for (const file of [path.join(profileFolder, 'Network', 'Cookies'), path.join(profileFolder, 'Cookies')]) {
    if (await fs.stat(file).then((s) => s.isFile(), () => false)) return file
  }
  return null
}

/** Profiles with cookies, of the browsers that are installed. */
export async function findSignIns(): Promise<SignInSource[]> {
  const found: SignInSource[] = []
  for (const [index, browser] of BROWSERS.entries()) {
    const state = await localState(browser)
    const profiles: Record<string, { name?: string; user_name?: string }> = state?.profile?.info_cache ?? { Default: {} }
    for (const [folder, info] of Object.entries(profiles)) {
      if (folder.includes('/') || folder.includes('\\') || folder.startsWith('.')) continue
      if (!(await cookieFile(path.join(folderOf(browser), folder)))) continue
      found.push({ id: `${index}/${folder}`, browser: browser.name, profile: info?.name || folder, account: info?.user_name || null })
    }
  }
  return found
}

// --- Keys ----------------------------------------------------------------------

type Key = { kind: 'cbc'; v10: Buffer; v11: Buffer | null } | { kind: 'gcm'; key: Buffer }

const cbcKey = (password: string, rounds: number) => crypto.pbkdf2Sync(password, 'saltysalt', rounds, 16, 'sha1')

async function keyOf(browser: Browser): Promise<Key> {
  if (process.platform === 'win32') {
    const encrypted = (await localState(browser))?.os_crypt?.encrypted_key
    if (typeof encrypted !== 'string') throw new Error(`${browser.name} keeps no key for its sign-ins.`)
    const wrapped = Buffer.from(encrypted, 'base64')
    if (wrapped.subarray(0, 5).toString() !== 'DPAPI') throw new Error(`${browser.name} keeps its key in a way CanvasCode cannot read.`)
    // DPAPI opens it for the user who is signed in to Windows, which is the one running this.
    const script =
      'Add-Type -AssemblyName System.Security;' +
      '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
      "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))"
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
    child.stdin?.end(wrapped.subarray(5).toString('base64'))
    let out = ''
    child.stdout?.on('data', (chunk) => (out += chunk))
    await new Promise<void>((resolve, reject) => child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Windows would not open the key.')))))
    return { kind: 'gcm', key: Buffer.from(out.trim(), 'base64') }
  }
  if (process.platform === 'darwin') {
    const { stdout } = await run('security', ['find-generic-password', '-w', '-s', browser.macService])
    return { kind: 'cbc', v10: cbcKey(stdout.trim(), 1003), v11: null }
  }
  // Linux: 'peanuts' when the browser found no keyring when it started.
  const secret = await run('secret-tool', ['lookup', 'application', browser.linuxApp]).then((r) => r.stdout.trim(), () => '')
  return { kind: 'cbc', v10: cbcKey('peanuts', 1), v11: secret ? cbcKey(secret, 1) : null }
}

/** One value, or null if it cannot be opened (such as Chrome's newer app-bound values on Windows). */
export function decryptValue(key: Key, encrypted: Buffer, hashed: boolean): string | null {
  const prefix = encrypted.subarray(0, 3).toString()
  let plain: Buffer
  try {
    if (key.kind === 'gcm') {
      if (prefix !== 'v10') return null
      const nonce = encrypted.subarray(3, 15)
      const tag = encrypted.subarray(encrypted.length - 16)
      const decipher = crypto.createDecipheriv('aes-256-gcm', key.key, nonce)
      decipher.setAuthTag(tag)
      plain = Buffer.concat([decipher.update(encrypted.subarray(15, encrypted.length - 16)), decipher.final()])
    } else {
      const k = prefix === 'v11' ? key.v11 : prefix === 'v10' ? key.v10 : null
      if (!k) return null
      const decipher = crypto.createDecipheriv('aes-128-cbc', k, Buffer.alloc(16, ' '))
      plain = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()])
    }
  } catch {
    return null
  }
  // Newer databases put a hash of the site before the value.
  return (hashed ? plain.subarray(32) : plain).toString('utf8')
}

// --- Cookies -------------------------------------------------------------------

const SAME_SITE = { [-1]: 'unspecified', 0: 'no_restriction', 1: 'lax', 2: 'strict' } as const
/** Chromium counts microseconds from 1601. */
const toUnix = (chromeTime: bigint | number) => Number(BigInt(chromeTime) / 1_000_000n) - 11_644_473_600

export interface ReadResult {
  cookies: ImportedCookie[]
  /** Values that could not be opened. */
  unreadable: number
}

export async function readSignIns(id: string): Promise<ReadResult> {
  const slash = String(id).indexOf('/')
  const browser = BROWSERS[Number(String(id).slice(0, slash))]
  const folder = String(id).slice(slash + 1)
  if (!browser || !folder || /[\\/]|^\./.test(folder)) throw new Error('That profile is not there anymore.')
  const file = await cookieFile(path.join(folderOf(browser), folder))
  if (!file) throw new Error('That profile has no sign-ins.')

  // A copy: the browser may have the file open, and may change it meanwhile.
  const copy = await fs.mkdtemp(path.join(os.tmpdir(), 'canvascode-signins-'))
  try {
    for (const suffix of ['', '-wal', '-journal']) {
      await fs.copyFile(file + suffix, path.join(copy, `Cookies${suffix}`)).catch((error: NodeJS.ErrnoException) => {
        if (suffix === '') {
          throw new Error(
            error.code === 'EBUSY' || error.code === 'EPERM' ? `Close ${browser.name} first: it keeps its sign-ins locked while it runs.` : error.message,
          )
        }
      })
    }
    const key = await keyOf(browser)
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(path.join(copy, 'Cookies'))
    try {
      const version = Number((db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as { value?: string } | undefined)?.value ?? 0)
      const query = db.prepare(
        'SELECT host_key, name, value, encrypted_value, path, expires_utc, is_secure, is_httponly, has_expires, is_persistent, samesite FROM cookies',
      )
      // Times are in microseconds since 1601, past what a JavaScript number holds exactly.
      query.setReadBigInts(true)
      const rows = query.all() as Array<Record<string, any>>
      db.close()
      return toCookies(rows, key, version >= 24)
    } finally {
      try {
        db.close()
      } catch {}
    }
  } finally {
    await fs.rm(copy, { recursive: true, force: true })
  }
}

export function toCookies(rows: Array<Record<string, any>>, key: Key, hashed: boolean): ReadResult {
  const now = Date.now() / 1000
  const cookies: ImportedCookie[] = []
  let unreadable = 0
  for (const row of rows) {
    const encrypted = Buffer.from(row.encrypted_value ?? [])
    const value = encrypted.length > 0 ? decryptValue(key, encrypted, hashed) : String(row.value ?? '')
    if (value === null) {
      unreadable++
      continue
    }
    const host = String(row.host_key)
    const persistent = Number(row.is_persistent ?? row.has_expires) === 1
    const expirationDate = persistent ? toUnix(row.expires_utc) : undefined
    if (expirationDate !== undefined && expirationDate < now) continue
    const secure = Number(row.is_secure) === 1
    const name = String(row.name)
    cookies.push({
      url: `${secure ? 'https' : 'http'}://${host.replace(/^\./, '')}${row.path || '/'}`,
      name,
      value,
      // A cookie set without a domain belongs to that host only; __Host- ones must be set so.
      ...(host.startsWith('.') && !name.startsWith('__Host-') ? { domain: host } : {}),
      path: String(row.path || '/'),
      secure,
      httpOnly: Number(row.is_httponly) === 1,
      ...(expirationDate !== undefined ? { expirationDate } : {}),
      sameSite: SAME_SITE[Number(row.samesite) as keyof typeof SAME_SITE] ?? 'unspecified',
    })
  }
  return { cookies, unreadable }
}

export type { Key }
