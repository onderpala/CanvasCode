import { useEffect, useRef } from 'react'
import { claudeTerminal, useClaude } from './session'

export const CLAUDE_WINDOW = 'claude'

interface ClaudeWindowProps {
  /** The opened folder, or null on the sample board. */
  folder: string | null
  selectedCount: number
  onOpenFolder: () => void
}

export function ClaudeWindow({ folder, selectedCount, onOpenFolder }: ClaudeWindowProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const status = useClaude((s) => s.status)
  const message = useClaude((s) => s.message)
  const follow = useClaude((s) => s.follow)

  useEffect(() => claudeTerminal().mount(hostRef.current!), [])
  useEffect(() => {
    if (folder && status === 'off') void claudeTerminal().start(false)
  }, [folder, status])

  const start = (resume: boolean) => () => void claudeTerminal().start(resume)

  return (
    <div className="claude">
      <div className="claude__host" ref={hostRef} />
      {!folder && (
        <div className="claude__cover">
          <p>Claude Code works in a folder on your computer.</p>
          <button type="button" className="button" onClick={onOpenFolder}>
            Open Folder…
          </button>
        </div>
      )}
      {folder && status === 'missing' && (
        <div className="claude__cover">
          <p>
            Claude Code is not installed, or CanvasCode cannot find it. Install it from
            code.claude.com, then try again.
          </p>
          <button type="button" className="button" onClick={start(false)}>
            Try again
          </button>
        </div>
      )}
      {folder && status === 'failed' && (
        <div className="claude__cover">
          <p>Claude Code did not start: {message}</p>
          <button type="button" className="button" onClick={start(false)}>
            Try again
          </button>
        </div>
      )}
      <div className="claude__foot">
        {status === 'ended' ? (
          <>
            <span className="claude__note">Claude Code has ended.</span>
            <button type="button" className="button" onClick={start(true)}>
              Continue conversation
            </button>
            <button type="button" className="button" onClick={start(false)}>
              New conversation
            </button>
          </>
        ) : (
          <>
            <span className="claude__note">
              {selectedCount === 0
                ? 'Select cards to point Claude to them'
                : `${selectedCount.toLocaleString('en')} selected ${selectedCount === 1 ? 'file goes' : 'files go'} with your message`}
            </span>
            <label className="claude__follow" title="Move the canvas to the file Claude is editing">
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => useClaude.setState({ follow: e.target.checked })}
              />
              Follow edits
            </label>
          </>
        )}
      </div>
    </div>
  )
}

const ACTIVITY = { idle: 'Ready', working: 'Working…', waiting: 'Waiting for you' } as const

/** What Claude is doing, for a title bar or button. Nothing while it is not running. */
export function ClaudeStatus({ label = false }: { label?: boolean }) {
  const running = useClaude((s) => s.status === 'running')
  const activity = useClaude((s) => s.activity)
  const editing = useClaude((s) => s.editing[0]?.split(/[\\/]/).pop())
  if (!running) return null
  const text = editing && activity === 'working' ? `Editing ${editing}` : ACTIVITY[activity]
  return (
    <span className={`claude-status is-${activity}`} title={text}>
      {label && text}
    </span>
  )
}
