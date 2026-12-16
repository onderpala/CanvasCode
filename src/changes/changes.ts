import { create } from 'zustand'
import type { LoadedFile, WorkspaceChanges } from '../workspace'
import { countChangedLines, diffLines } from './lineDiff'

/** A file that differs from an earlier version of it. */
export interface Change {
  path: string
  folder: string
  name: string
  language: string
  /** The earlier text; null when the file is new. */
  before: string | null
  /** Text on disk now; null when the file was deleted. */
  after: string | null
  mtimeMs: number | null
  added: number
  removed: number
}

export type ChangeKind = 'new' | 'modified' | 'deleted'

/**
 * What files are compared with. 'open': how they were when the folder was opened
 * or last kept, for changes made by other programs, usually Claude. 'commit': the
 * last commit, whoever made the change.
 */
export type Since = 'open' | 'commit'

export const changeKind = (change: Change): ChangeKind =>
  change.before === null ? 'new' : change.after === null ? 'deleted' : 'modified'

type Changes = Readonly<Record<string, Change>>

export const useChanges = create<{ byPath: Changes; since: Since; unsettled: number }>(() => ({
  byPath: {}, since: 'open', unsettled: 0,
}))

/** Every file as it is on disk. Shares its strings with the board. */
const disk = new Map<string, LoadedFile>()
/** The last version of files that were deleted since. */
const deleted = new Map<string, LoadedFile>()
let sinceOpen: Changes = {}
let sinceCommit: Changes = {}
/** Files git is about to report, or just did, until the given time. */
const absorbing = new Map<string, number>()
/** Longer than it takes for a change on disk to be noticed and read. */
const ABSORB_MS = 5000

function publish(): void {
  const { since } = useChanges.getState()
  useChanges.setState({
    byPath: since === 'open' ? sinceOpen : sinceCommit,
    unsettled: Object.keys(sinceOpen).length,
  })
}

export function setSince(since: Since): void {
  useChanges.setState({ since })
  publish()
}

export function resetChanges(files: LoadedFile[]): void {
  disk.clear()
  deleted.clear()
  absorbing.clear()
  for (const file of files) disk.set(file.path, file)
  sinceOpen = {}
  sinceCommit = {}
  useChanges.setState({ since: 'open' })
  publish()
}

function compare(file: LoadedFile, before: string | null, isDeleted: boolean): Change | null {
  const after = isDeleted ? null : file.content
  if (before === after) return null
  const { path, folder, name, language } = file
  return {
    path, folder, name, language, before, after, mtimeMs: isDeleted ? null : file.mtimeMs,
    ...countChangedLines(diffLines(before, after)),
  }
}

function put(changes: Record<string, Change>, file: LoadedFile, before: string | null, isDeleted: boolean): void {
  const change = compare(file, before, isDeleted)
  if (change) changes[file.path] = change
  // Back to the start, by an undo or otherwise: nothing left to settle.
  else delete changes[file.path]
}

/** The first line that differs between the disk as last seen and a new version of a file. */
export function firstNewLine(file: LoadedFile): number | null {
  return diffLines(disk.get(file.path)?.content ?? null, file.content)[0]?.start ?? null
}

/** Note what another program did to the files. */
export function recordDiskChanges({ changed, removed }: WorkspaceChanges): void {
  const next = { ...sinceOpen }
  const absorb = (path: string) => !next[path] && (absorbing.get(path) ?? 0) > Date.now()
  const beforeOf = (path: string) => {
    const change = next[path]
    return change ? change.before : (disk.get(path)?.content ?? null)
  }
  for (const file of changed) {
    if (!absorb(file.path)) put(next, file, beforeOf(file.path), false)
    disk.set(file.path, file)
    deleted.delete(file.path)
  }
  for (const path of removed) {
    const file = disk.get(path)
    if (!file || changed.some((c) => c.path === path)) continue
    if (!absorb(path)) put(next, file, beforeOf(path), true)
    disk.delete(path)
    deleted.set(path, file)
  }
  sinceOpen = next
  publish()
}

/** Files got another name in the app, which is no change to settle. */
export function moveChanges(moved: Array<{ from: string; file: LoadedFile }>): void {
  const next = { ...sinceOpen }
  for (const { from, file } of moved) {
    const change = next[from]
    delete next[from]
    disk.delete(from)
    disk.set(file.path, file)
    if (change) put(next, file, change.before, false)
  }
  sinceOpen = next
  publish()
}

/** The user's own save is no change to settle, but can add to one. */
export function recordSave(path: string, content: string, mtimeMs: number): void {
  const known = disk.get(path) ?? deleted.get(path)
  if (!known) return
  const file = { ...known, content, mtimeMs }
  disk.set(path, file)
  deleted.delete(path)
  const change = sinceOpen[path]
  if (!change) return
  const next = { ...sinceOpen }
  put(next, file, change.before, false)
  sinceOpen = next
  publish()
}

/**
 * Files that differ between two commits, after git moved from one to the other.
 * Their new versions are the starting point, whether already noticed or not.
 */
export function absorbChanges(paths: string[]): void {
  const until = Date.now() + ABSORB_MS
  const next = { ...sinceOpen }
  for (const path of paths) {
    absorbing.set(path, until)
    delete next[path]
  }
  sinceOpen = next
  publish()
}

/** The files as they are now are the new starting point. */
export function settleChanges(paths: string[]): void {
  const next = { ...sinceOpen }
  for (const path of paths) delete next[path]
  sinceOpen = next
  publish()
}

type KeptListener = (paths: string[]) => void
const keptListeners = new Set<KeptListener>()

export function onKept(listener: KeptListener): () => void {
  keptListeners.add(listener)
  return () => keptListeners.delete(listener)
}

/** The user accepts changes. */
export function keepChanges(paths: string[]): void {
  settleChanges(paths)
  keptListeners.forEach((listener) => listener(paths))
}

/** Take over which files differ from the last commit, given their text in it. */
export function setCommitted(committed: Readonly<Record<string, string | null>>): void {
  const next: Record<string, Change> = {}
  for (const [path, before] of Object.entries(committed)) {
    const file = disk.get(path) ?? deleted.get(path)
    if (!file) continue
    const gone = !disk.has(path)
    const known = sinceCommit[path]
    // The same object when nothing changed, so its card is not drawn again.
    const same = known && known.before === before && known.after === (gone ? null : file.content) &&
      known.mtimeMs === (gone ? null : file.mtimeMs)
    const change = same ? known : compare(file, before, gone)
    if (change) next[path] = change
  }
  sinceCommit = next
  publish()
}
