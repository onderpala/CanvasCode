import { canvas } from '/canvascode.js'
import { findIn } from './find.js'

async function mark(path) {
  const { length } = await findIn(path)
  await canvas.board.badge(path, length > 0 ? { text: `${length} to do`, title: 'TODO and FIXME comments', color: 'var(--warn)' } : null)
}

async function markAll() {
  for (const { path } of await canvas.files.list()) await mark(path).catch(() => {}) // Gone in the meantime.
}

canvas.on('edit', (path) => mark(path))
canvas.on('files', markAll)
markAll()
