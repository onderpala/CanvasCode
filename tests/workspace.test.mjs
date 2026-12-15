// Opening, watching and saving a folder, against the real file system.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { build } from 'esbuild'

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'canvascode-test-')))
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

const outfile = path.join(temp, 'workspace.mjs')
await build({
  entryPoints: ['electron/workspace.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile,
})
const { Workspace } = await import(`file://${outfile.replaceAll('\\', '/')}`)

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

for (const git of [true, false]) {
  test(`a folder ${git ? 'in git' : 'without git'}`, async (t) => {
    const root = path.join(temp, git ? 'with git' : 'plain')
    const at = (file) => path.join(root, file)
    const write = (file, content) => {
      fs.mkdirSync(path.dirname(at(file)), { recursive: true })
      fs.writeFileSync(at(file), content)
    }
    write('a.ts', 'a')
    write('src/b ö.ts', '﻿b\r\nx')
    write('src/deep/c.js', 'c')
    write('node_modules/x/i.js', 'n')
    write('.hidden/h.ts', 'h')
    write('src/binary.ts', Buffer.from([0xff, 0xfe, 0, 1]))
    write('big.json', 'x'.repeat(400_001))
    write('secret/s.ts', 's')
    write('.gitignore', 'secret/\ngenerated.ts\n')
    if (git) execFileSync('git', ['init', '-q'], { cwd: root })

    let events = []
    const { workspace, opened } = await Workspace.open(root, (changes) => events.push(changes))
    t.after(() => workspace.close())
    /** Wait for events matching `expected`, then make sure nothing else follows. */
    const changes = async (expected) => {
      const seen = () => ({
        changed: [...new Set(events.flatMap((e) => e.changed.map((f) => `${f.name}=${f.content}`)))].sort(),
        removed: [...new Set(events.flatMap((e) => e.removed.map((f) => path.relative(root, f).split(path.sep).join('/'))))].sort(),
      })
      const size = (c) => c.changed.length + c.removed.length
      for (let i = 0; i < 50 && size(seen()) < size(expected); i++) await wait(100)
      await wait(400)
      assert.deepEqual(seen(), expected)
      events = []
    }

    const names = opened.files.map((f) => `${f.folder}/${f.name}`.split('/').slice(1).join('/')).sort()
    assert.deepEqual(names, ['a.ts', ...(git ? [] : ['secret/s.ts']), 'src/b ö.ts', 'src/deep/c.js'])
    assert.equal(opened.tooLarge, 1)
    assert.equal(opened.unreadable, 1)
    assert.equal(opened.watching, true)
    assert.equal(opened.files.find((f) => f.name === 'b ö.ts').content, '﻿b\r\nx')
    await wait(300)
    events = []

    write('a.ts', 'a2')
    await changes({ changed: ['a.ts=a2'], removed: [] })

    fs.writeFileSync(at('a.tmp'), 'a3')
    fs.renameSync(at('a.tmp'), at('a.ts'))
    await changes({ changed: ['a.ts=a3'], removed: [] })

    write('new/dir/n.ts', 'n')
    write('node_modules/y.js', 'y')
    write('generated.ts', 'g')
    await changes({ changed: [...(git ? [] : ['generated.ts=g']), 'n.ts=n'], removed: [] })

    fs.rmSync(at('new'), { recursive: true })
    await changes({ changed: [], removed: ['new/dir/n.ts'] })

    const a = opened.files.find((f) => f.name === 'a.ts')
    assert.equal(await workspace.changedSince(a.path, a.mtimeMs), true)
    const mtimeMs = await workspace.write(a.path, 'mine')
    assert.equal(fs.readFileSync(at('a.ts'), 'utf8'), 'mine')
    assert.equal(await workspace.changedSince(a.path, mtimeMs), false)
    await changes({ changed: [], removed: [] })
    assert.equal(workspace.canWrite(path.join(temp, 'elsewhere.ts')), false)

    const name = path.basename(root)
    assert.equal(workspace.folderPath(name), root)
    assert.equal(workspace.folderPath(`${name}/src/deep`), path.join(root, 'src', 'deep'))
    for (const bad of ['other/src', `${name}/../x`, `${name}/`, `${name}/a\\..\\..`]) {
      assert.equal(workspace.folderPath(bad), null)
    }
  })
}

test('a renamed directory moves its files', async (t) => {
  const root = path.join(temp, 'rename')
  fs.mkdirSync(path.join(root, 'old'), { recursive: true })
  fs.writeFileSync(path.join(root, 'old', 'f.ts'), 'f')
  const board = new Set()
  const { workspace, opened } = await Workspace.open(root, ({ changed, removed }) => {
    for (const file of removed) board.delete(file)
    for (const file of changed) board.add(file.path)
  })
  t.after(() => workspace.close())
  for (const file of opened.files) board.add(file.path)
  fs.renameSync(path.join(root, 'old'), path.join(root, 'renamed'))
  const expected = path.join(root, 'renamed', 'f.ts')
  for (let i = 0; i < 50 && !(board.size === 1 && board.has(expected)); i++) await wait(100)
  assert.deepEqual([...board], [expected])
})
