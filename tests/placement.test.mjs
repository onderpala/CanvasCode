// Where windows attached to the screen end up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/screen/placement.ts'], bundle: true, format: 'esm', write: false,
})
const { firstPlacement, floatAt, resize, settle } = await import(
  `data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`
)
const area = { width: 1000, height: 800 }

test('a window keeps its distance from the nearest corner', () => {
  const p = floatAt({ x: 700, y: 20, width: 280, height: 200 }, area)
  assert.deepEqual([p.x, p.fromRight, p.y, p.fromBottom], [20, true, 20, false])
})

test('a moved window snaps to edges and stays inside', () => {
  const at = (x, y) => { const r = settle({ x, y, width: 300, height: 200 }, area); return [r.x, r.y] }
  assert.deepEqual(at(8, 400), [0, 400])
  assert.deepEqual(at(695, 595), [700, 600])
  assert.deepEqual(at(-500, 5000), [0, 600])
})

test('resizing stops at the minimum size and the area', () => {
  const r = { x: 100, y: 100, width: 300, height: 200 }
  assert.deepEqual(resize(r, 'nw', 900, 900, area), { x: 160, y: 160, width: 240, height: 140 })
  assert.deepEqual(resize(r, 'se', 5000, 5000, area), { x: 100, y: 100, width: 900, height: 700 })
})

test('first place: over the card in view, else a corner', () => {
  const over = firstPlacement({ x: 100, y: 50, width: 400, height: 300 }, area, 0)
  assert.deepEqual([over.x, over.y, over.width, over.height], [100, 50, 400, 300])
  const away = firstPlacement({ x: -900, y: 50, width: 400, height: 300 }, area, 1)
  assert.deepEqual([away.fromRight, away.x, away.y], [true, 40, 40])
  // A card seen from far away gets a usable size.
  assert.ok(firstPlacement({ x: 10, y: 10, width: 30, height: 20 }, area, 0).width >= 360)
})
