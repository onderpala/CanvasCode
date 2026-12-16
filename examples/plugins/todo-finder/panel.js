import { canvas } from '/canvascode.js'
import { findIn } from './find.js'

const list = document.getElementById('list')
const element = (name, text) => Object.assign(document.createElement(name), { textContent: text })

async function show() {
  const parts = []
  for (const { path } of await canvas.files.list()) {
    const found = await findIn(path).catch(() => [])
    if (found.length === 0) continue
    parts.push(element('h2', path))
    for (const { line, kind, text } of found) {
      const button = element('button', '')
      button.append(element('b', kind), ` ${text} `, element('span', `line ${line}`))
      button.onclick = () => canvas.board.focus(path)
      parts.push(button)
    }
  }
  list.replaceChildren(...(parts.length > 0 ? parts : ['No TODO or FIXME comments in this folder.']))
}

let timer
function later() {
  clearTimeout(timer)
  timer = setTimeout(show, 400)
}
canvas.on('edit', later)
canvas.on('files', later)
show()
