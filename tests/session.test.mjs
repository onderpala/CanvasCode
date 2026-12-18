import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' })
test.after(() => server.close())
const { readSession, writeSession } = await server.ssrLoadModule('/src/canvas/session.ts')
const { placeAsLeft } = await server.ssrLoadModule('/src/canvas/placeByFolder.ts')
const { movedRules } = await server.ssrLoadModule('/src/canvas/visibility.ts')
const { toPx, validSize } = await server.ssrLoadModule('/src/canvas/fontSize.ts')

const placement = { x: 10, y: 20, fromRight: true, fromBottom: false, width: 400, height: 300, dock: 'left' }

test('a canvas comes back as it was written', () => {
  const session = {
    version: 1, view: { x: 1, y: 2, zoom: 0.5 }, cards: { 'a.ts': [1.5, -2, 440, 320], 'b/c.ts': [null, null, 440, 320] },
    rules: { 'b/': true, '': false }, attached: [{ file: 'a.ts', placement }], fonts: { 'a.ts': 70 }, folders: ['new'], links: [['a.ts', 'b/c.ts']],
    panels: { claude: { open: false, onCanvas: true, placed: true, rect: { x: 0, y: 0, width: 700, height: 500 }, placement } },
    views: [{ name: 'Server', view: { x: 5, y: 6, zoom: 1.2 }, cards: { 'a.ts': [0, 0, 600, 400] }, panels: { preview: { x: 620, y: 0, width: 800, height: 400 } } }],
  }
  assert.deepEqual(JSON.parse(JSON.stringify(readSession(writeSession(session)))), session)
  assert.deepEqual(JSON.parse(JSON.stringify(readSession(writeSession({ ...session, cards: {} })).cards)), {})
})

test('a canvas from elsewhere cannot do harm', () => {
  for (const text of [null, '', '{', '[]', '5', 'null', '{"version":2}']) assert.equal(readSession(text), null)
  const odd = readSession(`{"version":1,"view":{"x":0,"y":0,"zoom":0},"cards":{"__proto__":[1,2,300,300],"a":[1e99,0,300,300],"b":[0,0,-5,1],"c":"x"},
    "rules":{"x":1},"attached":[null,{"file":"a","placement":{"x":"1"}}],"fonts":{"a":1000,"b":"x"},"folders":[1],"links":[[1,2],"ab"],"panels":{"claude":{"rect":5}}}`)
  assert.equal(odd.view, null)
  assert.deepEqual(Object.keys(odd.cards), ['__proto__', 'a'])
  assert.deepEqual(odd.cards.a, [null, null, 300, 300])
  assert.deepEqual([odd.attached, odd.folders, odd.links, { ...odd.fonts }, { ...odd.panels }, { ...odd.rules }], [[], [], [], { a: 100 }, {}, {}])
  assert.equal({}.width, undefined)
})

test('cards go back to their places, and new files find one', () => {
  const card = (id) => ({ id, position: { x: 0, y: 0 }, data: { path: `/r/${id}`, folder: 'r', name: id, width: 440, height: 320 } })
  const nodes = [card('a'), card('b'), card('new'), card('hidden')]
  const unplaced = placeAsLeft(nodes, { a: [100, 50, 600, 400], b: [2000, 50, 440, 320] }, (n) => n.id, (n) => n.id === 'hidden')
  assert.deepEqual(nodes[0].position, { x: 100, y: 50 })
  assert.deepEqual([nodes[0].data.width, nodes[0].data.height], [600, 400])
  assert.deepEqual([...unplaced], ['hidden'])
  const [a, b, fresh] = nodes
  for (const other of [a, b]) {
    const apart = fresh.position.x >= other.position.x + other.data.width || other.position.x >= fresh.position.x + 440 ||
      fresh.position.y >= other.position.y + other.data.height || other.position.y >= fresh.position.y + 320
    assert.ok(apart, JSON.stringify(fresh.position))
  }
})

test('hidden files stay hidden under a new name', () => {
  const rules = new Map([['r/src/', true], ['r/src/a.ts', false], ['r/srcs/', true]])
  assert.deepEqual([...movedRules(rules, 'r/src/', 'r/lib/')], [['r/lib/', true], ['r/lib/a.ts', false], ['r/srcs/', true]])
  assert.deepEqual([...movedRules(rules, 'r/src/a.ts', 'r/src/b.ts').keys()], ['r/src/', 'r/src/b.ts', 'r/srcs/'])
})

test('text size goes from half to four times the ordinary one', () => {
  assert.deepEqual([0, 50, 75, 100].map(toPx), [6, 12, 24, 48])
  for (let size = 1; size <= 100; size++) assert.ok(toPx(size) > toPx(size - 1))
  assert.deepEqual([-5, 3.6, 500, NaN, '5'].map(validSize), [0, 4, 100, null, null])
})

test('saved views keep only what makes sense, nine at most', () => {
  const good = { name: 'x'.repeat(80), aspect: 1.6, view: { x: 0, y: 0, zoom: 1 }, cards: { 'a.ts': [0, 0, 400, 300], 'b.ts': [0, 0, 5, 5] }, panels: { p: { x: 0, y: 0 } } }
  const read = readSession(JSON.stringify({ version: 1, views: [good, { name: 'empty', view: good.view, cards: {} }, { name: 'no view', cards: good.cards }, ...Array(12).fill(good)] }))
  assert.equal(read.views.length, 9)
  assert.equal(read.views[0].name.length, 60)
  assert.equal(read.views[0].aspect, 1.6)
  assert.deepEqual(JSON.parse(JSON.stringify(read.views[0].cards)), { 'a.ts': [0, 0, 400, 300] })
  assert.deepEqual(JSON.parse(JSON.stringify(readSession('{"version":1}').views)), [])
})
