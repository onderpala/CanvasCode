// The browser's sign-ins from another browser, keeping chats in a repository, and laying out the view.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { build } from 'esbuild'
import { createServer } from 'vite'

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'canvascode-test-')))
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

const load = async (entry) => {
  const outfile = path.join(temp, `${path.basename(entry, '.ts')}.mjs`)
  await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error' })
  return import(`file://${outfile.replaceAll('\\', '/')}`)
}
const signins = await load('electron/signins.ts')
const sync = await load('electron/sync.ts')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' })
after(() => server.close())
const { arrange, intoRows } = await server.ssrLoadModule('/src/canvas/arrange.ts')
const { browserAddress, SEARCH } = await server.ssrLoadModule('/src/browser/browser.ts')

const cbc = (password, text, host) => {
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1, 16, 'sha1')
  const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
  const plain = Buffer.concat([crypto.createHash('sha256').update(host).digest(), Buffer.from(text)])
  return Buffer.concat([cipher.update(plain), cipher.final()])
}

test('sign-ins come over from a Brave profile, opened with its keys', { skip: process.platform !== 'linux' }, async () => {
  const home = path.join(temp, 'home')
  const brave = path.join(home, '.config/BraveSoftware/Brave-Browser')
  fs.mkdirSync(path.join(brave, 'Default/Network'), { recursive: true })
  fs.mkdirSync(path.join(brave, 'Profile 2'), { recursive: true })
  fs.writeFileSync(path.join(brave, 'Local State'), JSON.stringify({
    profile: { info_cache: { Default: { name: 'Me', user_name: 'me@example.com' }, 'Profile 2': { name: 'Empty' }, '../x': { name: 'Bad' } } },
  }))
  const db = new DatabaseSync(path.join(brave, 'Default/Network/Cookies'))
  db.exec(`CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');
    CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER,
      is_httponly INTEGER, has_expires INTEGER, is_persistent INTEGER, samesite INTEGER)`)
  const add = db.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const future = (BigInt(Math.floor(Date.now() / 1000) + 11_644_473_600 + 86_400) * 1_000_000n)
  const v11 = Buffer.concat([Buffer.from('v11'), cbc('from-the-keyring', 'session-token', '.google.com')])
  add.run('.google.com', 'SID', '', v11, '/', future, 1, 1, 1, 1, 0)
  add.run('example.com', '__Host-id', '', Buffer.concat([Buffer.from('v10'), cbc('peanuts', 'abc', 'example.com')]), '/', 0, 1, 0, 0, 0, 2)
  add.run('old.com', 'gone', 'x', Buffer.alloc(0), '/', 13_000_000_000_000_000n, 0, 0, 1, 1, -1)
  add.run('bad.com', 'broken', '', Buffer.from('v11garbage-garbage-garbage'), '/', future, 0, 0, 1, 1, 1)
  db.close()

  // Stands in for the system keyring.
  const bin = path.join(temp, 'bin')
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'secret-tool'), '#!/bin/sh\n[ "$3" = brave ] && printf from-the-keyring\n', { mode: 0o755 })
  process.env.PATH = `${bin}:${process.env.PATH}`
  process.env.CANVASCODE_BROWSERS_HOME = home

  const found = await signins.findSignIns()
  assert.deepEqual(found, [{ id: '0/Default', browser: 'Brave', profile: 'Me', account: 'me@example.com' }])
  const { cookies, unreadable } = await signins.readSignIns('0/Default')
  assert.equal(unreadable, 1)
  assert.deepEqual(cookies.map((c) => [c.url, c.name, c.value, c.domain, c.httpOnly, c.sameSite, c.expirationDate > Date.now() / 1000 || c.expirationDate]), [
    ['https://google.com/', 'SID', 'session-token', '.google.com', true, 'no_restriction', true],
    ['https://example.com/', '__Host-id', 'abc', undefined, false, 'strict', undefined],
  ])
  for (const id of ['0/../x', '0/', '9/Default', '0/Profile 2']) await assert.rejects(signins.readSignIns(id), undefined, id)
})

test('chats and the canvas go to the repository and come back on another computer, in its own folder', async () => {
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString()
  const hub = path.join(temp, 'hub.git')
  git(temp, 'init', '--quiet', '--bare', '-b', 'main', hub)
  const place = (name) => ({ clone: path.join(temp, name, 'sync'), url: hub, access: { token: null, identity: null }, allowFile: true })
  const me = { name: 't', email: 't@t' }
  const remote = 'https://github.com/owner/project.git'
  const rootA = path.join(temp, 'a', 'work', 'project')
  const rootB = path.join(temp, 'b', 'elsewhere', 'project-copy')
  for (const root of [rootA, rootB]) fs.mkdirSync(root, { recursive: true })
  const chats = (name, root) => path.join(temp, name, 'claude', 'projects', sync.claudeFolderName(root))

  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'a', 'claude')
  fs.mkdirSync(path.join(chats('a', rootA), 'memory'), { recursive: true })
  const line = (root, text) => JSON.stringify({ cwd: root, message: text, file: path.join(root, 'src/a.ts') }) + '\n'
  fs.writeFileSync(path.join(chats('a', rootA), 's1.jsonl'), line(rootA, 'hello'))
  fs.writeFileSync(path.join(chats('a', rootA), 'memory', 'MEMORY.md'), '- note')
  fs.writeFileSync(path.join(chats('a', rootA), 'tool-results.txt'), 'not this')
  fs.mkdirSync(path.join(rootA, '.canvascode'))
  fs.writeFileSync(path.join(rootA, '.canvascode/canvas.json'), '{"version":1}')
  assert.deepEqual(await sync.syncProject(place('a'), rootA, remote, me), { up: 3, down: 0, skipped: 0, canvas: null })
  assert.ok(!git(hub, 'show', 'main:projects/github.com/owner/project/claude/s1.jsonl').includes(rootA))
  assert.throws(() => git(hub, 'show', 'main:projects/github.com/owner/project/claude/tool-results.txt'))

  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'b', 'claude')
  const result = await sync.syncProject(place('b'), rootB, 'git@github.com:owner/project.git', me)
  assert.deepEqual(result, { up: 0, down: 3, skipped: 0, canvas: '{"version":1}' })
  assert.equal(fs.readFileSync(path.join(chats('b', rootB), 's1.jsonl'), 'utf8'), line(rootB, 'hello'))
  assert.equal(fs.readFileSync(path.join(chats('b', rootB), 'memory', 'MEMORY.md'), 'utf8'), '- note')

  // A plan first, which changes nothing.
  fs.appendFileSync(path.join(chats('b', rootB), 's1.jsonl'), line(rootB, 'b only'))
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'a', 'claude')
  fs.appendFileSync(path.join(chats('a', rootA), 's1.jsonl'), line(rootA, 'a only'))
  fs.writeFileSync(path.join(chats('a', rootA), 's2.jsonl'), line(rootA, 'new here'))
  const plan = await sync.planSync(place('a'), rootA, remote)
  assert.deepEqual([plan.send, plan.bring, plan.differ, plan.canvas], [['s1.jsonl', 's2.jsonl'], [], [], null])
  // Only sending brings nothing back.
  const sent = await sync.applySync(place('a'), rootA, plan, true, me)
  assert.deepEqual([sent.up, sent.down, sent.verified], [2, 0, true])
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'b', 'claude')
  const there = await sync.planSync(place('b'), rootB, remote)
  // Both went on from 'hello': neither copy is cut short, both stay as they are.
  assert.deepEqual([there.send, there.bring, there.differ], [[], ['s2.jsonl'], ['s1.jsonl']])
  const before = fs.readFileSync(path.join(chats('b', rootB), 's1.jsonl'), 'utf8')
  await sync.applySync(place('b'), rootB, there, false, me)
  assert.equal(fs.readFileSync(path.join(chats('b', rootB), 's1.jsonl'), 'utf8'), before)
  assert.equal(fs.readFileSync(path.join(chats('b', rootB), 's2.jsonl'), 'utf8'), line(rootB, 'new here'))
  // Back to where it was, for what follows.
  fs.writeFileSync(path.join(chats('b', rootB), 's1.jsonl'), line(rootB, 'hello'))
  fs.rmSync(path.join(chats('b', rootB), 's2.jsonl'))
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'a', 'claude')
  fs.writeFileSync(path.join(chats('a', rootA), 's1.jsonl'), line(rootA, 'hello'))
  fs.rmSync(path.join(chats('a', rootA), 's2.jsonl'))
  git(hub, 'update-ref', 'refs/heads/main', git(hub, 'rev-parse', 'main~1').trim())
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'b', 'claude')

  // Going on with the chat there; it comes back here, longer, and the shorter copy is kept aside.
  fs.appendFileSync(path.join(chats('b', rootB), 's1.jsonl'), line(rootB, 'more'))
  assert.equal((await sync.syncProject(place('b'), rootB, remote, me)).up, 1)
  process.env.CLAUDE_CONFIG_DIR = path.join(temp, 'a', 'claude')
  assert.equal((await sync.syncProject(place('a'), rootA, remote, me)).down, 1)
  assert.equal(fs.readFileSync(path.join(chats('a', rootA), 's1.jsonl'), 'utf8'), line(rootA, 'hello') + line(rootA, 'more'))
  const backups = fs.readdirSync(sync.backupFolder())
  assert.equal(fs.readFileSync(path.join(sync.backupFolder(), backups.at(-1), sync.claudeFolderName(rootA), 's1.jsonl'), 'utf8'), line(rootA, 'hello'))
  assert.deepEqual(await sync.syncProject(place('a'), rootA, remote, me), { up: 0, down: 0, skipped: 0, canvas: null })

  assert.equal(sync.projectKey('/x/My Project', null), 'local/My_Project')
  assert.equal(sync.projectKey('/x/y', 'https://github.com/a/../b.git'), 'local/y')
  delete process.env.CLAUDE_CONFIG_DIR
})

test('arranging fills the view in the rows things were in, and only makes them larger', () => {
  const items = [
    { id: 'a', x: 0, y: 0, width: 400, height: 300 },
    { id: 'b', x: 500, y: 40, width: 300, height: 200 },
    { id: 'c', x: 100, y: 600, width: 600, height: 300 },
  ]
  assert.deepEqual(intoRows(items).map((row) => row.map((i) => i.id)), [['a', 'b'], ['c']])
  const { rects, frame } = arrange(items, 16 / 9, 20)
  assert.ok(Math.abs(frame.width / frame.height - 16 / 9) < 1e-9)
  for (const item of items) {
    const r = rects.get(item.id)
    assert.ok(r.width >= item.width - 1 && r.height >= item.height - 1, item.id)
    assert.ok(r.x >= frame.x - 1 && r.y >= frame.y - 1 && r.x + r.width <= frame.x + frame.width + 1 && r.y + r.height <= frame.y + frame.height + 1, item.id)
  }
  const [a, b, c] = ['a', 'b', 'c'].map((id) => rects.get(id))
  assert.ok(a.x + a.width <= b.x && a.y + a.height <= c.y && b.y + b.height <= c.y)
  // Rows reach both sides.
  assert.ok(Math.abs(b.x + b.width - (frame.x + frame.width)) <= 1 && Math.abs(c.x + c.width - (frame.x + frame.width)) <= 1)
  assert.equal(arrange([], 1), null)
})

test('the address bar takes addresses and searches', () => {
  assert.deepEqual(['youtube.com', 'localhost:3000/x', 'https://a.b/c?d', 'how to center a div', 'vite.config.ts docs', '192.168.1.4'].map(browserAddress), [
    'https://youtube.com/', 'http://localhost:3000/x', 'https://a.b/c?d', `${SEARCH}how%20to%20center%20a%20div`, `${SEARCH}vite.config.ts%20docs`, 'http://192.168.1.4/',
  ])
  assert.equal(browserAddress('  '), null)
})
