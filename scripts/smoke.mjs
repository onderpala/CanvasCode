// Start a packaged app, check that the board and a live editor come up, and
// save a screenshot. Usage: node scripts/smoke.mjs <executable> [screenshot.png]
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [executable, screenshot] = process.argv.slice(2)
const PORT = 9377
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'canvascode-smoke-'))
const app = spawn(executable, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], {
  stdio: 'inherit',
})
let exited = false
app.on('exit', () => (exited = true))
let report = async () => {}

async function until(what, check, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(300)) {
    if (exited) throw new Error(`The app exited while waiting for ${what}`)
    const value = await check().catch(() => null)
    if (value) return value
  }
  throw new Error(`Timed out waiting for ${what}`)
}

try {
  // The terminal's native part is easy to lose in packaging, and only loads on use.
  const pty = path.join(path.resolve(path.dirname(executable)), 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty')
  const echoed = execFileSync(
    executable,
    [
      '-e',
      `const shell = process.platform === 'win32' ? ['cmd.exe', ['/c', 'echo terminal works']] : ['/bin/sh', ['-c', 'echo terminal works']]
       const terminal = require(${JSON.stringify(pty)}).spawn(...shell, {})
       terminal.onData((data) => process.stdout.write(data))
       terminal.onExit(() => setTimeout(() => process.exit(), 300))`,
    ],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 30_000 },
  )
  if (!echoed.includes('terminal works')) throw new Error(`The terminal does not work: ${echoed}`)

  const target = await until('the window', async () => {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
    return targets.find((t) => t.url.startsWith('app://'))
  })
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => (socket.onopen = resolve))
  let id = 0
  const pending = new Map()
  const errors = []
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    pending.get(message.id)?.(message.result)
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(message.params.exceptionDetails.exception?.description)
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      pending.set(++id, resolve)
      socket.send(JSON.stringify({ id, method, params }))
    })
  const run = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value

  report = async () => {
    console.log(
      'State:',
      await run(`JSON.stringify({
        platform: window.canvas?.platform,
        window: [innerWidth, innerHeight, document.visibilityState],
        view: document.querySelector('.react-flow__viewport')?.style.transform,
        windowButtons: document.querySelectorAll('.window-controls button').length,
        gpuCanvas: !!document.querySelector('.gpu-canvas'),
        liveEditors: document.querySelectorAll('.tier-live').length,
        editorsWithCode: document.querySelectorAll('.tier-live .view-line').length,
        fps: document.querySelector('.stats__value')?.textContent,
      })`),
    )
    if (errors.length > 0) console.log('Errors on the page:', errors.join('\n'))
    if (!screenshot) return
    const shot = await Promise.race([send('Page.captureScreenshot'), wait(15_000)])
    if (shot) fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64'))
  }

  await send('Runtime.enable')
  await until('the Explorer', () => run(`document.querySelectorAll('.explorer__row').length > 10`))
  // Clicked again until it works: the first click can land before the canvas is ready.
  await until('a live editor with highlighted code', async () => {
    await run(`document.querySelector('.explorer__row.is-file').click()`)
    await wait(3000)
    return run(`document.querySelectorAll('.tier-live .view-line span[class*=mtk]').length > 5`)
  })
  await wait(1500)
  if (errors.length > 0) throw new Error('The page reported errors')
  console.log('Started.')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  if (!exited) await report()
  app.kill()
  await wait(1000)
  process.exit()
}
