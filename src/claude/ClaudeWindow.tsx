import { useEffect, useRef } from 'react'
import { usePreview } from '../preview/preview'
import { claudeTerminal, setFollow, useClaude } from './session'

interface ClaudeWindowProps {
  /** The opened folder, or null on the sample board. */
  folder: string | null
  selectedCount: number
  onOpenFolder: () => void
  onCanvas: boolean
}

export function ClaudeWindow({ folder, selectedCount, onOpenFolder, onCanvas }: ClaudeWindowProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const status = useClaude((s) => s.status)
  const message = useClaude((s) => s.message)
  const follow = useClaude((s) => s.follow)

  useEffect(() => claudeTerminal().mount(hostRef.current!, onCanvas), [onCanvas])
  const element = usePreview((p) => p.picked !== null)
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
              {attachedNote(selectedCount, element)}
            </span>
            <label className="claude__follow" title="Move the canvas to each file Claude edits. Off: changed files are only outlined, and listed over the canvas.">
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => setFollow(e.target.checked)}
              />
              Follow edits
            </label>
          </>
        )}
      </div>
    </div>
  )
}

function attachedNote(files: number, element: boolean): string {
  if (files === 0 && !element) return 'Select cards to point Claude to them'
  const parts = [
    ...(files > 0 ? [`${files.toLocaleString('en')} selected ${files === 1 ? 'file' : 'files'}`] : []),
    ...(element ? ['the picked element'] : []),
  ]
  return `${parts.join(' and ').replace(/^t/, 'T')} ${files > 1 || parts.length > 1 ? 'go' : 'goes'} with your message`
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
