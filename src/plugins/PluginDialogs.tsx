import { useEffect, useState, type ReactNode } from 'react'

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal plugin-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal__head">
          <h2>{title}</h2>
          <button type="button" className="modal__close" aria-label="Close" onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

interface CreateDialogProps {
  /** Throws when it did not work. */
  onCreate: (name: string, request: string, withClaude: boolean) => Promise<void>
  onClose: () => void
}

export function CreateDialog({ onCreate, onClose }: CreateDialogProps) {
  const [name, setName] = useState('')
  const [request, setRequest] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const create = async (withClaude: boolean) => {
    setBusy(true)
    setProblem(null)
    try {
      await onCreate(name, request, withClaude)
      onClose()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
      setBusy(false)
    }
  }
  const named = name.trim() !== ''
  return (
    <Dialog title="Create a plugin" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (named && request.trim()) void create(true)
        }}
      >
        <label>
          Name
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <input autoFocus value={name} maxLength={60} placeholder="Markdown Preview" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          What should it do?
          <textarea
            value={request}
            rows={5}
            placeholder="Show the selected Markdown file as formatted text, and keep it up to date while I type."
            onChange={(e) => setRequest(e.target.value)}
          />
        </label>
        <p className="plugin-dialog__note">
          Claude writes it in a terminal next to your work, with your own Claude Code. It gets your text together with
          everything about writing plugins. The plugin is on from the start and
          reloads each time a file of it is saved. It can read the files in the folder you have open; anything more, it has to ask for.
        </p>
        {problem && <p className="plugin-card__problem" role="alert">{problem}</p>}
        <div className="plugin-dialog__actions">
          <button type="submit" className="button is-primary" disabled={busy || !named || !request.trim()}>Create with Claude</button>
          <button type="button" className="button" disabled={busy || !named} onClick={() => void create(false)}>Create a starting point only</button>
        </div>
      </form>
    </Dialog>
  )
}

interface InstallDialogProps {
  onInstall: (address: string | null) => Promise<boolean>
  onClose: () => void
}

export function InstallDialog({ onInstall, onClose }: InstallDialogProps) {
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [line, setLine] = useState<string | null>(null)
  useEffect(() => window.canvas?.plugins.onProgress(setLine), [])
  const install = async (from: string | null) => {
    setBusy(true)
    setLine(null)
    try {
      if (await onInstall(from)) onClose()
    } catch (error) {
      setLine(error instanceof Error ? error.message : String(error))
    }
    setBusy(false)
  }
  return (
    <Dialog title="Install a plugin" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (address.trim()) void install(address.trim())
        }}
      >
        <label>
          Address of its repository
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <input autoFocus value={address} placeholder="https://github.com/owner/plugin" spellCheck={false} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <p className="plugin-dialog__note">
          It stays off until you turn it on, and its card shows what it may do. Plugins are made by other people: install the ones you trust.
        </p>
        {line && <p className="plugin-dialog__note" role="status">{line}</p>}
        <div className="plugin-dialog__actions">
          <button type="submit" className="button is-primary" disabled={busy || !address.trim()}>{busy ? 'Installing…' : 'Install'}</button>
          <button type="button" className="button" disabled={busy} onClick={() => void install(null)}>Install from a folder…</button>
        </div>
      </form>
    </Dialog>
  )
}
