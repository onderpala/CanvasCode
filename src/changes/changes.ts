import { create } from 'zustand'
import type { LoadedFile, WorkspaceChanges } from '../workspace'
import { countChangedLines, diffLines } from './lineDiff'

/** A file that another program, usually Claude, changed and the user has not settled yet. */
export interface Change {
  path: string
  folder: string
  name: string
  language: string
  /** Text before the first change; null when the file is new. */
  before: string | null
  /** Text on disk now; null when the file was deleted. */
  after: string | null
  mtimeMs: number | null
  added: number
  removed: number
}

export type ChangeKind = 'new' | 'modified' | 'deleted'

export const changeKind = (change: Change): ChangeKind =>
  change.before === null ? 'new' : change.after === null ? 'deleted' : 'modified'

export const useChanges = create<{ byPath: Readonly<Record<string, Change>> }>(() => ({ byPath: {} }))

/** Every file as it is on disk. Shares its strings with the board. */
const disk = new Map<string, LoadedFile>()

export function resetChanges(files: LoadedFile[]): void {
  disk.clear()
  for (const file of files) disk.set(file.path, file)
  useChanges.setState({ byPath: {} })
}

function put(byPath: Record<string, Change>, file: LoadedFile, before: string | null, deleted: boolean): void {
  const after = deleted ? null : file.content
  // Back to the start, by an undo or otherwise: nothing left to settle.
  if (before === after) delete byPath[file.path]
  else {
    const { path, folder, name, language } = file
    const mtimeMs = deleted ? null : file.mtimeMs
    byPath[path] = {
      path, folder, name, language, before, after, mtimeMs,
      ...countChangedLines(diffLines(before, after)),
    }
  }
}

/** The first line that differs between the disk as last seen and a new version of a file. */
export function firstNewLine(file: LoadedFile): number | null {
  return diffLines(disk.get(file.path)?.content ?? null, file.content)[0]?.start ?? null
}

/** Note what another program did to the files. */
export function recordDiskChanges({ changed, removed }: WorkspaceChanges): void {
  const byPath = { ...useChanges.getState().byPath }
  const beforeOf = (path: string) => {
    const change = byPath[path]
    return change ? change.before : (disk.get(path)?.content ?? null)
  }
  for (const file of changed) {
    put(byPath, file, beforeOf(file.path), false)
    disk.set(file.path, file)
  }
  for (const path of removed) {
    const file = disk.get(path)
    if (!file || changed.some((c) => c.path === path)) continue
    put(byPath, file, beforeOf(path), true)
    disk.delete(path)
  }
  useChanges.setState({ byPath })
}

/** The user's own save is no change to settle, but can add to one. */
export function recordSave(path: string, content: string, mtimeMs: number): void {
  const { byPath } = useChanges.getState()
  const change = byPath[path]
  const known = disk.get(path) ?? (change && { path, folder: change.folder, name: change.name, language: change.language, content, mtimeMs })
  if (!known) return
  const file = { ...known, content, mtimeMs }
  disk.set(path, file)
  if (!change) return
  const next = { ...byPath }
  put(next, file, change.before, false)
  useChanges.setState({ byPath: next })
}

/** Accept changes: the files as they are now are the new starting point. */
export function keepChanges(paths: string[]): void {
  const byPath = { ...useChanges.getState().byPath }
  for (const path of paths) delete byPath[path]
  useChanges.setState({ byPath })
}
