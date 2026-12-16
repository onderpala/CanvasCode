import { useEffect, useMemo, useState } from 'react'
import type { OpenedFolder } from '../workspace'
import { cloneRepo, listRepos, useGitHub, type GitHubRepo } from './git'

const isAddress = (text: string) => /^(https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(text)

const ago = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
function since(date: string): string {
  const days = Math.round((Date.parse(date) - Date.now()) / 86_400_000)
  if (Number.isNaN(days)) return ''
  if (days > -30) return ago.format(days, 'day')
  return days > -365 ? ago.format(Math.round(days / 30), 'month') : ago.format(Math.round(days / 365), 'year')
}

interface GitHubDialogProps {
  onClose: () => void
  onOpened: (opened: OpenedFolder) => void
}

/** Sign in to GitHub, then pick a repository to download and open. */
export function GitHubDialog({ onClose, onOpened }: GitHubDialogProps) {
  const account = useGitHub((s) => s.account)
  const [query, setQuery] = useState('')
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && progress === null) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, progress])
  useEffect(() => window.canvas?.github.onProgress(setProgress), [])

  const download = async (url: string) => {
    setError(null)
    setProgress('Choose a folder…')
    try {
      const opened = await cloneRepo(url)
      if (opened) onOpened(opened)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setProgress(null)
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={() => progress === null && onClose()}>
      <div className="modal github" role="dialog" aria-modal="true" aria-label="GitHub" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal__head">
          <h2>{account ? 'Open from GitHub' : 'Sign in to GitHub'}</h2>
          <button type="button" className="modal__close" aria-label="Close" disabled={progress !== null} onClick={onClose}>×</button>
        </div>
        {!account && <SignIn />}
        <div className="github__search">
          <input autoFocus={!!account} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search or address"
            placeholder={account ? 'Search your repositories, or paste an address' : 'Or paste the address of a public repository'}
            onKeyDown={(e) => { if (e.key === 'Enter' && isAddress(query.trim()) && progress === null) void download(query.trim()) }} />
          {isAddress(query.trim()) && (
            <button type="button" className="button is-primary" disabled={progress !== null} onClick={() => void download(query.trim())}>Download</button>
          )}
        </div>
        {error && <p className="github__error">{error}</p>}
        {progress !== null && <p className="github__progress" role="status">{progress}</p>}
        {account && (
          <>
            <Repos key={account.login} query={isAddress(query.trim()) ? '' : query} busy={progress !== null} onPick={download} />
            <div className="github__account">
              <span>
                {account.login}
                {account.fromGh ? ' (from the gh tool)' : account.temporary ? ' (until CanvasCode closes: this system has no safe place to keep the sign-in)' : ''}
              </span>
              <button type="button" className="button" onClick={() => window.canvas?.github.signOut()}>Use another account</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function SignIn() {
  const { code, message, ghLogin } = useGitHub()
  const [waiting, setWaiting] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (code || message) setWaiting(false)
  }, [code, message])
  if (code) {
    return (
      <div className="github__sign-in">
        <p>Type this code on the GitHub page that just opened in your browser:</p>
        <div className="github__code">{code}</div>
        <div className="git__actions">
          <button type="button" className="button is-primary" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>
            {copied ? 'Copied' : 'Copy code'}
          </button>
          <button type="button" className="button" onClick={() => window.canvas?.github.cancel()}>Cancel</button>
        </div>
        <p className="git__note">No page? Go to github.com/login/device. This window continues by itself once you approve.</p>
      </div>
    )
  }
  return (
    <div className="github__sign-in">
      <p>See your private repositories, and push your commits. You approve it on GitHub; CanvasCode never sees your password.</p>
      {message && <p className="github__error">{message}</p>}
      <div className="git__actions">
        <button type="button" className="button is-primary" disabled={waiting} onClick={() => { setWaiting(true); window.canvas?.github.signIn() }}>
          {waiting ? 'Asking GitHub…' : 'Sign in with GitHub'}
        </button>
        {ghLogin && (
          <button type="button" className="button" title="The gh command line tool on this computer is signed in to this account" onClick={() => window.canvas?.github.useGh()}>
            Use {ghLogin}
          </button>
        )}
      </div>
    </div>
  )
}

function Repos({ query, busy, onPick }: { query: string; busy: boolean; onPick: (url: string) => void }) {
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    listRepos().then(
      (list) => current && setRepos(list),
      (reason: Error) => current && setError(reason.message),
    )
    return () => {
      current = false
    }
  }, [])
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return repos?.filter((r) => words.every((word) => `${r.fullName} ${r.description ?? ''}`.toLowerCase().includes(word)))
  }, [repos, query])

  if (error) return <p className="github__error">{error}</p>
  if (!shown) return <p className="git__note">Loading your repositories…</p>
  if (shown.length === 0) return <p className="git__note">{query ? `Nothing matches “${query}”.` : 'This account has no repositories yet.'}</p>
  return (
    <div className="github__repos">
      {shown.map((repo) => (
        <button key={repo.fullName} type="button" className="github__repo" disabled={busy} onClick={() => onPick(repo.url)}>
          <span className="github__name">{repo.fullName}</span>
          {repo.private && <span className="github__private">Private</span>}
          <span className="github__date">{since(repo.pushedAt)}</span>
          {repo.description && <span className="github__description">{repo.description}</span>}
        </button>
      ))}
    </div>
  )
}
