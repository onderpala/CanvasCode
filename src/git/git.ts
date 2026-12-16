import { create } from 'zustand'
import type { GitBranch, GitFile, GitStatus } from '../../electron/git'
import type { GitHubRepo, GitHubState } from '../../electron/github'
import { absorbChanges, onKept, settleChanges, setCommitted, useChanges } from '../changes/changes'
import { useApp } from '../store'
import type { OpenedFolder } from '../workspace'

export type { GitBranch, GitFile, GitHubRepo, GitHubState, GitStatus }

type Outcome<T> = Promise<{ ok: true; value: T } | { ok: false; message: string }>

export interface GitBridge {
  status: () => Outcome<GitStatus | null>
  committed: (paths: string[]) => Outcome<Record<string, string | null>>
  branches: () => Outcome<GitBranch[]>
  switchTo: (branch: string, create: boolean) => Outcome<string[]>
  fetch: () => Outcome<void>
  pull: () => Outcome<string[]>
  push: () => Outcome<void>
  commit: (files: string[], message: string) => Outcome<void>
  suggest: (files: string[]) => Outcome<string>
  init: () => Outcome<void>
  publish: (name: string, isPrivate: boolean) => Outcome<void>
  onChanged: (callback: () => void) => () => void
}

export interface GitHubBridge {
  state: () => Outcome<GitHubState>
  signIn: () => void
  cancel: () => void
  useGh: () => void
  signOut: () => void
  repos: () => Outcome<GitHubRepo[]>
  clone: (url: string) => Outcome<OpenedFolder | null>
  onState: (callback: (state: GitHubState) => void) => () => void
  onProgress: (callback: (line: string) => void) => () => void
}

interface GitStore {
  /** Off until the user turns to git in this folder: a repository's config can make git run programs. */
  active: boolean
  /** Undefined until known, null when the folder is in no repository. */
  status: GitStatus | null | undefined
  branches: GitBranch[]
  /** What is being done, to show and to keep a second one from starting. */
  busy: string | null
  error: string | null
  autoCommit: boolean
  autoPush: boolean
}

const SETTINGS = 'canvascode:git'

function readSettings(): { autoCommit: boolean; autoPush: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS) ?? '{}') as Record<string, unknown>
    return { autoCommit: saved.autoCommit === true, autoPush: saved.autoPush === true }
  } catch {
    return { autoCommit: false, autoPush: false }
  }
}

const CLOSED = { active: false, status: undefined, branches: [], busy: null, error: null }

export const useGit = create<GitStore>(() => ({ ...CLOSED, ...readSettings() }))
export const useGitHub = create<GitHubState>(() => ({ account: null, ghLogin: null, code: null, message: null }))

export function setGitSetting(patch: Partial<Pick<GitStore, 'autoCommit' | 'autoPush'>>): void {
  useGit.setState(patch)
  const { autoCommit, autoPush } = useGit.getState()
  try {
    localStorage.setItem(SETTINGS, JSON.stringify({ autoCommit, autoPush }))
  } catch {
    // Lasts until the app closes.
  }
}

/** Unwrap an answer from the main process; errors are thrown as text to show. */
async function value<T>(outcome: Outcome<T>): Promise<T> {
  const answer = await outcome
  if (!answer.ok) throw new Error(answer.message)
  return answer.value
}

const text = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Counts folders, so a slow answer about the last one is dropped. */
let folder = 0
let running = false
let again = false

async function refresh(): Promise<void> {
  if (!window.canvas || !useGit.getState().active) return
  if (running) {
    again = true
    return
  }
  running = true
  const asked = folder
  try {
    const status = await value(window.canvas.git.status())
    const branches = status ? await value(window.canvas.git.branches()) : []
    if (asked === folder) useGit.setState({ status, branches })
    if (status && useChanges.getState().since === 'commit') {
      const committed = await value(window.canvas.git.committed(status.files.map((f) => f.path)))
      if (asked === folder) setCommitted(committed)
    }
  } catch (error) {
    if (asked === folder) useGit.setState({ error: text(error) })
  } finally {
    running = false
    if (again) {
      again = false
      void refresh()
    }
  }
}

let timer: number | undefined

export function refreshGitSoon(): void {
  if (!useGit.getState().active) return
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void refresh(), 250)
}

/** The user turned to git: look at the repository, and ask the server what is new. */
export async function activateGit(): Promise<void> {
  if (useGit.getState().active) return refresh()
  useGit.setState({ active: true })
  const asked = folder
  await refresh()
  if (asked !== folder || !useGit.getState().status?.remote) return
  // Quietly: being offline is no reason for an error here.
  await window.canvas?.git.fetch()
  void refresh()
}

export function resetGit(): void {
  folder++
  useGit.setState(CLOSED)
}

/** Run one thing at a time, showing what it is and what went wrong. True when it worked. */
async function perform(label: string, action: () => Promise<unknown>): Promise<boolean> {
  if (useGit.getState().busy) return false
  const asked = folder
  useGit.setState({ busy: label, error: null })
  try {
    await action()
    return true
  } catch (error) {
    if (asked === folder) useGit.setState({ error: text(error) })
    return false
  } finally {
    if (asked === folder) {
      useGit.setState({ busy: null })
      await refresh()
    }
  }
}

const bridge = () => window.canvas!.git

/** Files git itself brought in are not changes for the user to settle. */
const moving = (action: () => Outcome<string[]>) => async () => absorbChanges(await value(action()))

export const git = {
  fetch: () => perform('Checking for new commits…', () => value(bridge().fetch())),
  pull: () => perform('Pulling…', moving(() => bridge().pull())),
  push: () => perform('Pushing…', () => value(bridge().push())),
  switchTo: (branch: string, create = false) =>
    perform(`Switching to ${branch}…`, moving(() => bridge().switchTo(branch, create))),
  init: () => perform('Creating a repository…', () => value(bridge().init())),
  publish: (name: string, isPrivate: boolean) =>
    perform('Publishing to GitHub…', () => value(bridge().publish(name, isPrivate))),
  commit: (files: string[], message: string, push: boolean) =>
    perform(push ? 'Committing and pushing…' : 'Committing…', async () => {
      await value(bridge().commit(files, message))
      // Committed is as good as kept.
      settleChanges(files)
      if (push) await value(bridge().push())
    }),
  suggest: async (files: string[]): Promise<string | null> => {
    let message: string | null = null
    await perform('Claude is writing a message…', async () => {
      message = await value(bridge().suggest(files))
    })
    return message
  },
}

/** A plain message for commits made without asking for one. */
export function plainMessage(files: GitFile[]): string {
  const verb = files.every((f) => f.kind === 'new') ? 'Add' : files.every((f) => f.kind === 'deleted') ? 'Delete' : 'Update'
  const names = files.slice(0, 2).map((f) => f.relative.split('/').pop())
  const more = files.length - names.length
  if (more > 0) return `${verb} ${names.join(', ')} and ${more} more ${more === 1 ? 'file' : 'files'}`
  return `${verb} ${names.join(' and ')}`
}

let keeping = Promise.resolve()

async function commitKept(paths: string[]): Promise<void> {
  const { autoCommit, autoPush } = useGit.getState()
  if (!autoCommit || !window.canvas) return
  const asked = folder
  useGit.setState({ active: true })
  // Let a commit in progress finish, so this one is not dropped.
  while (useGit.getState().busy) await new Promise((resolve) => setTimeout(resolve, 100))
  await refresh()
  const { status } = useGit.getState()
  if (asked !== folder || !status) return
  const kept = new Set(paths)
  const files = status.files.filter((f) => kept.has(f.path) && f.kind !== 'conflict')
  if (files.length === 0 || status.merging) return
  const done = await git.commit(files.map((f) => f.path), plainMessage(files), autoPush && !!status.remote)
  const { error } = useGit.getState()
  if (!done && error) useApp.getState().notify(`The kept changes were not committed or pushed: ${error}`)
}

/** Keep the git state up to date. Returns a function that stops it. */
export function startGit(): () => void {
  const { canvas } = window
  if (!canvas) return () => {}
  void value(canvas.github.state()).then((state) => useGitHub.setState(state)).catch(() => {})
  window.addEventListener('focus', refreshGitSoon)
  const stops = [
    canvas.git.onChanged(refreshGitSoon),
    canvas.github.onState((state) => useGitHub.setState(state)),
    onKept((paths) => (keeping = keeping.then(() => commitKept(paths)).catch(() => {}))),
    // A save by the user, which is not reported as a change on disk.
    useApp.subscribe((s, prev) => {
      if (s.unsaved !== prev.unsaved) refreshGitSoon()
    }),
    useChanges.subscribe((s, prev) => {
      if (s.since !== prev.since && s.since === 'commit') void activateGit()
    }),
  ]
  return () => {
    window.removeEventListener('focus', refreshGitSoon)
    stops.forEach((stop) => stop())
  }
}

export const listRepos = () => value(window.canvas!.github.repos())
export const cloneRepo = (url: string) => value(window.canvas!.github.clone(url))
