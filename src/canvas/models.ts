import { monaco } from '../monaco/setup'
import { useApp } from '../store'

function reportModels(): void {
  useApp.getState().setStats({ models: models.size })
}

/**
 * One Monaco model per file path, shared by every node showing that file.
 *
 * This is the whole reason the pool works: models hold the text, editors hold
 * the view. Two canvas nodes pointing at the same path get the same buffer, so
 * edits in one appear in the other for free — no sync layer, no divergence.
 */
const models = new Map<string, monaco.editor.ITextModel>()

export function getModel(path: string, content: string, language: string): monaco.editor.ITextModel {
  const existing = models.get(path)
  if (existing && !existing.isDisposed()) return existing

  // Uri.from encodes the path (spaces, '#', '?', backslashes) — Uri.parse would
  // treat those characters as URI syntax.
  const uri = monaco.Uri.from({
    scheme: 'inmemory',
    path: `/canvas/${path.replace(/\\/g, '/')}`,
  })
  const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(content, language, uri)
  models.set(path, model)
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
