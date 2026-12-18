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

export interface SyncPlan {
  key: string
  /** Chats here that GitHub does not have, or has only the start of. */
  send: string[]
  /** Chats on GitHub that are not here, or of which this computer has only the start. */
  bring: string[]
  /** Chats that went on differently on two computers: both stay as they are. */
  differ: string[]
  /** Too large for GitHub; they stay here. */
  tooLarge: string[]
  canvas: 'send' | 'bring' | null
  /** Sizes, for telling the user. */
  sendBytes: number
  bringBytes: number
}

/** `a` holds all of `b` and goes on after it. */
const extends_ = (a: string, b: string) => a.length > b.length && a.startsWith(b)

/** What a sync would do, without doing it. */
export async function planSync(place: SyncPlace, root: string, remote: string | null): Promise<SyncPlan> {
  if (!path.isAbsolute(root)) throw new Error('No folder is open.')
  await prepareClone(place)
  const key = projectKey(root, remote)
  const shared = path.join(place.clone, 'projects', key)
  const local = path.join(claudeHome(), 'projects', claudeFolderName(root))
  const plan: SyncPlan = { key, send: [], bring: [], differ: [], tooLarge: [], canvas: null, sendBytes: 0, bringBytes: 0 }
  const names = new Set([...(await listFiles(local)), ...(await listFiles(path.join(shared, 'claude')))])
  for (const name of [...names].sort()) {
    const mine = await readIf(path.join(local, name))
    const theirsShared = await readIf(path.join(shared, 'claude', name))
    const theirs = theirsShared === null ? null : fromShared(theirsShared, root)
    if (mine === theirs) continue
    if (mine !== null && (theirs === null || extends_(mine, theirs))) {
      if (Buffer.byteLength(mine) > MOST_BYTES) plan.tooLarge.push(name)
      else {
        plan.send.push(name)
        plan.sendBytes += Buffer.byteLength(mine)
      }
    } else if (theirs !== null && (mine === null || extends_(theirs, mine))) {
      plan.bring.push(name)
      plan.bringBytes += Buffer.byteLength(theirs)
    } else plan.differ.push(name)
  }
  const { mineText, mineAt, theirs } = await canvases(root, shared)
  if (mineText !== null && (!theirs || (mineAt > theirs.savedAt && mineText !== theirs.text))) plan.canvas = 'send'
  else if (theirs && theirs.text !== mineText && (mineText === null || theirs.savedAt > mineAt)) plan.canvas = 'bring'
  return plan
}

async function canvases(root: string, shared: string) {
  const canvasFile = path.join(root, '.canvascode', 'canvas.json')
  const mineText = await readIf(canvasFile)
  const mineAt = mineText === null ? 0 : (await fs.stat(canvasFile)).mtimeMs
  let theirs: { savedAt: number; text: string } | null = null
  try {
    const parsed = JSON.parse((await readIf(path.join(shared, 'canvas.json'))) ?? 'null')
    if (parsed && typeof parsed.text === 'string' && typeof parsed.savedAt === 'number') theirs = parsed
  } catch {}
  return { mineText, mineAt, theirs }
}

/** Where anything replaced on this computer is kept first. */
export const backupFolder = () => path.join(claudeHome(), 'canvascode-backups')

/**
 * Carry out a plan. Nothing here is deleted, and a chat is only replaced by a
 * longer copy of itself, after the old one is put in the backup folder.
 * `sendOnly` brings nothing back.
 */
export async function applySync(
  place: SyncPlace,
  root: string,
  plan: SyncPlan,
  sendOnly: boolean,
  identity: { name: string; email: string },
): Promise<SyncResult & { verified: boolean }> {
  const shared = path.join(place.clone, 'projects', plan.key)
  const local = path.join(claudeHome(), 'projects', claudeFolderName(root))
  const result = { up: 0, down: 0, skipped: plan.tooLarge.length, canvas: null as string | null, verified: true }
  const backup = path.join(backupFolder(), `${new Date().toISOString().replace(/[:.]/g, '-')}`, claudeFolderName(root))

  for (const name of plan.send) {
    const mine = await readIf(path.join(local, name))
    const theirs = await readIf(path.join(shared, 'claude', name))
    // Checked again: it may have changed since the plan was made.
    if (mine === null || (theirs !== null && !extends_(mine, fromShared(theirs, root)))) continue
    await writeAtomic(path.join(shared, 'claude', name), toShared(mine, root))
    result.up++
  }
  if (!sendOnly) {
    for (const name of plan.bring) {
      const theirsShared = await readIf(path.join(shared, 'claude', name))
      if (theirsShared === null) continue
      const theirs = fromShared(theirsShared, root)
      const mine = await readIf(path.join(local, name))
      if (mine !== null) {
        if (!extends_(theirs, mine)) continue
        await writeAtomic(path.join(backup, name), mine)
      }
      await writeAtomic(path.join(local, name), theirs)
      result.down++
    }
  }
  const { mineText, mineAt, theirs } = await canvases(root, shared)
  if (plan.canvas === 'send' && mineText !== null) {
    await writeAtomic(path.join(shared, 'canvas.json'), JSON.stringify({ savedAt: Math.round(mineAt), text: mineText }))
    result.up++
  } else if (plan.canvas === 'bring' && theirs && !sendOnly) {
    if (mineText !== null) await writeAtomic(path.join(backup, 'canvas.json'), mineText)
    result.canvas = theirs.text
    result.down++
  }

  const git = (args: string[]) => runGit(args, { cwd: place.clone, access: place.access })
  await git(['add', '--all', '--', 'projects'])
  const staged = (await git(['diff', '--cached', '--name-only'])).toString().trim()
  if (staged) {
    await runGit(
      ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`, 'commit', '--quiet', '-m', `Sync ${plan.key}`],
      { cwd: place.clone, access: place.access },
    )
    await git(['push', '--quiet', 'origin', 'HEAD'])
    // What GitHub has now is what was sent.
    const head = (await git(['rev-parse', 'HEAD'])).toString().trim()
    const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).toString().trim()
    const there = (await git(['ls-remote', 'origin', `refs/heads/${branch}`])).toString().split(/\s/)[0]
    result.verified = there === head
  }
  return result
}

/** Plan and carry out at once, both ways. */
export async function syncProject(
  place: SyncPlace,
  root: string,
  remote: string | null,
  identity: { name: string; email: string },
): Promise<SyncResult> {
  const plan = await planSync(place, root, remote)
  const { verified: _, ...result } = await applySync(place, root, plan, false, identity)
  return result
}
