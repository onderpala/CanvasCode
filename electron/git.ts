import { spawn } from 'node:child_process'
import { realpath as realpathCallback, watch, type FSWatcher } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

export type GitFileKind = 'new' | 'modified' | 'deleted' | 'conflict'

export interface GitFile {
  /** Full path, as the board spells it. */
  path: string
  /** '/'-separated, from the top of the repository. */
  relative: string
  kind: GitFileKind
}

export interface GitStatus {
  /** Null while no branch is checked out. */
  branch: string | null
  /** The last commit; null before the first one. */
  head: string | null
  /** The branch on the server this one follows, such as origin/main. */
  upstream: string | null
  ahead: number
  behind: number
  /** Address of the server, without any password in it. */
  remote: string | null
  files: GitFile[]
  merging: boolean
}

/** A branch and its last commit. */
export interface GitBranch {
  name: string
  date: string
  subject: string
}

/** Who commits, for people who never told git. */
export interface GitIdentity {
  name: string
  email: string
}

export interface GitAccess {
  /** Signed-in GitHub account; without one, git uses whatever it is set up with. */
  token: string | null
  identity: GitIdentity | null
}

const TOKEN_VARIABLE = 'CANVASCODE_GITHUB_TOKEN'
/** The token is handed over by this helper, so it is in no command line, URL or config file. */
const HELPER = `!f() { test "$1" = get && printf 'username=x-access-token\\npassword=%s\\n' "$${TOKEN_VARIABLE}"; }; f`
const MAX_OUTPUT = 64 * 1024 * 1024
const MAX_TEXT = 400_000

export class GitError extends Error {}

/** The system's own version, which on Windows also settles short names and letter case. */
const realpath = promisify(realpathCallback.native)

interface RunOptions {
  cwd: string
  access?: GitAccess
  input?: string
  env?: Record<string, string>
  onProgress?: (line: string) => void
}

/** Run git. Text from a repository is data: every path and name goes after `--`, or through stdin. */
export function runGit(args: string[], { cwd, access, input, env, onProgress }: RunOptions): Promise<Buffer> {
  const token = access?.token
  const config = [
    // A repository's config can name a program here; looking at one must not run it.
    '-c', 'core.fsmonitor=false',
    '-c', 'core.quotepath=false',
    ...(token
      ? [
          // The empty one drops helpers set up elsewhere, for github.com only.
          '-c', 'credential.https://github.com.helper=',
          '-c', `credential.https://github.com.helper=${HELPER}`,
        ]
      : []),
  ]
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...config, ...args], {
      cwd,
      windowsHide: true,
      env: {
        ...process.env,
        // There is no terminal to ask in.
        GIT_TERMINAL_PROMPT: '0',
        GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes',
        LC_ALL: 'C',
        ...env,
        ...(token ? { [TOKEN_VARIABLE]: token } : {}),
      },
    })
    const out: Buffer[] = []
    let size = 0
    let errors = ''
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_OUTPUT) child.kill()
      else out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      errors = (errors + text).slice(-8000)
      const line = text.split(/[\r\n]+/).filter(Boolean).pop()
      if (line) onProgress?.(line)
    })
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(new GitError(error.code === 'ENOENT' ? 'Git is not installed. Get it from git-scm.com.' : error.message)),
    )
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out))
      else reject(new GitError(explain(errors, Buffer.concat(out).toString('utf8'))))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
  })
}

/** The part of git's output that says what went wrong, with a way out where there is one. */
function explain(errors: string, output: string): string {
  if (/could not read Username|Authentication failed|terminal prompts disabled/i.test(errors)) {
    return 'GitHub did not accept the sign-in. Sign in again and retry.'
  }
  if (/Repository not found|returned error: 403/i.test(errors)) {
    return 'This account has no access to the repository, or it does not exist.'
  }
  if (/fetch first|non-fast-forward|tip of your current branch is behind/i.test(errors)) {
    return 'The server has commits you do not have yet. Pull first, then push.'
  }
  if (/Please tell me who you are|empty ident name|unable to auto-detect email/i.test(errors)) {
    return 'Git does not know who you are. Sign in to GitHub, or set user.name and user.email.'
  }
  const lines = `${errors}\n${output}`
    .split(/[\r\n]+/)
    .map((line) => line.replace(/^(error|fatal|hint): ?/, '').trim())
    .filter(Boolean)
  return lines.slice(0, 6).join(' ') || 'Git stopped without saying why.'
}

/** Read `git status --porcelain=v2 --branch -z --no-renames`. */
export function parseStatus(output: string): Omit<GitStatus, 'remote' | 'merging' | 'files'> & {
  files: Array<{ relative: string; kind: GitFileKind }>
} {
  const status = {
    branch: null as string | null, head: null as string | null, upstream: null as string | null,
    ahead: 0, behind: 0, files: [] as Array<{ relative: string; kind: GitFileKind }>,
  }
  for (const entry of output.split('\0')) {
    if (entry.startsWith('# ')) {
      const [name, ...rest] = entry.slice(2).split(' ')
      const value = rest.join(' ')
      if (name === 'branch.oid' && value !== '(initial)') status.head = value
      if (name === 'branch.head' && value !== '(detached)') status.branch = value
      if (name === 'branch.upstream') status.upstream = value
      if (name === 'branch.ab') {
        status.ahead = Number(rest[0])
        status.behind = -Number(rest[1])
      }
    } else if (entry.startsWith('? ')) {
      status.files.push({ relative: entry.slice(2), kind: 'new' })
    } else if (entry.startsWith('1 ')) {
      // 1 XY sub mH mI mW hH hI path
      const fields = entry.split(' ')
      const [index, tree] = fields[1]
      const kind = tree === 'D' || (index === 'D' && tree === '.') ? 'deleted' : index === 'A' ? 'new' : 'modified'
      // Added, then deleted before any commit: nothing to show for it.
      if (!(index === 'A' && tree === 'D')) status.files.push({ relative: fields.slice(8).join(' '), kind })
    } else if (entry.startsWith('u ')) {
      status.files.push({ relative: entry.split(' ').slice(10).join(' '), kind: 'conflict' })
    }
  }
  return status
}

const isText = (bytes: Buffer) => bytes.length <= MAX_TEXT && !bytes.includes(0)

export class Repository {
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | undefined

  private constructor(
    readonly root: string,
    private readonly gitDir: string,
  ) {}

  /** The repository `folder` is in, or null when it is in none. */
  static async find(folder: string): Promise<Repository | null> {
    try {
      const out = await runGit(['rev-parse', '--show-toplevel', '--absolute-git-dir', '--show-cdup'], { cwd: folder })
      const [top, gitDir, up] = out.toString('utf8').split('\n')
      // Git follows links and spells out short names, but paths must match the board's.
      const near = path.resolve(folder, up)
      const same = await Promise.all([realpath(near), realpath(top)]).then(([a, b]) => a === b, () => false)
      return new Repository(same ? near : path.normalize(top), path.normalize(gitDir))
    } catch (error) {
      if (error instanceof GitError && error.message.startsWith('Git is not installed')) throw error
      return null
    }
  }

  static async init(folder: string): Promise<void> {
    await runGit(['init', '-b', 'main'], { cwd: folder })
  }

  private git(args: string[], options: Omit<RunOptions, 'cwd'> = {}): Promise<Buffer> {
    return runGit(args, { cwd: this.root, ...options })
  }

  private async text(args: string[]): Promise<string> {
    return (await this.git(args)).toString('utf8').trim()
  }

  /** Called when a commit, checkout or similar happened, here or in a terminal. */
  watch(onChange: () => void): void {
    try {
      this.watcher = watch(this.gitDir, (_event, name) => {
        if (name && !/^(HEAD|index|MERGE_HEAD|FETCH_HEAD|packed-refs)$/.test(name)) return
        clearTimeout(this.timer)
        this.timer = setTimeout(onChange, 150)
      })
      this.watcher.on('error', () => this.close())
    } catch {
      // The panel still refreshes when files change.
    }
  }

  close(): void {
    clearTimeout(this.timer)
    this.watcher?.close()
    this.watcher = null
  }

  async status(): Promise<GitStatus> {
    const out = await this.git([
      // Without this, looking would write to the index, and that would be seen as a change.
      '--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames',
    ])
    const { files, ...status } = parseStatus(out.toString('utf8'))
    const remote = await this.remoteName(status.upstream)
      .then((name) => this.text(['remote', 'get-url', '--', name]))
      .catch(() => null)
    const merging = await fs.access(path.join(this.gitDir, 'MERGE_HEAD')).then(() => true, () => false)
    return {
      ...status,
      remote: remote && remote.replace(/^(https?:\/\/)[^/@]*@/, '$1'),
      merging,
      files: files.map((file) => ({ ...file, path: path.join(this.root, file.relative) })),
    }
  }

  private async remoteName(upstream: string | null): Promise<string> {
    const names = (await this.text(['remote'])).split('\n').filter(Boolean)
    const name = names.find((n) => upstream?.startsWith(`${n}/`)) ?? (names.includes('origin') ? 'origin' : names[0])
    if (!name) throw new GitError('This repository is not on a server yet.')
    return name
  }

  /** Text of files in the last commit; null for a file that is not in it. */
  async committed(files: string[]): Promise<Record<string, string | null>> {
    const texts: Record<string, string | null> = {}
    if (files.length === 0) return texts
    const names = files.map((file) => path.relative(this.root, file).split(path.sep).join('/'))
    const input = names.map((name) => `HEAD:${name}\n`).join('')
    const out = await this.git(['cat-file', '--batch'], { input }).catch(() => null)
    let at = 0
    for (const file of files) {
      texts[file] = null
      if (!out) continue
      const end = out.indexOf(10, at)
      const header = out.toString('utf8', at, end)
      at = end + 1
      const match = / blob (\d+)$/.exec(header)
      if (!match) continue
      const bytes = out.subarray(at, at + Number(match[1]))
      at += bytes.length + 1
      if (isText(bytes)) texts[file] = bytes.toString('utf8')
      else delete texts[file]
    }
    return texts
  }

  /** Local branches first, then the ones only on the server. */
  async branches(): Promise<GitBranch[]> {
    const list = async (where: string) => {
      const out = await this.text([
        'for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(committerdate:iso-strict)%00%(subject)', where,
      ])
      return out.split('\n').filter(Boolean).map((line) => {
        const [ref, date, subject] = line.split('\0')
        return { ref, date, subject }
      })
    }
    const branches = new Map<string, GitBranch>()
    for (const { ref, date, subject } of await list('refs/heads')) {
      const name = ref.slice('refs/heads/'.length)
      branches.set(name, { name, date, subject })
    }
    for (const { ref, date, subject } of await list('refs/remotes')) {
      const name = ref.split('/').slice(3).join('/')
      if (name !== 'HEAD' && !branches.has(name)) branches.set(name, { name, date, subject })
    }
    return [...branches.values()]
  }

  /** Do something that may move to another commit; returns the files that differ after it. */
  private async moving(action: () => Promise<unknown>): Promise<string[]> {
    const before = await this.text(['rev-parse', '--verify', 'HEAD']).catch(() => null)
    await action()
    const after = await this.text(['rev-parse', '--verify', 'HEAD']).catch(() => null)
    if (!before || !after || before === after) return []
    const out = await this.git(['diff', '--name-only', '--no-renames', '-z', before, after])
    return out.toString('utf8').split('\0').filter(Boolean).map((name) => path.join(this.root, name))
  }

  switchTo(branch: string, create: boolean): Promise<string[]> {
    if (branch.startsWith('-')) throw new GitError('A branch name cannot start with a dash.')
    return this.moving(() => this.git(create ? ['switch', '-c', branch] : ['switch', branch]))
  }

  async fetch(access: GitAccess): Promise<void> {
    await this.git(['fetch', '--prune', '--', await this.remoteName(null)], { access })
  }

  pull(access: GitAccess): Promise<string[]> {
    return this.moving(() =>
      this.git([...authorOptions(access), 'pull', '--no-rebase', '--no-edit'], { access }),
    )
  }

  async push(access: GitAccess): Promise<void> {
    const { branch, upstream } = parseStatus(
      (await this.git(['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=no'])).toString('utf8'),
    )
    if (!branch) throw new GitError('Switch to a branch first.')
    const remote = await this.remoteName(upstream)
    const target = upstream?.startsWith(`${remote}/`) ? upstream.slice(remote.length + 1) : branch
    await this.git(['push', '-u', '--', remote, `refs/heads/${branch}:refs/heads/${target}`], { access })
  }

  /** Commit these files as they are on disk, whatever else is staged. */
  async commit(files: string[], message: string, access: GitAccess): Promise<void> {
    if (!message.trim()) throw new GitError('Write a message first.')
    if (files.length === 0) throw new GitError('Choose at least one file.')
    // Through stdin: Windows limits a command line to 32,767 characters.
    const paths = files.map((file) => path.relative(this.root, file).split(path.sep).join('/'))
    const input = paths.join('\0')
    const from = ['--pathspec-from-file=-', '--pathspec-file-nul']
    const merging = await fs.access(path.join(this.gitDir, 'MERGE_HEAD')).then(() => true, () => false)
    await this.git(['--literal-pathspecs', 'add', '-A', ...from], { input })
    const identity = (await this.knowsAuthor()) ? [] : authorOptions(access)
    await this.git(
      // A merge is always committed whole.
      ['--literal-pathspecs', ...identity, 'commit', '-m', message, ...(merging ? [] : ['--only', ...from])],
      { input: merging ? '' : input },
    )
  }

  private knowsAuthor(): Promise<boolean> {
    return this.text(['config', 'user.email']).then((email) => email !== '', () => false)
  }

  /** The changes to these files as a patch, for describing them. */
  async patch(files: string[], limit: number): Promise<string> {
    const names = files.map((file) => path.relative(this.root, file).split(path.sep).join('/'))
    const { files: known } = parseStatus(
      (await this.git(['--no-optional-locks', 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames'])).toString('utf8'),
    )
    const added = known.filter((f) => f.kind === 'new' && names.includes(f.relative)).map((f) => f.relative)
    const shown = names.filter((name) => !added.includes(name)).slice(0, 200)
    const patch =
      shown.length > 0
        ? (await this.git(['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--', ...shown])).toString('utf8')
        : ''
    let text = patch.slice(0, limit)
    for (const name of added.slice(0, 50)) {
      if (text.length >= limit) break
      const bytes = await fs.readFile(path.join(this.root, name)).catch(() => Buffer.alloc(0))
      text += `\nNew file ${name}:\n${isText(bytes) ? bytes.toString('utf8').slice(0, 4000) : '(not text)'}\n`
    }
    return text
  }

  async addRemote(url: string): Promise<void> {
    await this.git(['remote', 'add', 'origin', url])
  }
}

function authorOptions({ identity }: GitAccess): string[] {
  return identity ? ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`] : []
}

/** Addresses git may be pointed at. Others, such as ext::, can run programs. */
export function cloneName(url: string): string | null {
  const match =
    /^https:\/\/[\w.-]+(?::\d+)?\/(?:[\w.~-]+\/)*([\w.~-]+?)(?:\.git)?\/?$/.exec(url) ??
    /^(?:ssh:\/\/)?[\w][\w.-]*@[\w.-]+(?::\d+)?[:/](?:[\w.~-]+\/)*([\w.~-]+?)(?:\.git)?\/?$/.exec(url)
  const name = match?.[1]
  return name && !/^\.+$/.test(name) ? name : null
}

export async function clone(
  url: string,
  parent: string,
  access: GitAccess,
  onProgress: (line: string) => void,
): Promise<string> {
  const name = cloneName(url)
  if (!name) throw new GitError('This is not an address of a repository.')
  const folder = path.join(parent, name)
  if ((await fs.readdir(folder).catch(() => [])).length > 0) {
    throw new GitError(`There already is a folder named ${name} there.`)
  }
  await runGit(['clone', '--progress', '--', url, folder], {
    cwd: parent, access, onProgress, env: { GIT_ALLOW_PROTOCOL: 'https:ssh' },
  })
  return folder
}
