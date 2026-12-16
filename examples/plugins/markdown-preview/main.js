import { canvas } from '/canvascode.js'

canvas.commands.add({
  id: 'preview',
  title: 'Preview Markdown',
  files: ['.md'],
  run([path]) {
    // The window reads this when it opens, and hears about it when it is open.
    localStorage.setItem('file', path)
    new BroadcastChannel('file').postMessage(path)
    canvas.panel.open()
  },
})
