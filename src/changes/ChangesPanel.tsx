import { useApp } from '../store'
import { changeKind, keepChanges, useChanges, type Change } from './changes'

export const KIND_LETTER = { new: 'A', modified: 'M', deleted: 'D' } as const
const KIND_TITLE = { new: 'New file', modified: 'Changed', deleted: 'Deleted' } as const

/** Put files back to how they were. The record follows once the disk reports it. */
export async function undoChanges(paths: string[]): Promise<void> {
  const { byPath } = useChanges.getState()
  const changes = paths.flatMap((path) => byPath[path] ?? [])
  if (changes.length === 0) return
  const problem = await window.canvas?.restoreFiles(
    changes.map(({ path, before, mtimeMs }) => ({ path, content: before, mtimeMs })),
  )
  if (problem) useApp.getState().notify(problem)
}

/** Files changed by Claude or another program, to keep or undo. */
export function ChangesPanel({ onOpen }: { onOpen: (path: string) => void }) {
  const byPath = useChanges((s) => s.byPath)
  const changes = Object.values(byPath)
  if (changes.length === 0) return null
  const paths = changes.map((change) => change.path)
  return (
    <section className="changes" aria-label="Changed files">
      <div className="changes__head">
        <span className="changes__title">
          {changes.length.toLocaleString('en')} changed {changes.length === 1 ? 'file' : 'files'}
        </span>
        <button type="button" className="changes__all" onClick={() => void undoChanges(paths)}>
          Undo all
        </button>
        <button type="button" className="changes__all" onClick={() => keepChanges(paths)}>
          Keep all
        </button>
      </div>
      <div className="changes__list">
        {changes.map((change) => (
          <Row key={change.path} change={change} onOpen={onOpen} />
        ))}
      </div>
    </section>
  )
}

function Row({ change, onOpen }: { change: Change; onOpen: (path: string) => void }) {
  const { path, name, folder, added, removed } = change
  const kind = changeKind(change)
  return (
    <div className="changes__row" title={path}>
      <button type="button" className="changes__file" disabled={kind === 'deleted'} onClick={() => onOpen(path)}>
        <span className={`change-letter is-${kind}`} title={KIND_TITLE[kind]}>
          {KIND_LETTER[kind]}
        </span>
        <span className="changes__name">{name}</span>
        <span className="changes__folder">{folder}</span>
        {added > 0 && <span className="changes__added">+{added}</span>}
        {removed > 0 && <span className="changes__removed">−{removed}</span>}
      </button>
      <button
        type="button"
        className="changes__button"
        title="Undo the changes"
        aria-label={`Undo the changes to ${name}`}
        onClick={() => void undoChanges([path])}
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5.5 3 2.5 6l3 3M3 6h6.5a3.5 3.5 0 0 1 0 7H6" />
        </svg>
      </button>
      <button
        type="button"
        className="changes__button"
        title="Keep the changes"
        aria-label={`Keep the changes to ${name}`}
        onClick={() => keepChanges([path])}
      >
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m3 8.5 3.2 3.2L13 5" />
        </svg>
      </button>
    </div>
  )
}
