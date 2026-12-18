import crypto from 'node:crypto'
import http from 'node:http'
import type { Duplex } from 'node:stream'
import type { WebContents } from 'electron'

/**
 * DevTools of a page in the web window, drawn inside the window: the DevTools
 * page connects over a WebSocket on this computer, which is passed on to the
 * page's debugger. Only to 127.0.0.1, and each address holds a secret made for
 * one page and used once.
 */
let server: http.Server | null = null
let port = 0
const waiting = new Map<string, WebContents>()
/** Pages with DevTools open in a window of theirs, and how to tell those DevTools something. */
const open = new Map<WebContents, (text: string) => void>()
/** When their DevTools showed the first element by themselves: what they are told before is overruled by it. */
const readyAt = new Map<WebContents, number>()

async function listen(): Promise<number> {
  if (server) return port
  const created = http.createServer((_request, response) => {
    response.writeHead(404).end()
  })
  created.on('upgrade', (request, socket) => {
    const token = /^\/devtools\/([a-f0-9]{64})$/.exec(request.url ?? '')?.[1]
    const page = token ? waiting.get(token) : undefined
    const key = request.headers['sec-websocket-key']
    if (!token || !page || page.isDestroyed() || typeof key !== 'string') return socket.destroy()
    waiting.delete(token)
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    bridge(socket, page)
  })
  await new Promise<void>((resolve, reject) => {
    created.once('error', reject)
    created.listen(0, '127.0.0.1', () => resolve())
  })
  server = created
  port = (created.address() as { port: number }).port
  return port
}

/** The address for the DevTools page of `page`. */
export async function devtoolsAddress(page: WebContents): Promise<string> {
  const at = await listen()
  const token = crypto.randomBytes(32).toString('hex')
  waiting.set(token, page)
  // Unused for long: forgotten.
  setTimeout(() => waiting.delete(token), 30_000)
  return `devtools://devtools/bundled/devtools_app.html?ws=127.0.0.1:${at}/devtools/${token}`
}

/** Show the element at x, y of the page in its DevTools, once they are there. */
export async function inspectAt(page: WebContents, x: number, y: number): Promise<void> {
  for (let i = 0; i < 50 && !open.has(page); i++) await new Promise((r) => setTimeout(r, 100))
  const send = open.get(page)
  if (!send) return
  // DevTools ask for the document first, then show what they are told to. The
  // debugger is theirs too: asking for the document here would lose their nodes.
  for (let i = 0; i < 50 && !readyAt.has(page); i++) await new Promise((r) => setTimeout(r, 100))
  const wait = (readyAt.get(page) ?? 0) + 200 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  for (let i = 0; i < 20; i++) {
    try {
      const { backendNodeId } = await page.debugger.sendCommand('DOM.getNodeForLocation', { x: Math.round(x), y: Math.round(y), ignorePointerEventsNone: true })
      send(JSON.stringify({ method: 'Overlay.inspectNodeRequested', params: { backendNodeId } }))
      return
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
}

function bridge(socket: Duplex, page: WebContents): void {
  const { debugger: debug } = page
  let ours = false
  try {
    debug.attach('1.3')
    ours = true
  } catch {
    // Attached already, by DevTools of another kind: use it as it is.
  }
  const send = (text: string) => {
    if (socket.destroyed) return
    const data = Buffer.from(text)
    const head = data.length < 126 ? Buffer.from([0x81, data.length])
      : data.length < 65536 ? Buffer.from([0x81, 126, data.length >> 8, data.length & 255])
      : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(data.length)); return b })()])
    socket.write(Buffer.concat([head, data]))
  }
  const onMessage = (_event: unknown, method: string, params: unknown, sessionId?: string) =>
    send(JSON.stringify(sessionId ? { method, params, sessionId } : { method, params }))
  const onDetach = () => socket.destroy()
  debug.on('message', onMessage)
  debug.on('detach', onDetach)
  open.set(page, send)

  const finish = () => {
    if (open.get(page) === send) {
      open.delete(page)
      readyAt.delete(page)
    }
    debug.off('message', onMessage)
    debug.off('detach', onDetach)
    if (ours && !page.isDestroyed()) {
      try {
        debug.detach()
      } catch {}
    }
  }
  socket.on('close', finish)
  socket.on('error', () => socket.destroy())

  let buffer = Buffer.alloc(0)
  let pieces: Buffer[] = []
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      if (buffer.length < 2) return
      const fin = (buffer[0] & 0x80) !== 0
      const opcode = buffer[0] & 0x0f
      const masked = (buffer[1] & 0x80) !== 0
      let length = buffer[1] & 0x7f
      let at = 2
      if (length === 126) {
        if (buffer.length < 4) return
        length = buffer.readUInt16BE(2)
        at = 4
      } else if (length === 127) {
        if (buffer.length < 10) return
        length = Number(buffer.readBigUInt64BE(2))
        at = 10
      }
      const mask = masked ? buffer.subarray(at, at + 4) : null
      if (masked) at += 4
      if (buffer.length < at + length) return
      const payload = Buffer.from(buffer.subarray(at, at + length))
      buffer = buffer.subarray(at + length)
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      if (opcode === 0x8) return socket.end(Buffer.from([0x88, 0]))
      if (opcode === 0x9) {
        socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload]))
        continue
      }
      if (opcode === 0x1 || opcode === 0x0) {
        pieces.push(payload)
        if (!fin) continue
        const text = Buffer.concat(pieces).toString()
        pieces = []
        void pass(text)
      }
    }
  })

  const pass = async (text: string) => {
    let message: { id?: number; method?: string; params?: object; sessionId?: string }
    try {
      message = JSON.parse(text)
    } catch {
      return
    }
    const { id, method, params, sessionId } = message
    if (typeof id !== 'number' || typeof method !== 'string') return
    if (method === 'CSS.getMatchedStylesForNode' && !sessionId && !readyAt.has(page)) readyAt.set(page, Date.now())
    try {
      const result = await debug.sendCommand(method, params ?? {}, sessionId)
      send(JSON.stringify(sessionId ? { id, result, sessionId } : { id, result }))
    } catch (error) {
      send(JSON.stringify({ id, error: { code: -32000, message: error instanceof Error ? error.message : String(error) }, ...(sessionId ? { sessionId } : {}) }))
    }
  }
}
