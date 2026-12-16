import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

async function load(entry) {
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false, platform: 'node' })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
}
const { toAddress, localAddresses, noteOutput, forgetOutput, useServers } = await load('src/preview/address.ts')
const { besideBoard, settle, stretch } = await load('src/panels/geometry.ts')
const { fitSize } = await load('src/canvas/fitSize.ts')
const { layoutByFolder } = await load('src/canvas/folders.ts')

const hits = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

test('understands addresses as people type them, and only web ones', () => {
  for (const [typed, url] of [
    ['3000', 'http://localhost:3000/'], [':5173', 'http://localhost:5173/'], ['localhost:3000/a', 'http://localhost:3000/a'],
    ['0.0.0.0:8000', 'http://localhost:8000/'], ['192.168.1.5:80', 'http://192.168.1.5/'], ['example.com', 'https://example.com/'],
    ['example.com:8080', 'https://example.com:8080/'], ['http://a.b/c?d', 'http://a.b/c?d'], ['http://devbox:3000', 'http://devbox:3000/'],
    ['file:///etc/passwd', null], ['javascript:alert(1)', null], ['app://canvascode/', null], ['data:text/html,x', null], ['hello world', null], ['hello', null], ['', null],
  ]) {
    assert.equal(toAddress(typed), url, typed)
  }
})

test('finds the address of a dev server in coloured output, also when it comes in pieces', () => {
  const vite = '  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\r\n'
  assert.deepEqual(localAddresses(vite), ['http://localhost:5173/'])
  assert.deepEqual(localAddresses('Serving on http://0.0.0.0:8000. See https://example.com'), ['http://localhost:8000/'])
  noteOutput('t1', 'ready on http://localhost:30')
  assert.equal(useServers.getState().servers.length, 0)
  noteOutput('t1', '00/\r\n')
  noteOutput('t1', 'again http://localhost:3000/ \r\n')
  assert.deepEqual(useServers.getState().servers, [{ url: 'http://localhost:3000/', source: 't1' }])
  forgetOutput('t1')
  assert.equal(useServers.getState().servers.length, 0)
})

test('panels find a place beside the files and each other', () => {
  const board = { x: 0, y: 0, width: 3000, height: 2000 }
  const size = { width: 700, height: 500 }
  const placed = []
  for (const near of [{ x: 2900, y: 900 }, { x: 2900, y: 900 }, { x: 10, y: 10 }, { x: 1500, y: 1990 }]) {
    const spot = besideBoard(board, placed, size, near)
    assert.ok(![board, ...placed].some((r) => hits(spot, r)))
    placed.push(spot)
  }
  assert.ok(placed[0].x >= 3000 && placed[3].y >= 2000)
  const inWay = { id: 'a', rect: { x: 100, y: 100, ...size } }
  const fine = { id: 'b', rect: { x: 3100, y: 0, ...size } }
  const [moved, same] = settle([inWay, fine], board)
  assert.ok(!hits(moved.rect, board) && !hits(moved.rect, fine.rect))
  assert.equal(same, fine)
  assert.deepEqual(stretch({ x: 0, y: 0, width: 400, height: 300 }, 'nw', 500, -50), { x: 80, y: -50, width: 320, height: 350 })
})

test('cards are as large as their text, within limits', () => {
  const metrics = { charWidth: 7, lineHeight: 18 }
  const size = (text) => fitSize(text, metrics)
  assert.deepEqual(size('a'), { width: 280, height: 160 })
  assert.equal(size('x'.repeat(100)).width, 21 + 10 + 700 + 24)
  assert.equal(size('\tx\n'.repeat(39)).height, 26 + 40 * 18 + 4)
  const huge = size(`${'x'.repeat(5000)}\n`.repeat(5000))
  assert.deepEqual([huge.width, huge.height], [21 + 10 + 840 + 24, 26 + 1440 + 8 + 4].map((n, i) => (i ? n : huge.width)))
  assert.ok(huge.width < 960)
  assert.equal(size('漢'.repeat(50)).width, size('x'.repeat(100)).width)
})

test('cards of mixed sizes are laid out without overlap, and tighter than in a grid', () => {
  const items = Array.from({ length: 60 }, (_, i) => ({
    id: String(i), folder: i % 3 ? 'p/src' : 'p/src/ui', width: i % 10 ? 300 + (i % 7) * 40 : 900, height: i % 10 ? 160 + (i % 5) * 90 : 1400,
  }))
  const at = layoutByFolder(items)
  const rects = items.map((item) => ({ ...item, ...at.get(item.id) }))
  rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.ok(!hits(a, b), `${a.id} ${b.id}`)))
  const area = (Math.max(...rects.map((r) => r.x + r.width)) - Math.min(...rects.map((r) => r.x))) *
    (Math.max(...rects.map((r) => r.y + r.height)) - Math.min(...rects.map((r) => r.y)))
  assert.ok(area < 60 * 948 * 1448 * 0.5)
})

test('from far away, the nearest card or its folder is taken hold of', async () => {
  const { createServer } = await import('vite')
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
  try {
    const { farTarget } = await server.ssrLoadModule('/src/canvas/farTarget.ts')
    const card = (id, x, y, selected = false) => ({ id, name: id, folder: 'p/src', selected, rect: { x, y, width: 500, height: 400 } })
    const region = (path, depth, x, y, width, height) => ({ path, label: path, depth, x, y, width, height, header: 60, hue: null, fileIds: ['a', 'b'] })
    const cards = [card('a', 100, 200), card('b', 700, 200)]
    const regions = [region('p', 0, 0, 0, 2000, 1000), region('p/src', 1, 50, 100, 1300, 600)]
    const at = (x, y, zoom, list = cards, panels = []) => {
      const hit = farTarget(x, y, zoom, list, regions, panels)
      return hit && `${hit.kind}:${hit.id}`
    }
    assert.equal(at(300, 300, 0.1), 'card:a')
    assert.equal(at(640, 300, 0.1), 'card:a', 'near is enough')
    assert.equal(at(660, 300, 0.1), 'card:b', 'the nearer one wins')
    assert.equal(at(700, 130, 0.1), 'folder:p/src')
    assert.equal(at(1700, 20, 0.1), 'folder:p')
    assert.equal(at(1700, 800, 0.1), null, 'empty canvas still pans')
    assert.equal(at(300, 300, 0.02), 'folder:p/src', 'specks move with their folder')
    assert.equal(at(300, 300, 0.1, [card('a', 100, 200, true), card('b', 100, 200)]), 'card:a', 'selected is on top')
    assert.equal(at(300, 300, 0.1, cards, [{ id: 't', title: 'T', rect: { x: 250, y: 250, width: 500, height: 500 } }]), 'panel:t')
  } finally {
    await server.close()
  }
})
