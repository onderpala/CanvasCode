import { useState } from 'react'
import { useApp } from '../store'
import { changeKind, useChanges } from './changes'

/**
 * Files changed by Claude or another program, listed over the canvas instead of
 * moving it to each one. A click goes to a file; the outlines on the cards stay.
 */
export function ChangeTray({ onOpen, onReview }: { onOpen: (path: string) => void; onReview: (path: string) => void }) {
  const on = useApp((s) => !!s.plugins['change-highlights'])
  const byPath = useChanges((s) => s.byPath)
  const since = useChanges((s) => s.since)
  const [open, setOpen] = useState(false)
  /** The list as it was when put away; it comes back with the next change. */
  const [dismissed, setDismissed] = useState<object | null>(null)
  const changes = Object.values(byPath).sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0))
  if (!on || since !== 'open' || changes.length === 0 || dismissed === byPath) return null

  return (
    <div className={`change-tray${open ? ' is-open' : ''}`}>
      <div className="change-tray__head">
        <button type="button" className="change-tray__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="change-tray__dot" />
          {changes.length === 1 ? '1 file changed' : `${changes.length} files changed`}
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        </button>
        <button type="button" className="change-tray__close" aria-label="Put the list away until the next change" title="Put away until the next change" onClick={() => { setDismissed(byPath); setOpen(false) }}>×</button>
      </div>
      {open && (
        <ul>
          {changes.map((change) => {
            const kind = changeKind(change)
            return (
              <li key={change.path}>
                <button type="button" title={change.path} disabled={kind === 'deleted'} onClick={() => onOpen(change.path)}>
                  <span className={`change-letter is-${kind}`}>{kind === 'new' ? 'A' : kind === 'deleted' ? 'D' : 'M'}</span>
                  <span className="change-tray__name">{change.name}</span>
                  <span className="change-tray__folder">{change.folder}</span>
                </button>
                <span className="change-tray__count">
                  {change.added > 0 && <span className="is-added">+{change.added}</span>}
                  {change.removed > 0 && <span className="is-removed">−{change.removed}</span>}
                </span>
                <button type="button" className="change-tray__diff" title="Show what changed" onClick={() => onReview(change.path)}>Diff</button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
