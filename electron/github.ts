import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { app, safeStorage, shell } from 'electron'
import type { GitAccess } from './git'

/** Names this app to GitHub. Not a secret: the device flow needs none. */
const CLIENT_ID = 'Ov23liLHN6mYe8QXHx47'
/** Read and write repositories, and push changes to workflow files. */
const SCOPE = 'repo workflow'
const API = 'https://api.github.com'
const REPO_PAGES = 10

export interface GitHubAccount {
  login: string
  /** From the gh command line tool rather than signed in here. */
  fromGh: boolean
  /** The system has no safe place for the sign-in, so it lasts until the app closes. */
  temporary: boolean
}

export interface GitHubState {
  account: GitHubAccount | null
  /** Account the gh command line tool is signed in to, which could be used. */
  ghLogin: string | null
  /** To be typed on GitHub's page while signing in. */
  code: string | null
  message: string | null
}

export interface GitHubRepo {
  fullName: string
  description: string | null
  private: boolean
  url: string
  pushedAt: string
}

interface User {
  id: number
  login: string
  name: string | null
}

const run = promisify(execFile)
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function ghToken(): Promise<string | null> {
  try {
    const { stdout } = await run('gh', ['auth', 'token', '--hostname', 'github.com'], { windowsHide: true, timeout: 10_000 })
    return stdout.trim() || null
  } catch {
    return null
  }
}

/** The signed-in GitHub account. The token stays in this process and the git commands it starts. */
export class GitHub {
  private token: string | null = null
  private user: User | null = null
  private state: GitHubState = { account: null, ghLogin: null, code: null, message: null }
  /** Counts sign-in attempts, so an abandoned one stops asking. */
  private attempt = 0
  private loading: Promise<void> | null = null

  constructor(private readonly onState: (state: GitHubState) => void) {}

  private get file(): string {
    return path.join(app.getPath('userData'), 'github.json')
  }

  private update(patch: Partial<GitHubState>): void {
    this.state = { ...this.state, ...patch }
    this.onState(this.state)
  }

  async current(): Promise<GitHubState> {
    await (this.loading ??= this.load())
    return this.state
  }

  /** The sign-in from last time. */
  private async load(): Promise<void> {
    const saved = await fs
      .readFile(this.file, 'utf8')
      .then((text) => JSON.parse(text) as { gh?: boolean; token?: string })
      .catch(() => null)
    const gh = await ghToken()
    let token: string | null = null
    if (saved?.gh) token = gh
    else if (saved?.token && safeStorage.isEncryptionAvailable()) {
      try {
        token = safeStorage.decryptString(Buffer.from(saved.token, 'base64'))
      } catch {
        // Saved by another user or system; sign in again.
      }
    }
    if (token) await this.use(token, !!saved?.gh, false).catch((error) => this.update({ message: String(error.message) }))
    if (gh && !this.state.account) {
      const user = await this.request<User>('/user', gh).catch(() => null)
      if (user) this.update({ ghLogin: user.login })
    }
  }

  private async use(token: string, fromGh: boolean, save: boolean): Promise<void> {
    const user = await this.request<User>('/user', token)
    this.token = token
    this.user = user
    let temporary = false
    if (fromGh) {
      if (save) await fs.writeFile(this.file, JSON.stringify({ gh: true }))
    } else {
      // 'basic_text' is Linux without a keyring: readable by anyone who gets the file.
      const safe =
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
      temporary = !safe
      if (save && safe) {
        const token64 = safeStorage.encryptString(token).toString('base64')
        await fs.writeFile(this.file, JSON.stringify({ token: token64 }), { mode: 0o600 })
      }
    }
    this.update({ account: { login: user.login, fromGh, temporary }, code: null, message: null })
  }

  /** What git needs to act as this account. */
  async access(): Promise<GitAccess> {
    await this.current()
    const { token, user } = this
    return {
      token,
      identity: user && {
        name: user.name ?? user.login,
        // GitHub's own address for the account; the real one may be private.
        email: `${user.id}+${user.login}@users.noreply.github.com`,
      },
    }
  }

  async useGh(): Promise<void> {
    const token = await ghToken()
    if (!token) return this.update({ ghLogin: null, message: 'The gh tool is not signed in any more.' })
    await this.use(token, true, true).catch((error) => this.update({ message: String(error.message) }))
  }

  /** GitHub's device flow: the user types a code on GitHub's page, and we wait for it. */
  async signIn(): Promise<void> {
    const attempt = ++this.attempt
    const current = () => attempt === this.attempt
    this.update({ code: null, message: null })
    try {
      const device = await this.form<{ device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number }>(
        'https://github.com/login/device/code',
        { client_id: CLIENT_ID, scope: SCOPE },
      )
      if (!current()) return
      this.update({ code: device.user_code })
      if (device.verification_uri.startsWith('https://github.com/')) void shell.openExternal(device.verification_uri)
      const end = Date.now() + device.expires_in * 1000
      let interval = device.interval
      while (Date.now() < end) {
        await wait(interval * 1000)
        if (!current()) return
        const answer = await this.form<{ access_token?: string; interval?: number }>(
          'https://github.com/login/oauth/access_token',
          {
            client_id: CLIENT_ID,
            device_code: device.device_code,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          },
          ['authorization_pending', 'slow_down'],
        )
        if (!current()) return
        if (answer.access_token) return await this.use(answer.access_token, false, true)
        interval = answer.interval ?? interval
      }
      this.update({ code: null, message: 'The code has expired. Try again.' })
    } catch (error) {
      if (current()) this.update({ code: null, message: error instanceof Error ? error.message : String(error) })
    }
  }

  cancel(): void {
    this.attempt++
    this.update({ code: null })
  }

  async signOut(message: string | null = null): Promise<void> {
    this.attempt++
    this.token = null
    this.user = null
    await fs.rm(this.file, { force: true })
    this.update({ account: null, code: null, message })
    const gh = await ghToken()
    const user = gh && (await this.request<User>('/user', gh).catch(() => null))
    if (user) this.update({ ghLogin: user.login })
  }

  /** Everything the account can open, private ones too, the last pushed first. */
  async repos(): Promise<GitHubRepo[]> {
    const repos: GitHubRepo[] = []
    for (let page = 1; page <= REPO_PAGES; page++) {
      const batch = await this.signedIn<
        Array<{ full_name: string; description: string | null; private: boolean; clone_url: string; pushed_at: string }>
      >(`/user/repos?per_page=100&sort=pushed&page=${page}`)
      repos.push(
        ...batch.map((r) => ({
          fullName: r.full_name, description: r.description, private: r.private, url: r.clone_url, pushedAt: r.pushed_at,
        })),
      )
      if (batch.length < 100) break
    }
    return repos
  }

  /**
   * The account's own repository of this name, made private if it is not there.
   * Null when it is there but public: nothing private may go into it.
   */
  async privateRepo(name: string, description: string): Promise<{ url: string; created: boolean; login: string } | null> {
    await this.current()
    const login = this.user?.login
    if (!login) throw new Error('Sign in to GitHub first.')
    const found = await this.signedIn<{ private: boolean; clone_url: string }>(`/repos/${login}/${name}`).catch((error: Error) => {
      if (/not found|404/i.test(error.message)) return null
      throw error
    })
    if (found) return found.private ? { url: found.clone_url, created: false, login } : null
    const made = await this.signedIn<{ clone_url: string; private: boolean }>('/user/repos', {
      name, private: true, description, auto_init: false,
    })
    if (!made.private) throw new Error('GitHub made the repository public. Nothing was sent.')
    return { url: made.clone_url, created: true, login }
  }

  /** A new, empty repository. Returns its address. */
  async createRepo(name: string, isPrivate: boolean): Promise<string> {
    const repo = await this.signedIn<{ clone_url: string }>('/user/repos', { name, private: isPrivate })
    return repo.clone_url
  }

  private async signedIn<T>(route: string, body?: object): Promise<T> {
    await this.current()
    if (!this.token) throw new Error('Sign in to GitHub first.')
    return this.request<T>(route, this.token, body)
  }

  private async request<T>(route: string, token: string, body?: object): Promise<T> {
    const response = await fetch(API + route, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'CanvasCode',
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => {
      throw new Error('GitHub cannot be reached. Check the connection.')
    })
    if (response.status === 401) {
      if (token === this.token) await this.signOut('The GitHub sign-in is no longer valid. Sign in again.')
      throw new Error('The GitHub sign-in is no longer valid. Sign in again.')
    }
    const answer = (await response.json()) as T & { message?: string; errors?: Array<{ message?: string }> }
    if (!response.ok) {
      const detail = answer.errors?.map((e) => e.message).filter(Boolean).join(' ')
      throw new Error(`GitHub: ${detail || answer.message || response.status}`)
    }
    return answer
  }

  private async form<T>(url: string, fields: Record<string, string>, expected: string[] = []): Promise<T> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'User-Agent': 'CanvasCode' },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => {
      throw new Error('GitHub cannot be reached. Check the connection.')
    })
    const answer = (await response.json()) as T & { error?: string; error_description?: string }
    if (answer.error && !expected.includes(answer.error)) {
      throw new Error(
        answer.error === 'access_denied' ? 'Signing in was cancelled on GitHub.'
        : answer.error === 'expired_token' ? 'The code has expired. Try again.'
        : `GitHub: ${answer.error_description ?? answer.error}`,
      )
    }
    return answer
  }
}
