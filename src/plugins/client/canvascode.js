// What plugins import from '/canvascode.js'. Served by the app into each plugin's frame.

let port
let calls = 0
const waiting = new Map()
const commands = new Map()
const listeners = new Map()

const connected = new Promise((resolve) => {
  addEventListener('message', function onMessage(event) {
    if (event.source !== parent || event.data !== 'canvascode:port') return
    removeEventListener('message', onMessage)
    port = event.ports[0]
    port.onmessage = ({ data }) => receive(data)
    resolve()
  })
})
parent.postMessage('canvascode:hello', '*')

function receive(message) {
  if ('answer' in message) {
    const { resolve, reject } = waiting.get(message.answer) ?? {}
    waiting.delete(message.answer)
    if (message.error !== undefined) reject?.(new Error(message.error))
    else resolve?.(message.value)
  } else if (message.command) {
    void Promise.resolve(commands.get(message.command)?.(message.paths)).catch(report)
  } else if (message.event) {
    if (message.event === 'theme') applyTheme(message.value)
    for (const listener of listeners.get(message.event) ?? []) {
      try {
        void Promise.resolve(listener(message.event === 'theme' ? message.value.name : message.value)).catch(report)
      } catch (error) {
        report(error)
      }
    }
  }
}

async function call(method, ...args) {
  await connected
  const id = ++calls
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    port.postMessage({ id, method, args })
  })
}

const theme = { name: 'dark' }
function applyTheme({ name, colours }) {
  theme.name = name
  const { style, dataset } = document.documentElement
  dataset.theme = name
  style.colorScheme = name
  for (const [key, value] of Object.entries(colours)) style.setProperty(key, value)
}

const describe = (error) => (error instanceof Error ? `${error.message}${error.stack ? `\n${error.stack}` : ''}` : String(error))
function report(error) {
  void connected.then(() => port.postMessage({ log: describe(error) }))
}
addEventListener('error', (event) => {
  const target = event.target
  if (target instanceof HTMLElement) report(`Could not load ${target.src || target.href || target.localName}`)
  else report(event.error ?? `${event.message} (${event.filename}:${event.lineno})`)
}, true)
addEventListener('unhandledrejection', (event) => report(event.reason))
const consoleError = console.error
console.error = (...args) => {
  consoleError(...args)
  report(args.map(describe).join(' '))
}

export const canvas = {
  files: {
    list: () => call('files.list'),
    read: (path) => call('files.read', path),
    edit: (path, text) => call('files.edit', path, text),
  },
  board: {
    selection: () => call('board.selection'),
    select: (paths) => call('board.select', paths),
    focus: (path) => call('board.focus', path),
    hide: (paths) => call('board.hide', paths),
    show: (paths) => call('board.show', paths),
    badge: (path, badge) => call('board.badge', path, badge),
  },
  commands: {
    add({ id, title, files, run }) {
      commands.set(id, run)
      return call('commands.add', { id, title, files })
    },
  },
  panel: {
    open: () => call('panel.open'),
    close: () => call('panel.close'),
  },
  theme: {
    get name() {
      return theme.name
    },
    set: (colours) => call('theme.set', colours),
  },
  notify: (text) => call('notify', text),
  openLink: (url) => call('openLink', url),
  on(event, listener) {
    if (!listeners.has(event)) listeners.set(event, new Set())
    listeners.get(event).add(listener)
    return () => listeners.get(event).delete(listener)
  },
}
