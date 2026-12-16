import { applyDiskContent, diskVersions, isModified, markSaved, modelText, modelVersion } from './canvas/models'
import { recordDiskChanges, recordSave, resetChanges } from './changes/changes'
import { useApp } from './store'

/** One source file as the main process reads it. */
export interface LoadedFile {
  path: string
  folder: string
  name: string
  language: string
  content: string
  mtimeMs: number
}

export interface OpenedFolder {
  name: string
  root: string
  files: LoadedFile[]
  total: number
  tooLarge: number
  unreadable: number
  watching: boolean
}

export interface WorkspaceChanges {
  changed: LoadedFile[]
  removed: string[]
}

export type SaveResult =
  | { status: 'saved'; mtimeMs: number }
  | { status: 'reloaded'; file: LoadedFile }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

export function trackFolder(files: LoadedFile[]): void {
  diskVersions.clear()
  for (const file of files) diskVersions.set(file.path, file.mtimeMs)
  resetChanges(files)
}

export const isOnDisk = (path: string) => diskVersions.has(path)

/**
 * Take over a new version from disk. Returns false when the file has unsaved
 * edits: those stay, and the old base version makes a later save ask first.
 */
export function acceptFromDisk(file: LoadedFile, force = false): boolean {
  if (!force && isModified(file.path) && modelText(file.path) !== file.content) return false
  applyDiskContent(file.path, file.content)
  diskVersions.set(file.path, file.mtimeMs)
  return true
}

const saving = new Map<string, Promise<boolean>>()

/** Write one buffer to disk. False when it was not saved. */
export function saveFile(path: string): Promise<boolean> {
  // A second Ctrl+S while the first is still writing must not race it.
  const running = saving.get(path)
  if (running) return running.then(() => (isModified(path) ? saveFile(path) : true))
  const request = write(path).finally(() => saving.delete(path))
  saving.set(path, request)
  return request
}

async function write(path: string): Promise<boolean> {
  const { notify } = useApp.getState()
  const content = modelText(path)
  const version = modelVersion(path)
  const mtimeMs = diskVersions.get(path)
  if (content === undefined || version === undefined || mtimeMs === undefined) return true
  const name = path.split(/[\\/]/).pop()
  const result: SaveResult = await window.canvas!.saveFile({ path, content, mtimeMs })
  switch (result.status) {
    case 'saved':
      diskVersions.set(path, result.mtimeMs)
      recordSave(path, content, result.mtimeMs)
      // Typing may have continued while the file was being written.
      markSaved(path, version)
      return true
    case 'reloaded':
      acceptFromDisk(result.file, true)
      recordDiskChanges({ changed: [result.file], removed: [] })
      return true
    case 'cancelled':
      return false
    default:
      notify(`Could not save ${name}: ${result.message}`)
      return false
  }
}

/** Save every modified file; stops at the first one that is not saved. */
export async function saveAll(): Promise<boolean> {
  for (const path of Object.keys(useApp.getState().unsaved)) {
    if (!(await saveFile(path))) return false
  }
  return true
}

export function describeFolder(opened: OpenedFolder): string | null {
  const n = (value: number) => value.toLocaleString('en')
  const left = opened.total - opened.files.length - opened.tooLarge - opened.unreadable
  const notes: string[] = []
  if (left > 0) {
    notes.push(`showing ${n(opened.files.length)} of ${n(opened.total)} files, the ones nearest the top folder`)
  }
  if (opened.tooLarge > 0) notes.push(`${n(opened.tooLarge)} skipped for being over 400 KB`)
  if (opened.unreadable > 0) notes.push(`${n(opened.unreadable)} skipped for not being UTF-8 text`)
  if (!opened.watching) notes.push('changes made by other programs will not show up')
  return notes.length > 0 ? `${opened.name}: ${notes.join('; ')}.` : null
}
