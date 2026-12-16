// What is remembered about files another program changed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents: `export * from './src/changes/changes.ts'; export * from './src/changes/lineDiff.ts'`,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', write: false,
})
const { countChangedLines, keepChanges, recordDiskChanges, recordSave, resetChanges, useChanges } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)

const file = (path, content, mtimeMs = 1) => ({ path, folder: 'p', name: path, language: 'typescript', content, mtimeMs })
const changes = () => useChanges.getState().byPath
const change = (...files) => recordDiskChanges({ changed: files, removed: [] })

test('counts added and removed lines', () => {
  const count = (a, b) => { const c = countChangedLines(a, b); return [c.added, c.removed] }
  assert.deepEqual(count('a\nb\nc\n', 'a\nx\nc\nd\n'), [2, 1])
  assert.deepEqual(count('a\nb\nc\nd\n', 'b\nc\nX\nd\n'), [1, 1])
  assert.deepEqual(count(null, 'a\nb\n'), [2, 0])
  assert.deepEqual(count('a\n', null), [0, 1])
  assert.deepEqual(count('a\r\nb\r\n', 'a\nb\n'), [0, 0])
})

test('a change remembers the version before the first one, until kept', () => {
  resetChanges([file('a', 'one\n')])
  change(file('a', 'two\n', 2))
  change(file('a', 'three\n', 3))
  assert.deepEqual([changes().a.before, changes().a.after, changes().a.mtimeMs], ['one\n', 'three\n', 3])
  keepChanges(['a'])
  assert.deepEqual(changes(), {})
  change(file('a', 'four\n', 4))
  assert.equal(changes().a.before, 'three\n')
})

test('going back to the start leaves no change', () => {
  resetChanges([file('a', 'one\n'), file('b', 'b\n')])
  change(file('a', 'two\n', 2), file('new', 'n\n'))
  recordDiskChanges({ changed: [], removed: ['b'] })
  assert.deepEqual(Object.values(changes()).map((c) => [c.path, c.before, c.after]), [
    ['a', 'one\n', 'two\n'], ['new', null, 'n\n'], ['b', 'b\n', null],
  ])
  change(file('a', 'one\n', 3), file('b', 'b\n', 3))
  recordDiskChanges({ changed: [], removed: ['new'] })
  assert.deepEqual(changes(), {})
})

test('a save by the user is no change, but counts towards one', () => {
  resetChanges([file('a', 'one\n'), file('b', 'b\n')])
  recordSave('b', 'mine\n', 2)
  assert.deepEqual(changes(), {})
  change(file('b', 'claude\n', 3))
  assert.equal(changes().b.before, 'mine\n')
  recordSave('b', 'claude and me\n', 4)
  assert.deepEqual([changes().b.before, changes().b.after, changes().b.mtimeMs], ['mine\n', 'claude and me\n', 4])
})
