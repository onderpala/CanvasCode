import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runGit, type GitAccess } from './git'

/**
 * Claude Code's chats and the canvas of a project, kept in a private repository
 * of the user's own on GitHub, so another computer of theirs can pick them up.
 *
 * In the repository:
 *   projects/<key>/claude/<session>.jsonl   chats, the project's folder written as ROOT
 *   projects/<key>/claude/memory/…          what Claude Code remembers about the project
 *   projects/<key>/canvas.json              { savedAt, text } of .canvascode/canvas.json
 * where <key> names the project the same way on every computer: its GitHub address
 * when it has one, else its folder's name.
 */

export const SYNC_REPO = 'canvascode-sync'
/** Stands for the project's folder, which differs from one computer to the next. */
const ROOT = '__CANVASCODE_PROJECT_ROOT__'
/** GitHub takes no file over 100 MB. */
const MOST_BYTES = 90 * 1024 * 1024

export interface SyncResult {
  up: number
  down: number
  /** Chats too large to keep there. */
  skipped: number
  /** The canvas from another computer, newer than this one's; null if this one is the newest. */
  canvas: string | null
}

/** How Claude Code names the folder of a project's chats: every character but letters and digits becomes '-'. */
export const claudeFolderName = (root: string) => root.replace(/[^a-zA-Z0-9]/g, '-')

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')

/** A name for the project that is the same on every computer. */
export function projectKey(root: string, remote: string | null): string {
  const github = remote && /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(remote)
  const key = github ? `github.com/${github[1]}/${github[2]}` : `local/${path.basename(root)}`
  return key.replace(/[^\w./-]/g, '_').replace(/\.\.+/g, '_')
}

/** JSON text of the folder as it appears inside the chats. */
const asJson = (text: string) => JSON.stringify(text).slice(1, -1)

export const toShared = (text: string, root: string) => text.split(asJson(root)).join(ROOT)
export const fromShared = (text: string, root: string) => text.split(ROOT).join(asJson(root))

async function listFiles(folder: string, inside = ''): Promise<string[]> {
  const entries = await fs.readdir(path.join(folder, inside), { withFileTypes: true }).catch(() => [])
  const found: string[] = []
  for (const entry of entries) {
    const relative = path.join(inside, entry.name)
    if (entry.isDirectory()) {
      // Only what Claude Code remembers goes along, not the rest of its working files.
      if (!inside && entry.name !== 'memory') continue
      found.push(...(await listFiles(folder, relative)))
    } else if (entry.isFile() && (inside ? /\.md$/.test(entry.name) : /\.jsonl$/.test(entry.name))) found.push(relative)
  }
  return found
}

async function readIf(file: string): Promise<string | null> {
  return fs.readFile(file, 'utf8').catch(() => null)
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await fs.writeFile(temporary, text)
  await fs.rename(temporary, file)
}

/** Two copies of a chat: Claude Code only adds to them, so the longer one holds the other. */
export function newer(a: string, b: string): 'a' | 'b' | 'same' {
  if (a === b) return 'same'
  return a.length >= b.length ? 'a' : 'b'
}

export interface SyncPlace {
  /** The clone of the repository, on this computer. */
  clone: string
  url: string
  access: GitAccess
  /** Only for tests, with a repository in a folder. */
  allowFile?: boolean
}

/** Bring the clone up to date with GitHub, making it the first time. */
export async function prepareClone({ clone, url, access, allowFile }: SyncPlace): Promise<void> {
  const exists = await fs.stat(path.join(clone, '.git')).then(() => true, () => false)
  if (!exists) {
    await fs.rm(clone, { recursive: true, force: true })
    await fs.mkdir(path.dirname(clone), { recursive: true })
    await runGit(['clone', '--quiet', '--', url, clone], { cwd: path.dirname(clone), access, env: { GIT_ALLOW_PROTOCOL: allowFile ? 'https:file' : 'https' } })
  }
  const git = (args: string[]) => runGit(args, { cwd: clone, access })
  await git(['fetch', '--quiet', 'origin'])
  const remote = (await git(['ls-remote', '--heads', 'origin'])).toString()
  const branch = /refs\/heads\/(main|master)\b/.exec(remote)?.[1] ?? null
  // What is on GitHub wins in the clone; this computer's files are compared with it next.
  if (branch) await git(['checkout', '--quiet', '-B', branch, `origin/${branch}`])
  else await git(['checkout', '--quiet', '-B', 'main'])
  if (branch) {
    await git(['reset', '--quiet', '--hard'])
    await git(['clean', '--quiet', '-fd'])
  }
}

export async function syncProject(
  place: SyncPlace,
  root: string,
  remote: string | null,
  identity: { name: string; email: string },
): Promise<SyncResult> {
  if (!path.isAbsolute(root)) throw new Error('No folder is open.')
  await prepareClone(place)
  const key = projectKey(root, remote)
  const shared = path.join(place.clone, 'projects', key)
  const local = path.join(claudeHome(), 'projects', claudeFolderName(root))
  const result: SyncResult = { up: 0, down: 0, skipped: 0, canvas: null }

  // Chats: the longer copy wins, both ways.
  const names = new Set([...(await listFiles(local)), ...(await listFiles(path.join(shared, 'claude')))])
  for (const name of names) {
    const mine = await readIf(path.join(local, name))
    const theirsShared = await readIf(path.join(shared, 'claude', name))
    const theirs = theirsShared === null ? null : fromShared(theirsShared, root)
    if (mine !== null && (theirs === null || newer(mine, theirs) === 'a')) {
      if (theirs !== null && mine === theirs) continue
      if (Buffer.byteLength(mine) > MOST_BYTES) {
        result.skipped++
        continue
      }
      await writeAtomic(path.join(shared, 'claude', name), toShared(mine, root))
      result.up++
    } else if (theirs !== null && (mine === null || newer(mine, theirs) === 'b')) {
      await writeAtomic(path.join(local, name), theirs)
      result.down++
    }
  }

  // The canvas: the one saved last wins.
  const canvasFile = path.join(root, '.canvascode', 'canvas.json')
  const mineText = await readIf(canvasFile)
  const mineAt = mineText === null ? 0 : (await fs.stat(canvasFile)).mtimeMs
  const theirsCanvas = await readIf(path.join(shared, 'canvas.json'))
  let theirs: { savedAt: number; text: string } | null = null
  try {
    const parsed = theirsCanvas && JSON.parse(theirsCanvas)
    if (parsed && typeof parsed.text === 'string' && typeof parsed.savedAt === 'number') theirs = parsed
  } catch {}
  if (mineText !== null && (!theirs || (mineAt > theirs.savedAt && mineText !== theirs.text))) {
    await writeAtomic(path.join(shared, 'canvas.json'), JSON.stringify({ savedAt: Math.round(mineAt), text: mineText }))
    result.up++
  } else if (theirs && theirs.text !== mineText && (mineText === null || theirs.savedAt > mineAt)) {
    result.canvas = theirs.text
    result.down++
  }

  const git = (args: string[]) => runGit(args, { cwd: place.clone, access: place.access })
  await git(['add', '--all', '--', 'projects'])
  const staged = (await git(['diff', '--cached', '--name-only'])).toString().trim()
  if (staged) {
    await runGit(
      ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`, 'commit', '--quiet', '-m', `Sync ${key}`],
      { cwd: place.clone, access: place.access },
    )
    await git(['push', '--quiet', 'origin', 'HEAD'])
  }
  return result
}
