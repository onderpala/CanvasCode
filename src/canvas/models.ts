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
  // Released with the model when it is disposed.
  model.onDidChangeContent(() => changeListeners.forEach((listener) => listener(path)))
  reportModels()
  return model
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
  reportModels()
}

/** Drop models no node references any more. */
export function disposeUnreferenced(referenced: Set<string>): void {
  for (const [path, model] of models) {
    if (referenced.has(path)) continue
    if (!model.isDisposed()) model.dispose()
    models.delete(path)
  }
  reportModels()
}
