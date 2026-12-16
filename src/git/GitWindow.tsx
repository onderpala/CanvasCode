import { useEffect, useMemo, useState } from 'react'
import { KIND_LETTER } from '../changes/ChangesPanel'
import { setSince, useChanges } from '../changes/changes'
import { useApp } from '../store'
import { since } from './ago'
import { activateGit, git, setGitSetting, useGit, useGitHub, type GitFile, type GitStatus } from './git'

export const GIT_WINDOW = 'git'
const MOST_ROWS = 400
/** Names that usually hold passwords or keys: not committed unless the user ticks them. */
const SECRET = /^\.env(?!.*(example|sample|template))|\.(pem|key|p12|pfx|keystore)$|^id_(rsa|ed25519|ecdsa)$|^credentials/i

const LETTER = { ...KIND_LETTER, conflict: '!' } as const
const TITLE = { new: 'New file', modified: 'Changed', deleted: 'Deleted', conflict: 'Changed on both sides' } as const

interface GitWindowProps {
  /** The opened folder, or null on the sample board. */
  folder: string | null
  onOpenFolder: () => void
  onGitHub: () => void
  onReview: (path: string) => void
}

export function GitWindow({ folder, onOpenFolder, onGitHub, onReview }: GitWindowProps) {
  const status = useGit((s) => s.status)
  const busy = useGit((s) => s.busy)
  const error = useGit((s) => s.error)

  useEffect(() => {
    if (folder) void activateGit()
  }, [folder])

  return (
    <div className="git">
      {!folder ? (
        <div className="git__empty">
          <p>Open a folder, or get a project from GitHub.</p>
          <button type="button" className="button" onClick={onOpenFolder}>Open Folder…</button>
          <button type="button" className="button" onClick={onGitHub}>Open from GitHub…</button>
        </div>
      ) : status === null ? (
        <div className="git__empty">
          <p>{folder} is not a git repository yet. Git keeps the history of your files.</p>
          <button type="button" className="button is-primary" disabled={!!busy} onClick={() => void git.init()}>
            Create repository
          </button>
        </div>
      ) : status ? (
        <Repo status={status} folder={folder} onReview={onReview} onGitHub={onGitHub} />
      ) : (
        <div className="git__empty">{!error && <p>Looking at the repository…</p>}</div>
      )}
      {(busy || error) && (
        <div className={`git__message${error && !busy ? ' is-error' : ''}`} role="status">
          <span>{busy ?? error}</span>
          {!busy && (
            <button type="button" aria-label="Dismiss" onClick={() => useGit.setState({ error: null })}>×</button>
          )}
        </div>
      )}
      <Account onGitHub={onGitHub} />
    </div>
  )
}

function Repo({ status, folder, onReview, onGitHub }: { status: GitStatus; folder: string; onReview: (path: string) => void; onGitHub: () => void }) {
  const busy = useGit((s) => !!s.busy)
  const autoCommit = useGit((s) => s.autoCommit)
  const autoPush = useGit((s) => s.autoPush)
  const [message, setMessage] = useState('')
  /** Files whose box the user changed from what it starts as. */
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set())
  const { files, ahead, behind, remote, merging, branch, upstream } = status

  const isChosen = (file: GitFile) => !SECRET.test(file.relative.split('/').pop()!) !== flipped.has(file.path)
  const chosen = files.filter(isChosen)
  const paths = chosen.map((f) => f.path)
  const conflicts = files.filter((f) => f.kind === 'conflict').length
  const flip = (list: GitFile[]) =>
    setFlipped((now) => {
      const next = new Set(now)
      for (const { path } of list) if (!next.delete(path)) next.add(path)
      return next
    })
  const commit = async (push: boolean) => {
    if (await git.commit(paths, message, push)) setMessage('')
    // The commit itself may have worked, and only the push failed.
    else if (push && (useGit.getState().status?.files.length ?? 0) < files.length) setMessage('')
  }
  const unsaved = useApp((s) => paths.filter((path) => path in s.unsaved).length)
  const ready = !busy && chosen.length > 0 && message.trim() !== ''

  return (
    <>
      <div className="git__bar">
        <Branches current={branch} />
        {remote && (
          <>
            <button type="button" className="button" disabled={busy} onClick={() => void (behind > 0 ? git.pull() : git.fetch())}
              title={behind > 0 ? `Get ${behind} new commits` : 'Check the server for new commits'}>
              {behind > 0 ? `Pull ${behind}` : 'Check'}
            </button>
            <button type="button" className={`button${ahead > 0 || !upstream ? ' is-primary' : ''}`} disabled={busy || !status.head || (ahead === 0 && !!upstream)}
              onClick={() => void git.push()} title="Send your commits to the server">
              {ahead > 0 ? `Push ${ahead}` : 'Push'}
            </button>
          </>
        )}
      </div>

      {files.length === 0 ? (
        <div className="git__empty"><p>Nothing to commit. Every file is as in the last commit.</p></div>
      ) : (
        <>
          <label className="git__all">
            <input type="checkbox" checked={chosen.length === files.length}
              ref={(box) => { if (box) box.indeterminate = chosen.length > 0 && chosen.length < files.length }}
              onChange={() => flip(chosen.length === files.length ? files : files.filter((f) => !isChosen(f)))} />
            {chosen.length.toLocaleString('en')} of {files.length.toLocaleString('en')} changed {files.length === 1 ? 'file' : 'files'}
          </label>
          <div className="git__files">
            {files.slice(0, MOST_ROWS).map((file) => (
              <FileRow key={file.path} file={file} chosen={isChosen(file)} onFlip={() => flip([file])} onReview={onReview} />
            ))}
            {files.length > MOST_ROWS && <p className="git__note">and {(files.length - MOST_ROWS).toLocaleString('en')} more</p>}
          </div>
          {merging && (
            <p className="git__note">
              {conflicts > 0
                ? `${conflicts} ${conflicts === 1 ? 'file was' : 'files were'} changed on both sides. Edit them to what you want, or ask Claude to, then commit.`
                : 'Commit to finish the merge.'}
            </p>
          )}
          <div className="git__commit">
            {unsaved > 0 && (
              <p className="git__note">
                {unsaved} {unsaved === 1 ? 'file has' : 'files have'} unsaved edits, which are not committed until you save.
              </p>
            )}
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="What did you change?" aria-label="Commit message"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ready) void commit(false) }} />
            <div className="git__actions">
              <button type="button" className="button" disabled={busy || chosen.length === 0} title="Claude reads the chosen changes and writes a message. Uses your Claude account."
                onClick={() => void git.suggest(paths).then((text) => { if (text) setMessage(text) })}>
                Suggest
              </button>
              <span className="git__spacer" />
              {remote && <button type="button" className="button" disabled={!ready} onClick={() => void commit(true)}>Commit and push</button>}
              <button type="button" className="button is-primary" disabled={!ready} onClick={() => void commit(false)}>Commit</button>
            </div>
          </div>
        </>
      )}

      {!remote && status.head && <Publish folder={folder} onGitHub={onGitHub} />}

      <div className="git__settings">
        <label title="Commits the whole file, including changes you made to it yourself">
          <input type="checkbox" checked={autoCommit} onChange={(e) => setGitSetting({ autoCommit: e.target.checked })} />
          Commit a file when I choose Keep
        </label>
        <label>
          <input type="checkbox" checked={autoCommit && autoPush} disabled={!autoCommit} onChange={(e) => setGitSetting({ autoPush: e.target.checked })} />
          Push those commits too
        </label>
      </div>
    </>
  )
}

function FileRow({ file, chosen, onFlip, onReview }: { file: GitFile; chosen: boolean; onFlip: () => void; onReview: (path: string) => void }) {
  const { path, relative, kind } = file
  const slash = relative.lastIndexOf('/')
  const name = relative.slice(slash + 1)
  return (
    <div className="changes__row" title={relative}>
      <input type="checkbox" checked={chosen} onChange={onFlip} aria-label={`Commit ${relative}`} />
      <button type="button" className="changes__file" onClick={() => onReview(path)}>
        <span className={`change-letter is-${kind}`} title={TITLE[kind]}>{LETTER[kind]}</span>
        <span className="changes__name">{name}</span>
        <span className="changes__folder">{relative.slice(0, Math.max(0, slash))}</span>
      </button>
    </div>
  )
}

const NEW_BRANCH = '\0new'

function Branches({ current }: { current: string | null }) {
  const branches = useGit((s) => s.branches)
  const busy = useGit((s) => !!s.busy)
  const [name, setName] = useState<string | null>(null)
  /** Picked but not switched to yet: one wrong key or click in the list would change every file. */
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => setPicked(null), [current])
  const target = branches.find((b) => b.name === picked)
  const options = useMemo(
    () => {
      const names = branches.map((b) => b.name)
      return current && !names.includes(current) ? [current, ...names] : names
    },
    [branches, current],
  )
  if (name !== null) {
    return (
      <form className="git__branch" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void git.switchTo(name.trim().replace(/\s+/g, '-'), true); setName(null) }}>
        <input autoFocus value={name} placeholder="Name of the new branch" aria-label="Name of the new branch"
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setName(null) }} />
        <button type="submit" className="button" disabled={!name.trim()}>Create</button>
      </form>
    )
  }
  return (
    <>
    <select className="git__branch" aria-label="Branch" value={picked ?? current ?? ''} disabled={busy}
      onChange={(e) => {
        const { value } = e.target
        setPicked(value === NEW_BRANCH || value === current ? null : value)
        if (value === NEW_BRANCH) setName('')
      }}>
      {!current && <option value="">No branch</option>}
      {options.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
      <option value={NEW_BRANCH}>New branch…</option>
    </select>
    {target && (
      <div className="git__switch" role="alertdialog" aria-label={`Switch to ${target.name}?`}>
        <p>
          Switch to <strong>{target.name}</strong>? The files in this folder change to that branch.
        </p>
        <p className="git__note">
          Its last commit was {since(target.date)}: {target.subject}
        </p>
        <div className="git__actions">
          <button type="button" className="button is-primary" disabled={busy} onClick={() => { setPicked(null); void git.switchTo(target.name) }}>
            Switch
          </button>
          <button type="button" className="button" onClick={() => setPicked(null)}>Cancel</button>
        </div>
      </div>
    )}
    </>
  )
}

function Publish({ folder, onGitHub }: { folder: string; onGitHub: () => void }) {
  const account = useGitHub((s) => s.account)
  const busy = useGit((s) => !!s.busy)
  const [name, setName] = useState(folder.replace(/[^\w.-]+/g, '-'))
  const [isPrivate, setPrivate] = useState(true)
  if (!account) {
    return (
      <div className="git__publish">
        <p className="git__note">This project is only on this computer.</p>
        <button type="button" className="button" onClick={onGitHub}>Sign in to publish it</button>
      </div>
    )
  }
  return (
    <form className="git__publish" onSubmit={(e) => { e.preventDefault(); void git.publish(name, isPrivate) }}>
      <p className="git__note">This project is only on this computer. Put it on GitHub as:</p>
      <div className="git__actions">
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name on GitHub" />
        <label><input type="checkbox" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /> Private</label>
        <button type="submit" className="button" disabled={busy || !name}>{isPrivate ? 'Publish privately' : 'Publish for everyone'}</button>
      </div>
    </form>
  )
}

function Account({ onGitHub }: { onGitHub: () => void }) {
  const account = useGitHub((s) => s.account)
  return (
    <div className="git__account">
      <span>{account ? `GitHub: ${account.login}` : 'Not signed in to GitHub'}</span>
      <button type="button" className="button" onClick={onGitHub}>{account ? 'Repositories' : 'Sign in'}</button>
    </div>
  )
}

/** Open the comparison of a file with the last commit. */
export function compareWithCommit(path: string, show: (path: string) => void): void {
  const open = () => path in useChanges.getState().byPath
  setSince('commit')
  if (open()) return show(path)
  // The texts from the commit are on their way.
  const stop = useChanges.subscribe(() => {
    if (open()) {
      done()
      show(path)
    }
  })
  const timer = window.setTimeout(() => done(), 5000)
  const done = () => {
    stop()
    window.clearTimeout(timer)
  }
}
