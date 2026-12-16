import { canvas } from '/canvascode.js'
import { toHtml } from './markdown.js'

const page = document.getElementById('page')
let shown = localStorage.getItem('file')

const isMarkdown = (path) => path.toLowerCase().endsWith('.md')

async function show() {
  const files = await canvas.files.list()
  if (!files.some((file) => file.path === shown)) {
    page.textContent = 'Select a Markdown file on the canvas.'
    return
  }
  const { scrollTop } = document.documentElement
  page.innerHTML = toHtml(await canvas.files.read(shown))
  document.documentElement.scrollTop = scrollTop
}

function choose(path) {
  if (!path || !isMarkdown(path) || path === shown) return
  shown = path
  localStorage.setItem('file', path)
  document.documentElement.scrollTop = 0
  show()
}

page.addEventListener('click', (event) => {
  const link = event.target.closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href')
  if (/^https?:/i.test(href)) canvas.openLink(href)
  else if (!href.startsWith('#')) {
    // Another file of the project, next to this one.
    const path = decodeURI(new URL(href, `http://x/${shown}`).pathname.slice(1))
    canvas.board.focus(path).catch(() => canvas.notify(`There is no file ${path}.`))
  }
})

canvas.on('selection', (paths) => choose(paths.find(isMarkdown)))
canvas.on('edit', (path) => path === shown && show())
canvas.on('files', show)
new BroadcastChannel('file').onmessage = ({ data }) => choose(data)

const selected = await canvas.board.selection()
choose(selected.find(isMarkdown))
show()
