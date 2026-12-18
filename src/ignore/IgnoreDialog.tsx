import { useEffect, useMemo, useState } from 'react'
import { askClaude, forgetAll, setAuto, useIgnore } from './ignore'
import { projectOf } from './learn'

const count = (n: number, what = 'file') => `${n.toLocaleString('en')} ${what}${n === 1 ? '' : 's'}`

interface IgnoreDialogProps {
  /** Files on the canvas, inside the project, for Claude to look at. */
  files: string[]
  canAsk: boolean
  onIgnore: (paths: string[]) => void
  onKeep: (paths: string[]) => void
  onShow: (paths: string[]) => void
  onClose: () => void
}

/** Decide on files that look like noise, and look back at earlier decisions. */
export function IgnoreDialog({ files, canAsk, onIgnore, onKeep, onShow, onClose }: IgnoreDialogProps) {
  const groups = useIgnore((s) => s.groups)
  const memory = useIgnore((s) => s.memory)
  const root = useIgnore((s) => s.root)
  const ignored = root === null ? [] : projectOf(memory, root).ignored
  /** Suggested files the user has unticked. Guesses start unticked: only clear cases are picked for you. */
  const [off, setOff] = useState<ReadonlySet<string>>(
    () => new Set(groups.filter((g) => !g.sure && !g.reason.startsWith('Claude:')).flatMap((g) => g.paths)),
  )
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const all = useMemo(() => groups.flatMap((group) => group.paths), [groups])
  const picked = all.filter((path) => !off.has(path))

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const toggle = (paths: string[], on: boolean) =>
    setOff((before) => {
      const next = new Set(before)
      for (const path of paths) if (on) next.delete(path)
      else next.add(path)
      return next
    })

  const ask = async () => {
    setAsking(true)
    setNote(null)
    try {
      const found = await askClaude(files)
      setNote(found > 0 ? `Claude picked ${count(found)}.` : 'Claude found nothing to ignore.')
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error))
    } finally {
      setAsking(false)
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ignore" role="dialog" aria-modal="true" aria-label="Ignored files">
        <div className="modal__head">
          <h2>Ignored files</h2>
          <button type="button" className="modal__close" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <p className="ignore__intro">
          Ignored files stay in the Explorer and on disk. They come back to the canvas when you open them or Claude edits them.
        </p>

        <div className="ignore__list">
          {groups.map((group) => {
            const on = group.paths.filter((path) => !off.has(path)).length
            return (
              <details key={group.reason} className="ignore__group">
                <summary>
                  <input
                    type="checkbox"
                    aria-label={`Ignore: ${group.reason}`}
                    checked={on > 0}
                    ref={(el) => {
                      if (el) el.indeterminate = on > 0 && on < group.paths.length
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => toggle(group.paths, e.target.checked)}
                  />
                  <span>{group.reason}</span>
                  <span className="ignore__count">{count(group.paths.length)}</span>
                </summary>
                {group.paths.slice(0, 200).map((path) => (
                  <label key={path} className="ignore__file">
                    <input type="checkbox" checked={!off.has(path)} onChange={(e) => toggle([path], e.target.checked)} />
                    {path}
                  </label>
                ))}
                {group.paths.length > 200 && <p className="ignore__file">and {group.paths.length - 200} more</p>}
              </details>
            )
          })}
          {groups.length === 0 && <p className="ignore__none">Nothing on the canvas looks like it should be ignored.</p>}
        </div>

        {groups.length > 0 && (
          <div className="ignore__actions">
            <button type="button" className="button is-primary" disabled={picked.length === 0} onClick={() => onIgnore(picked)}>
              Ignore {count(picked.length)}
            </button>
            <button type="button" className="button" title="They will not be suggested again" onClick={() => onKeep(all)}>
              Keep all on the canvas
            </button>
          </div>
        )}

        {ignored.length > 0 && (
          <details className="ignore__group is-decided">
            <summary>
              <span>Ignored in this folder</span>
              <span className="ignore__count">{count(ignored.length)}</span>
              <button type="button" className="button" onClick={(e) => { e.preventDefault(); onShow(ignored) }}>Show all again</button>
            </summary>
            {ignored.slice(0, 500).map((path) => (
              <div key={path} className="ignore__file">
                <span>{path}</span>
                <button type="button" className="button" onClick={() => onShow([path])}>Show</button>
              </div>
            ))}
          </details>
        )}

        <div className="ignore__settings">
          <label>
            <input type="checkbox" checked={memory.auto} onChange={(e) => setAuto(e.target.checked)} />
            Ignore clear cases without asking
          </label>
          {canAsk && (
            <button
              type="button"
              className="button"
              disabled={asking || files.length === 0}
              onClick={() => void ask()}
              title={`Sends the names of ${count(files.length)}, not their text, to Claude through your own Claude Code`}
            >
              {asking ? 'Claude is looking…' : 'Ask Claude to look'}
            </button>
          )}
          <button type="button" className="button" title="What you hide and open teaches CanvasCode what to suggest. This is kept on this computer only." onClick={() => { forgetAll(); setNote('What was learned is forgotten.') }}>
            Forget what was learned
          </button>
        </div>
        {note && <p className="ignore__note" role="status">{note}</p>}
      </div>
    </div>
  )
}

/** In the Explorer: there is something to decide on. */
export function IgnoreBar({ onOpen }: { onOpen: () => void }) {
  const found = useIgnore((s) => (s.dismissed ? 0 : s.groups.reduce((sum, group) => sum + group.paths.length, 0)))
  const ignored = useIgnore((s) => (s.root === null ? 0 : projectOf(s.memory, s.root).ignored.length))
  if (found === 0 && ignored === 0) return null
  return (
    <div className="ignore-bar">
      <span>{found > 0 ? `Hide ${count(found)} you may not need?` : `${count(ignored)} ignored`}</span>
      <button type="button" className="changes__all" onClick={onOpen}>{found > 0 ? 'Review' : 'Show'}</button>
      {found > 0 && (
        <button type="button" className="changes__all" aria-label="Not now" title="Not now" onClick={() => useIgnore.setState({ dismissed: true })}>×</button>
      )}
    </div>
  )
}
