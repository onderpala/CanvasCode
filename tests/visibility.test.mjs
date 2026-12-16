// Hiding rules, and where cards go when they come back.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { build } from 'esbuild'

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvascode-test-'))
after(() => fs.rmSync(temp, { recursive: true, force: true }))

async function load(entry) {
  const outfile = path.join(temp, `${path.basename(entry, '.ts')}.mjs`)
  await build({ entryPoints: [entry], bundle: true, format: 'esm', outfile })
  return import(`file://${outfile.replaceAll('\\', '/')}`)
}
const { hiddenIds, NO_RULES, onlyShowing, withHidden } = await load('src/canvas/visibility.ts')
const { findFreeSpot } = await load('src/canvas/folders.ts')
const { layoutNodes, placeReturning } = await load('src/canvas/placeByFolder.ts')

const file = (full) => ({ id: full, folder: full.slice(0, full.lastIndexOf('/')), name: full.split('/').pop() })
const files = ['p/a.ts', 'p/src/b.ts', 'p/src/ui/c.ts', 'p/src/ui/d.ts', 'p/src2/e.ts'].map(file)
const folder = (p) => ({ kind: 'folder', path: p })
const one = (full) => ({ kind: 'file', file: file(full) })
const hidden = (rules, list = files) => [...hiddenIds(rules, list)]

test('a hidden folder takes its subfolders and later files along, not its namesakes', () => {
  const rules = withHidden(NO_RULES, [folder('p/src')], true)
  assert.deepEqual(hidden(rules), ['p/src/b.ts', 'p/src/ui/c.ts', 'p/src/ui/d.ts'])
  assert.deepEqual(hidden(rules, [file('p/src/new.ts'), file('p/src2/new.ts')]), ['p/src/new.ts'])
})

test('one file can be shown inside a hidden folder', () => {
  let rules = withHidden(NO_RULES, [folder('p/src')], true)
  rules = withHidden(rules, [one('p/src/ui/c.ts')], false)
  assert.deepEqual(hidden(rules), ['p/src/b.ts', 'p/src/ui/d.ts'])
  rules = withHidden(rules, [folder('p/src')], false)
  assert.equal(rules.size, 0)
})

test('hiding and showing again leaves no rules behind', () => {
  const rules = withHidden(withHidden(NO_RULES, [one('p/a.ts')], true), [one('p/a.ts')], false)
  assert.equal(rules.size, 0)
})

test('show only', () => {
  assert.deepEqual(hidden(onlyShowing([folder('p/src/ui')])), ['p/a.ts', 'p/src/b.ts', 'p/src2/e.ts'])
  assert.deepEqual(hidden(onlyShowing([one('p/a.ts'), one('p/src2/e.ts')])), [
    'p/src/b.ts', 'p/src/ui/c.ts', 'p/src/ui/d.ts',
  ])
  assert.deepEqual(hidden(onlyShowing([folder('p')])), [])
})

const overlaps = (nodes) =>
  nodes.some((a, i) =>
    nodes.slice(i + 1).some(
      (b) =>
        Math.abs(a.position.x - b.position.x) < 440 && Math.abs(a.position.y - b.position.y) < 320,
    ),
  )
const board = () => {
  const nodes = files.map(({ id, folder, name }) => ({
    id, position: { x: 0, y: 0 }, data: { path: id, folder, name, width: 440, height: 320 },
  }))
  const positions = layoutNodes(nodes)
  return { positions, nodes: nodes.map((n) => ({ ...n, position: positions.get(n.id) })) }
}
const moved = (nodes, positions) => nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position }))

test('a card comes back to its old place when that is free', () => {
  const { nodes, positions } = board()
  assert.equal(placeReturning(nodes, new Set(['p/a.ts']), new Set(), positions).positions.size, 0)
})

test('after tidying, returning cards are laid out with the rest', () => {
  const { nodes } = board()
  const positions = layoutNodes(nodes.slice(1))
  const tidied = moved(nodes, positions)
  const result = placeReturning(tidied, new Set(['p/a.ts']), new Set(['p/a.ts']), positions)
  assert.equal(result.relaid, true)
  assert.equal(overlaps(moved(tidied, result.positions)), false)
})

test('cards moved by hand stay where they are', () => {
  const { nodes, positions } = board()
  const home = nodes[0].position
  nodes[1] = { ...nodes[1], position: { x: home.x + 10, y: home.y + 10 } }
  const result = placeReturning(nodes, new Set(['p/a.ts']), new Set(), positions)
  assert.deepEqual([...result.positions.keys()], ['p/a.ts'])
  assert.equal(overlaps(moved(nodes, result.positions)), false)
})

test('a new file goes where its folder does not reach over another one', () => {
  const card = (folder, x, y) => ({ id: `${folder}${x},${y}`, folder, x, y, width: 400, height: 300 })
  const size = { width: 400, height: 300 }
  // b is right below ui, the space beside ui is free.
  assert.deepEqual(findFreeSpot('p/ui', size, [card('p/ui', 0, 0), card('p', 0, 450)]), { x: 448, y: 0 })
  // A gap in the folder's own grid comes first.
  const grid = [card('p/ui', 0, 0), card('p/ui', 448, 0), card('p/ui', 0, 348)]
  assert.deepEqual(findFreeSpot('p/ui', size, grid), { x: 448, y: 348 })
})
