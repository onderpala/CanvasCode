import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
test.after(() => server.close())
const { readManifest, pluginId, needs } = await server.ssrLoadModule('/src/plugins/manifest.ts')
const { Plugins } = await server.ssrLoadModule('/electron/plugins.ts')
const learn = await server.ssrLoadModule('/src/ignore/learn.ts')
const { noiseInName, noiseInText } = await server.ssrLoadModule('/src/ignore/noise.ts')
const { toHtml } = await server.ssrLoadModule('/examples/plugins/markdown-preview/markdown.js')

const manifest = (extra) => JSON.stringify({ id: 'a', api: 1, main: 'main.js', ...extra })

test('plugin.json is checked, with a reason a person can act on', () => {
  assert.equal(readManifest('a', manifest()).problem, null)
  assert.deepEqual(needs(readManifest('a', manifest({ permissions: ['files:read'], network: ['https://*.x.com'] }))), ['files:read', 'network:https://*.x.com'])
  for (const [folder, extra] of [
    ['b', {}], ['a', { api: 2 }], ['a', { main: '../x.js' }], ['a', { main: '/etc/x' }], ['a', { main: 'x/.git/y' }], ['a', { main: undefined }],
    ['a', { permissions: ['all'] }], ['a', { permissions: ['toString'] }], ['a', { network: ["https://x.com; script-src *"] }],
    ['a', { network: ['http://x.com'] }], ['1.2', { id: '1.2' }], ['A', { id: 'A' }],
  ]) assert.ok(readManifest(folder, manifest(extra)).problem, JSON.stringify(extra))
  assert.ok(readManifest('a', '{').problem && readManifest('a', null).problem && readManifest('a', 'null').problem)
  assert.equal(pluginId('Işık & Çizgi Önizleme!'), 'isik-cizgi-onizleme')
  assert.equal(pluginId('3D 世界'), 'd')
  assert.equal(pluginId('世界'), 'plugin')
})

test('plugins are made, served, noticed when they change, and kept to their folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvascode-plugins-'))
  const seen = []
  const plugins = new Plugins(root, (list) => seen.push(list))
  const get = async (url) => {
    const response = await plugins.serve(new URL(url))
    return [response.status, await response.text(), response.headers]
  }
  try {
    assert.deepEqual(await plugins.start(), [])
    assert.deepEqual(plugins.examples.map((p) => [p.id, p.problem]).sort(), [['markdown-preview', null], ['todo-finder', null]])
    const id = await plugins.create('Word Count', 'Count "words"\nplease')
    assert.equal(await plugins.create('Word count', ''), 'word-count-2')
    const [plugin] = seen[0]
    assert.deepEqual([id, plugin.id, plugin.problem, plugin.description], ['word-count', 'word-count', null, 'Count "words"'])

    const [status, text, headers] = await get('plugin://word-count/main.js')
    assert.ok(status === 200 && text.includes('Word Count') && headers.get('content-type').startsWith('text/javascript'))
    assert.match(headers.get('content-security-policy'), /connect-src 'self' data: blob: ;/)
    assert.equal((await get('plugin://word-count/canvascode.js'))[0], 200)
    await fs.writeFile(path.join(root, 'secret'), 'no')
    await fs.symlink(path.join(root, 'secret'), path.join(root, id, 'link.js'))
    for (const url of ['%2e%2e/secret', '..%2fsecret', 'link.js', '.canvascode/GUIDE.md', 'nothing.js', '']) {
      assert.equal((await get(`plugin://word-count/${url}`))[0], 404, url)
    }
    assert.equal((await get('plugin://other/main.js'))[0], 404)

    await fs.writeFile(path.join(root, id, 'a b" & c.js'), '')
    const task = await plugins.task(id)
    assert.ok(task.endsWith('The files so far: @main.js @panel.html @panel.js @plugin.json') && !/["\n%]/.test(task), task)
    const brief = await fs.readFile(path.join(root, id, '.canvascode/BRIEF.md'), 'utf8')
    for (const part of ['Count "words"\nplease', '## plugin.json', 'export interface Canvas', '### todo-finder/main.js', 'var(--surface)']) {
      assert.ok(brief.includes(part), part)
    }
    assert.ok(!brief.includes('## Sharing') && !brief.includes('](') && brief.length < 30_000)
    await plugins.task('word-count-2')
    assert.match(await fs.readFile(path.join(root, 'word-count-2/.canvascode/BRIEF.md'), 'utf8'), /Nothing yet\. Say/)

    const before = seen.length
    await fs.writeFile(path.join(root, id, 'main.js'), '// new')
    for (let i = 0; i < 40 && seen.length === before; i++) await new Promise((r) => setTimeout(r, 50))
    const changed = seen.at(-1)
    assert.notEqual(changed.find((p) => p.id === id).revision, plugin.revision)
    assert.equal(changed.find((p) => p.id === 'word-count-2').revision, seen[before - 1].find((p) => p.id === 'word-count-2').revision)
    await new Promise((r) => setTimeout(r, 300))
    const quiet = seen.length
    await plugins.log(id, 'oops')
    await new Promise((r) => setTimeout(r, 400))
    assert.equal(seen.length, quiet, 'the log does not reload the plugin')
    assert.match(await fs.readFile(path.join(root, id, '.canvascode/log.txt'), 'utf8'), /oops/)

    const copy = await fs.mkdtemp(path.join(os.tmpdir(), 'canvascode-copy-'))
    await assert.rejects(plugins.installFrom(copy), /no plugin.json/)
    await fs.writeFile(path.join(copy, 'plugin.json'), JSON.stringify({ id: '../up', api: 1, main: 'a.js' }))
    await assert.rejects(plugins.installFrom(copy), /cannot be used/)
    await fs.writeFile(path.join(copy, 'plugin.json'), JSON.stringify({ id: 'fine', api: 1, main: 'a.js' }))
    assert.equal(await plugins.installFrom(copy), 'fine')
    await assert.rejects(plugins.installFrom(copy), /installed already/)
    assert.throws(() => plugins.folder('../x'))
    assert.deepEqual((await fs.readdir(root)).filter((n) => n.startsWith('.')), [])
    await fs.rm(copy, { recursive: true })
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

const file = (path, text = 'const a = 1\n') => ({ path, text })
const open = (memory = learn.emptyMemory()) => learn.visit(memory, '/p', 1e13)
const found = (memory, files, hidden = new Set(), root = '/p') => Object.fromEntries(learn.suggest(memory, root, files, hidden).map((g) => [g.reason, g.paths]))

test('noise is told from code', () => {
  for (const name of ['package-lock.json', 'a/vendor/x.js', 'a/jquery.min.js', 'b/__snapshots__/x.ts', 'x_pb2.py', 'api.generated.ts']) assert.ok(noiseInName(name), name)
  for (const name of ['package.json', 'src/generate.ts', 'src/vendor.ts', 'lock.ts', 'src/app.ts', 'toString/a.ts']) assert.equal(noiseInName(name), null, name)
  assert.ok(noiseInText('a.go', '// Code generated by protoc. DO NOT EDIT.\npackage a'))
  assert.equal(noiseInText('a.ts', "export const NOTE = 'DO NOT EDIT'"), null)
  assert.ok(noiseInText('a.js', 'a'.repeat(6000)))
  assert.ok(noiseInText('a.json', ' '.repeat(100_001)))
})

test('ignoring learns from what is hidden, shown and opened', () => {
  const files = [file('src/app.ts'), file('src/app.test.ts'), file('lib/b.test.ts'), file('package-lock.json')]
  let memory = open()
  assert.deepEqual(found(memory, files), { 'Lock files': ['package-lock.json'] })
  assert.deepEqual(found(learn.keep(memory, '/p', ['package-lock.json']), files), {})
  // Hidden by hand three times, in any project: the kind is what counts.
  for (const [i, path] of ['a.test.ts', 'b.test.ts', 'c.test.ts'].entries()) memory = learn.learnHidden(memory, `/q${i}`, [path])
  for (const path of ['x.ts', 'y.ts']) memory = learn.learnUsed(memory, '/p', path)
  assert.deepEqual(found(memory, files)['You often hide .test.ts files'], ['src/app.test.ts', 'lib/b.test.ts'])
  assert.ok(!found(memory, files)['You often hide .ts files'])
  // Opened: neither this file nor, after one more, its kind.
  memory = learn.learnUsed(memory, '/p', 'src/app.test.ts')
  assert.equal(found(memory, files)['You often hide .test.ts files'], undefined)

  memory = learn.learnHidden(open(), '/p', ['lib/'])
  assert.deepEqual(found(memory, files)['You hid these before'], ['lib/b.test.ts'])
  memory = learn.learnShown(memory, '/p', ['lib/b.test.ts'], files.map((f) => f.path))
  assert.equal(found(memory, files)['You hid these before'], undefined)

  memory = learn.ignore(open(), '/p', ['package-lock.json'])
  memory = learn.learnShown(memory, '/p', ['package-lock.json'], files.map((f) => f.path))
  assert.deepEqual([learn.projectOf(memory, '/p').ignored, found(memory, files)], [[], {}])
})

test('folders no one opens are suggested after enough visits, and never without asking', () => {
  const files = [...Array(12).keys()].map((i) => file(`src/a${i}.ts`)).concat([...Array(6).keys()].map((i) => file(`old/deep/b${i}.ts`)))
  let memory = learn.emptyMemory()
  for (let i = 1; i <= 6; i++) memory = learn.visit(memory, '/p', i * 1e8)
  for (let i = 0; i < 10; i++) memory = learn.learnUsed(memory, '/p', `src/a${i}.ts`)
  const groups = learn.suggest(memory, '/p', files, new Set())
  assert.deepEqual(groups.map((g) => [g.paths.length, g.sure]), [[6, false]])
  assert.equal(learn.visit(memory, '/p', 6e8 + 1000).projects['/p'].visits, 6)
})

test('an answer from Claude only ever names files that exist', () => {
  const paths = ['src/a.ts', 'data/x.json', 'data/y.json', 'keep.json']
  const memory = learn.keep(open(), '/p', ['keep.json'])
  const answer = 'Here:\n```json\n[{"reason":"Data","paths":["data/","/etc/passwd","keep.json"]},{"reason":"All","paths":["/",""]},5]\n```'
  assert.deepEqual(learn.readSorted(answer, paths, memory, '/p'), [{ reason: 'Claude: Data', paths: ['data/x.json', 'data/y.json'], sure: false }])
  assert.throws(() => learn.readSorted('sorry', paths, memory, '/p'))
})

test('the Markdown example formats text and never lets HTML through', () => {
  const html = toHtml('# Hi *you*\n\n- one\n  - two\n- [x] done\n\n1. a\n2. b\n\n| a | b |\n|---|---|\n| `x` | **z** |\n\n```js\na < b\n```\n> quote\n\n[l](https://x.y/a_b_c) and snake_case_name')
  for (const part of ['<h1>Hi <em>you</em></h1>', '<ul><li>one<ul><li>two</li></ul></li><li><input type="checkbox" disabled checked>done</li></ul>', '<ol><li>a</li><li>b</li></ol>', '<strong>z</strong>', '<pre><code>a &lt; b</code></pre>', '<blockquote><p>quote</p></blockquote>', '<a href="https://x.y/a_b_c">l</a> and snake_case_name']) assert.ok(html.includes(part), part + '\n' + html)
  const bad = toHtml('<img src=x onerror=alert(1)> [a](x"onclick="alert(1)) `<b>` **<script>**')
  assert.ok(!/<(img|script|b)\b/.test(bad) && !/"onclick/.test(bad), bad)
})
