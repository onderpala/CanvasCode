import { monaco } from '../monaco/setup'
import { useApp } from '../store'

let reportQueued = false

/** Deferred: models are created while nodes render, when store writes are not allowed. */
function reportModels(): void {
  if (reportQueued) return
  reportQueued = true
  queueMicrotask(() => {
    reportQueued = false
    if (useApp.getState().stats.models !== models.size) {
      useApp.getState().setStats({ models: models.size })
    }
  })
}

/**
 * One Monaco model per file path, shared by every node showing that file.
 *
 * This is the whole reason the pool works: models hold the text, editors hold
 * the view. Two canvas nodes pointing at the same path get the same buffer, so
 * edits in one appear in the other for free — no sync layer, no divergence.
 */
const models = new Map<string, monaco.editor.ITextModel>()

type ChangeListener = (path: string) => void
const changeListeners = new Set<ChangeListener>()

/** Notified with the file path whenever a shared buffer is edited. */
export function onModelChange(listener: ChangeListener): () => void {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

const creationListeners = new Set<ChangeListener>()

/** Notified with the file path when a file gets a buffer. */
export function onModelCreated(listener: ChangeListener): () => void {
  creationListeners.add(listener)
  return () => creationListeners.delete(listener)
}

/**
 * Version of each buffer that matches the disk. Monaco's alternative version id
 * returns to an earlier value on undo, so undoing back to the saved text counts
 * as unmodified.
 */
const savedVersions = new Map<string, number>()

export function isModified(path: string): boolean {
  const model = peekModel(path)
  return !!model && model.getAlternativeVersionId() !== savedVersions.get(path)
}

/**
 * Version on disk each file's buffer is based on; saving compares against it.
 * The sample board has no entries: its edits have nowhere to go.
 */
export const diskVersions = new Map<string, number>()

function reportModified(path: string): void {
  useApp.getState().setUnsaved(path, diskVersions.has(path) && isModified(path))
}

export const modelVersion = (path: string) => peekModel(path)?.getAlternativeVersionId()

/** Text to write to disk, with the file's own line endings and byte order mark. */
export const modelText = (path: string) =>
  peekModel(path)?.getValue(monaco.editor.EndOfLinePreference.TextDefined, true)

export function markSaved(path: string, version: number): void {
  savedVersions.set(path, version)
  reportModified(path)
}

/**
 * Bring an open buffer in line with the disk. Only the part that differs is
 * replaced, so cursors elsewhere stay put and the change can be undone.
 */
export function applyDiskContent(path: string, content: string): void {
  const model = peekModel(path)
  if (!model) return
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  if (model.getEOL() !== eol && content.includes('\n')) {
    model.pushEOL(eol === '\n' ? monaco.editor.EndOfLineSequence.LF : monaco.editor.EndOfLineSequence.CRLF)
  }
  editText(model, content)
  markSaved(path, model.getAlternativeVersionId())
}

/** Replace the part of a buffer that differs, as one step that can be undone. */
export function editText(model: monaco.editor.ITextModel, content: string): void {
  const eol = model.getEOL()
  const next = content.replace(/^\uFEFF/, '').replace(/\r\n|\r|\n/g, eol)
  const current = model.getValue()
  if (current !== next) {
    const shortest = Math.min(current.length, next.length)
    let start = 0
    while (start < shortest && current[start] === next[start]) start++
    let end = 0
    while (
      end < shortest - start &&
      current[current.length - 1 - end] === next[next.length - 1 - end]
    ) {
      end++
    }
    // Never cut a line ending in half.
    if (start > 0 && current[start - 1] === '\r') start--
    if (end > 0 && current[current.length - end] === '\n' && eol === '\r\n') end--
    model.pushStackElement()
    model.pushEditOperations(
      [],
      [
        {
          range: monaco.Range.fromPositions(
            model.getPositionAt(start),
            model.getPositionAt(current.length - end),
          ),
          text: next.slice(start, next.length - end),
        },
      ],
      () => null,
    )
    model.pushStackElement()
  }
}

/** The buffer for `path` if something has opened it; never creates one. */
export function peekModel(path: string): monaco.editor.ITextModel | undefined {
  const model = models.get(path)
  return model && !model.isDisposed() ? model : undefined
}

export function getModel(path: string, content: string, language: string): monaco.editor.ITextModel {
  const existing = models.get(path)
  if (existing && !existing.isDisposed()) return existing

  // Uri.from encodes the path (spaces, '#', '?', backslashes) — Uri.parse would
  // treat those characters as URI syntax.
  const uri = monaco.Uri.from({
    scheme: 'inmemory',
    // No leading slash on absolute paths: the TypeScript worker collapses
    // `//` and then cannot find the file it was asked about.
    path: `/canvas/${path.replace(/\\/g, '/').replace(/^\/+/, '')}`,
  })
  const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(content, language, uri)
  models.set(path, model)
  savedVersions.set(path, model.getAlternativeVersionId())
  // Released with the model when it is disposed.
  model.onDidChangeContent(() => {
    reportModified(path)
    changeListeners.forEach((listener) => listener(path))
  })
  reportModels()
  creationListeners.forEach((listener) => listener(path))
  return model
}

/** A buffer cannot change its name, so the text moves to a new one. The old one goes with its last card. */
export function moveModel(from: string, to: string, onDisk: string, language: string): void {
  const old = peekModel(from)
  if (!old || from === to) return
  const text = isModified(from) ? old.getValue() : null
  const model = getModel(to, onDisk, language)
  if (text !== null) editText(model, text)
}

export function pathOfModel(model: monaco.editor.ITextModel): string | null {
  for (const [path, candidate] of models) if (candidate === model) return path
  return null
}

export function modelCount(): number {
  return models.size
}

/**
 * Dispose every model. Called when the board is reset or a new folder replaces
 * the current one, so a path that repeats (e.g. `node-0` or a relative path)
 * gets its source content again instead of a stale buffer from the old board.
 */
export function resetModels(): void {
  for (const model of models.values()) {
    if (!model.isDisposed()) model.dispose()
  }
  models.clear()
  savedVersions.clear()
  useApp.getState().clearUnsaved()
  reportModels()
}

/** Drop models no node references any more. */
export function disposeUnreferenced(referenced: Set<string>): void {
  for (const [path, model] of models) {
    if (referenced.has(path)) continue
    if (!model.isDisposed()) model.dispose()
    models.delete(path)
    savedVersions.delete(path)
    useApp.getState().setUnsaved(path, false)
  }
  reportModels()
}
