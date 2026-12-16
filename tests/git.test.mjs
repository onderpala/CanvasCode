// Git operations, against real repositories in a temporary folder.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { build } from 'esbuild'

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'canvascode-git-')))
after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))
const outfile = path.join(temp, 'git.mjs')
await build({ entryPoints: ['electron/git.ts'], bundle: true, platform: 'node', format: 'esm', outfile })
const { Repository, cloneName, parseStatus } = await import(`file://${outfile.replaceAll('\\', '/')}`)

// Nothing from this computer's own git settings.
process.env.GIT_CONFIG_GLOBAL = path.join(temp, 'none')
process.env.GIT_CONFIG_NOSYSTEM = '1'
const access = { token: null, identity: { name: 'Test', email: 'test@example.com' } }
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const write = (dir, name, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
  fs.writeFileSync(path.join(dir, name), text)
}
const files = async (repo) => (await repo.status()).files.map((f) => `${f.kind} ${f.relative}`).sort()

async function fresh(name) {
  const dir = path.join(temp, name)
  fs.mkdirSync(dir)
  await Repository.init(dir)
  return { dir, repo: await Repository.find(dir) }
}

test('commits exactly the chosen files, whatever their names', async () => {
  const { dir, repo } = await fresh('commit')
  assert.equal((await repo.status()).head, null)
  const odd = 'src/a [b] ğ$(x).ts'
  write(dir, odd, 'one\n')
  write(dir, 'src/a b.ts', 'x\n')
  write(dir, '-n.ts', 'y\n')
  assert.deepEqual(await files(repo), ['new -n.ts', 'new src/a b.ts', `new ${odd}`].sort())
  await repo.commit([path.join(dir, odd), path.join(dir, '-n.ts')], 'First', access)
  assert.deepEqual(await files(repo), ['new src/a b.ts'])
  assert.equal(git(dir, 'log', '-1', '--format=%an %ae %s'), 'Test test@example.com First')

  write(dir, odd, 'two\n')
  fs.rmSync(path.join(dir, '-n.ts'))
  assert.deepEqual(await files(repo), ['deleted -n.ts', `modified ${odd}`, 'new src/a b.ts'].sort())
  assert.deepEqual(await repo.committed([odd, '-n.ts', 'src/a b.ts'].map((f) => path.join(dir, f))), {
    [path.join(dir, odd)]: 'one\n', [path.join(dir, '-n.ts')]: 'y\n', [path.join(dir, 'src/a b.ts')]: null,
  })
  // Something staged by hand stays out of a commit of other files.
  git(dir, 'add', 'src/a b.ts')
  await repo.commit([path.join(dir, '-n.ts')], 'Delete', access)
  assert.deepEqual(await files(repo), [`modified ${odd}`, 'new src/a b.ts'].sort())
})

test('pushes, pulls and switches branches, and says which files that changed', async () => {
  const { dir, repo } = await fresh('one')
  const server = path.join(temp, 'server.git')
  git(temp, 'init', '--bare', '-b', 'main', server)
  write(dir, 'a.ts', 'a\n')
  await repo.commit([path.join(dir, 'a.ts')], 'A', access)
  await assert.rejects(repo.push(access), /not on a server/)
  await repo.addRemote(server)
  await repo.push(access)
  assert.deepEqual([(await repo.status()).upstream, (await repo.status()).ahead], ['origin/main', 0])

  const other = path.join(temp, 'two')
  git(temp, 'clone', '-q', server, other)
  const second = await Repository.find(other)
  write(other, 'b.ts', 'b\n')
  await second.commit([path.join(other, 'b.ts')], 'B', access)
  await second.push(access)

  write(dir, 'c.ts', 'c\n')
  await repo.commit([path.join(dir, 'c.ts')], 'C', access)
  await assert.rejects(repo.push(access), /Pull first/)
  await repo.fetch(access)
  assert.deepEqual([(await repo.status()).ahead, (await repo.status()).behind], [1, 1])
  assert.deepEqual(await repo.pull(access), [path.join(dir, 'b.ts')])
  await repo.push(access)

  assert.deepEqual(await repo.switchTo('idea', true), [])
  fs.rmSync(path.join(dir, 'a.ts'))
  await repo.commit([path.join(dir, 'a.ts')], 'Drop', access)
  assert.deepEqual(await repo.switchTo('main', false), [path.join(dir, 'a.ts')])
  assert.deepEqual((await repo.branches()).map((b) => `${b.name}: ${b.subject.slice(0, 5)}`).sort(), ['idea: Drop', 'main: Merge'])
  await assert.rejects(async () => repo.switchTo('--orphan', false))
})

test('reports conflicts, and commits the merge once they are solved', async () => {
  const { dir, repo } = await fresh('merge')
  const a = path.join(dir, 'a.ts')
  write(dir, 'a.ts', '1\n')
  await repo.commit([a], '1', access)
  await repo.switchTo('side', true)
  write(dir, 'a.ts', '2\n')
  await repo.commit([a], '2', access)
  await repo.switchTo('main', false)
  write(dir, 'a.ts', '3\n')
  await repo.commit([a], '3', access)
  assert.throws(() => git(dir, '-c', 'user.name=x', '-c', 'user.email=x@x', 'merge', 'side'))
  assert.deepEqual([await files(repo), (await repo.status()).merging], [['conflict a.ts'], true])
  write(dir, 'a.ts', '4\n')
  await repo.commit([a], 'Merge', access)
  assert.deepEqual([await files(repo), (await repo.status()).merging], [[], false])
})

test('spells paths the way the folder was opened', async () => {
  const { dir } = await fresh('linked')
  write(dir, 'sub/a.ts', 'a\n')
  const link = path.join(temp, 'link')
  fs.symlinkSync(dir, link, 'junction')
  const paths = async (folder) => (await (await Repository.find(folder)).status()).files.map((f) => f.path)
  assert.deepEqual(await paths(link), [path.join(link, 'sub', 'a.ts')])
  assert.deepEqual(await paths(path.join(link, 'sub')), [path.join(link, 'sub', 'a.ts')])
  const inner = path.join(temp, 'inner')
  fs.symlinkSync(path.join(dir, 'sub'), inner, 'junction')
  assert.deepEqual(await paths(inner), [path.join(dir, 'sub', 'a.ts')])
})

test('accepts only addresses that cannot run programs', () => {
  assert.equal(cloneName('https://github.com/o/r.git'), 'r')
  assert.equal(cloneName('https://github.com/o/my.repo'), 'my.repo')
  assert.equal(cloneName('git@github.com:o/r.git'), 'r')
  for (const bad of ['ext::sh -c x', '--upload-pack=x', '/etc', 'file:///x/y', 'http://x/y', 'https://github.com/o/..', '-oProxy@h:a/b', 'https://u:p@h/r']) {
    assert.equal(cloneName(bad), null, bad)
  }
  assert.deepEqual(parseStatus('# branch.oid (initial)\0# branch.head main\0'), {
    branch: 'main', head: null, upstream: null, ahead: 0, behind: 0, files: [],
  })
})
