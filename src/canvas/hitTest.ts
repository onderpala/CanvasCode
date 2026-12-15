import type { editor as MonacoEditor } from 'monaco-editor'
import { editorPool } from './editorPool'
import type { ZoomMode } from '../store'

/**
 * Automated click-to-caret check.
 *
 * The whole spike hinges on one claim: after a zoom settles, clicking a glyph
 * puts the caret where you clicked. This measures it instead of asking you to
 * eyeball it. For every live editor we pick a known visible character, compute
 * where it is on screen (Monaco's layout coords × the DOM's actual scale),
 * ask Monaco what position a click there resolves to, and report how far the
 * resulting caret lands from the clicked glyph — in columns and in screen px.
 */

export interface HitTestSample {
  id: string
  ok: boolean
  /** True when the editor has no text visible on screen to click (counted separately). */
  skipped?: boolean
  reason?: string
  line: number
  expectedColumn: number
  gotLine?: number
  gotColumn?: number
  errorPx: number
}

export interface HitTestReport {
  mode: ZoomMode
  zoom: number
  settled: boolean
  /** Live editors seen in the pool. */
  editors: number
  /** Editors that actually had a clickable on-screen line. */
  tested: number
  passed: number
  failed: number
  skipped: number
  maxErrorPx: number
  samples: HitTestSample[]
}

const TARGET_COLUMN = 10
/** A click 25% into a monospace glyph may resolve to either neighbouring boundary. */
const COLUMN_TOLERANCE = 1

export function runHitTest(mode: ZoomMode, zoom: number, settledZoom: number): HitTestReport {
  const settled = Math.abs(zoom - settledZoom) <= 0.001
  const samples = editorPool.owned().map(({ owner, editor }) => testEditor(owner, editor))
  const tested = samples.filter((s) => !s.skipped)
  const passed = tested.filter((s) => s.ok).length
  const maxErrorPx = tested.reduce((max, s) => Math.max(max, s.errorPx), 0)
  return {
    mode,
    zoom,
    settled,
    editors: samples.length,
    tested: tested.length,
    passed,
    failed: tested.length - passed,
    skipped: samples.length - tested.length,
    maxErrorPx,
    samples,
  }
}

function testEditor(owner: string, editor: MonacoEditor.IStandaloneCodeEditor): HitTestSample {
  const id = owner.replace(/^[^:]+:/, '').replace(/#\d+$/, '')
  const fail = (reason: string, extra: Partial<HitTestSample> = {}): HitTestSample => ({
    id,
    ok: false,
    reason,
    line: 0,
    expectedColumn: TARGET_COLUMN,
    errorPx: 0,
    ...extra,
  })

  const model = editor.getModel()
  const dom = editor.getDomNode()
  if (!model || !dom) return fail('no model/dom')

  const rect = dom.getBoundingClientRect()
  const layout = editor.getLayoutInfo()
  if (layout.width <= 0 || layout.height <= 0 || rect.width <= 0 || rect.height <= 0) {
    return fail('not laid out')
  }

  // Monaco lays out in unscaled CSS px; the DOM rect includes every ancestor
  // transform (React Flow zoom × counter-scale wrapper, or overlay scale).
  // Their ratio is exactly the mismatch hit-testing has to survive.
  const scaleX = rect.width / layout.width
  const scaleY = rect.height / layout.height

  // Find a line whose text is visible both inside Monaco's scroll viewport
  // and on screen: at high zoom a node is taller than the window, and
  // getTargetAtClientPoint returns null for points outside the editor's
  // visible viewport (or clipped by the canvas / covered by the toolbar).
  let target: {
    line: number
    column: number
    pA: { top: number; left: number; height: number }
    pB: { top: number; left: number; height: number }
    clientX: number
    clientY: number
  } | null = null

  const lastLine = Math.min(model.getLineCount(), 400)
  for (let line = 1; line <= lastLine; line++) {
    if (model.getLineContent(line).trimEnd().length < TARGET_COLUMN + 2) continue
    const pA = editor.getScrolledVisiblePosition({ lineNumber: line, column: TARGET_COLUMN })
    const pB = editor.getScrolledVisiblePosition({ lineNumber: line, column: TARGET_COLUMN + 1 })
    if (!pA || !pB) continue
    if (pA.top < 0 || pA.top + pA.height > layout.height) continue
    if (pA.left < layout.contentLeft || pB.left <= pA.left) continue
    if (pB.left > layout.contentLeft + layout.contentWidth) continue

    const charWidth = pB.left - pA.left
    const clickLayoutX = pA.left + charWidth * 0.25
    const clickLayoutY = pA.top + pA.height / 2
    const clientX = rect.left + clickLayoutX * scaleX
    const clientY = rect.top + clickLayoutY * scaleY
    if (clientX < 8 || clientY < 8 || clientX > window.innerWidth - 8 || clientY > window.innerHeight - 8) {
      continue
    }
    const under = document.elementFromPoint(clientX, clientY)
    if (!under || !dom.contains(under)) continue

    target = { line, column: TARGET_COLUMN, pA, pB, clientX, clientY }
    break
  }
  if (!target) {
    // Partially off-screen node, or its only visible sliver sits under the
    // toolbar / stats panel — not a hit-test failure, just not clickable.
    return {
      id,
      ok: true,
      skipped: true,
      reason: 'no line visible on screen',
      line: 0,
      expectedColumn: TARGET_COLUMN,
      errorPx: 0,
    }
  }

  const hit = editor.getTargetAtClientPoint(target.clientX, target.clientY)
  const pos = hit?.position ?? null
  if (!pos) {
    return fail('no target at click point', { line: target.line, expectedColumn: target.column })
  }

  const pR = editor.getScrolledVisiblePosition(pos)
  if (!pR) {
    return fail('target outside visible area', {
      line: target.line,
      expectedColumn: target.column,
      gotLine: pos.lineNumber,
      gotColumn: pos.column,
    })
  }

  const expectedX = rect.left + target.pA.left * scaleX
  const expectedY = rect.top + target.pA.top * scaleY
  const caretX = rect.left + pR.left * scaleX
  const caretY = rect.top + pR.top * scaleY
  const errorPx = Math.hypot(caretX - expectedX, caretY - expectedY)

  const lineOk = pos.lineNumber === target.line
  const columnOk = Math.abs(pos.column - target.column) <= COLUMN_TOLERANCE
  const ok = lineOk && columnOk

  return {
    id,
    ok,
    reason: ok
      ? undefined
      : lineOk
        ? 'caret shifted horizontally'
        : 'caret landed on another line',
    line: target.line,
    expectedColumn: target.column,
    gotLine: pos.lineNumber,
    gotColumn: pos.column,
    errorPx,
  }
}
