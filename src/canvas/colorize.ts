import { monaco } from '../monaco/setup'
import { countChangedLines, type Hunk } from '../changes/lineDiff'
import { HEADER_HEIGHT } from './languages'

/**
 * Cached bitmap snapshots for the mid-zoom tier.
 *
 * Previously the preview tier injected `monaco.editor.colorize` HTML into the
 * DOM — ~200 spans per node, ~8k elements across 40 nodes, all rasterised by
 * CSS transforms while zooming. Instead we parse that same colourised HTML
 * once, paint it into a 1× 2D-canvas snapshot (backing store = CSS pixels, no
 * DPR oversampling), and cache it per path@version. Nodes show a single
 * `<canvas>` and blit the snapshot; the twin node shares the same bitmap.
 *
 * Colours come from the active Monaco theme's `.mtkN` classes, resolved once
 * through a hidden probe span — the same tokenizer and theme as the live
 * editor, so preview and live colours still match.
 */

const MAX_SNAPSHOTS = 64

const fontOf = (size: number) => `${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
/** Of the names on the cards, whatever the size of the text below. */
const FONT = fontOf(11)
/** Drawn a little smaller than in the editor, which spaces letters differently. */
const drawnSize = (fontPx: number) => (fontPx * 11) / 12
const lineHeight = (fontPx: number) => drawnSize(fontPx) * 1.45
const PAD_X = 8
const PAD_Y = 6

interface SnapshotEntry {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

interface TokenStyle {
  color: string
  italic: boolean
  bold: boolean
}

interface Run {
  text: string
  style: TokenStyle
}

const DEFAULT_STYLE: TokenStyle = { color: 'rgb(212, 212, 212)', italic: false, bold: false }

const snapshots = new Map<string, SnapshotEntry>()
const inflight = new Map<string, Promise<HTMLCanvasElement>>()
const tokenStyles = new Map<string, TokenStyle>()
let probe: HTMLSpanElement | null = null
/** Bumped on clear so an in-flight render from before a Reset cannot repopulate the cache. */
let epoch = 0

function snapshotKey(path: string, version: number, width: number, height: number, fontPx: number): string {
  return `${path}@${version}@${width}x${height}@${fontPx}`
}

function resolveTokenStyle(className: string): TokenStyle {
  if (!className) return DEFAULT_STYLE
  const cached = tokenStyles.get(className)
  if (cached) return cached

  if (!probe) {
    probe = document.createElement('span')
    probe.style.cssText =
      'position:absolute;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;'
    document.body.appendChild(probe)
  }
  probe.className = className
  const cs = getComputedStyle(probe)
  const style: TokenStyle = {
    color: cs.color || DEFAULT_STYLE.color,
    italic: cs.fontStyle === 'italic' || cs.fontStyle === 'oblique',
    bold: Number(cs.fontWeight) >= 600,
  }
  tokenStyles.set(className, style)
  return style
}

/** Parse colorize's `<span><span class="mtkN">…</span>…</span><br>` HTML into styled runs. */
function htmlToRuns(html: string, maxLines: number): Run[][] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const lines: Run[][] = []

  for (const node of [...doc.body.childNodes]) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const el = node as Element
    if (el.tagName !== 'SPAN') continue // BR separators are skipped

    const line: Run[] = []
    for (const child of [...el.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent ?? ''
        if (text) line.push({ text, style: DEFAULT_STYLE })
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tok = child as Element
        const text = tok.textContent ?? ''
        if (text) line.push({ text, style: resolveTokenStyle(tok.className) })
      }
    }
    lines.push(line)
    if (lines.length >= maxLines) break
  }

  return lines
}

async function buildSnapshot(
  model: monaco.editor.ITextModel,
  width: number,
  height: number,
  fontPx: number,
): Promise<HTMLCanvasElement> {
  const maxLines = Math.ceil(height / lineHeight(fontPx))
  const source = model.getValueInRange({
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: Math.min(maxLines, model.getLineCount()),
    endColumn: Number.MAX_SAFE_INTEGER,
  })
  const html = await monaco.editor.colorize(source, model.getLanguageId(), { tabSize: 2 })
  const lines = htmlToRuns(html, maxLines)

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(width))
  canvas.height = Math.max(1, Math.floor(height))
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  drawRuns(ctx, lines, width, height, fontPx)
  return canvas
}

function drawRuns(ctx: CanvasRenderingContext2D, lines: Run[][], width: number, height: number, fontPx: number) {
  ctx.textBaseline = 'middle'
  const step = lineHeight(fontPx)
  const font = fontOf(drawnSize(fontPx))
  const maxLines = Math.min(lines.length, Math.ceil(height / step))
  for (let i = 0; i < maxLines; i++) {
    let x = PAD_X
    const y = PAD_Y + i * step + step / 2
    for (const run of lines[i]) {
      // Monaco emits &nbsp; for spaces so CSS doesn't collapse them.
      const text = run.text.replace(/ /g, ' ')
      ctx.fillStyle = run.style.color
      ctx.font = `${run.style.italic ? 'italic ' : ''}${run.style.bold ? '600 ' : ''}${font}`
      ctx.fillText(text, x, y)
      x += ctx.measureText(text).width
      if (x > width) break // the rest is clipped by the canvas anyway
    }
  }
}

export interface CardPaint {
  name: string
  source: string
  language: string
  width: number
  height: number
  /** Size of the text in the editor. */
  fontPx: number
  light: boolean
  metrics: boolean
  /** Changed lines to colour, if any. */
  hunks: Hunk[] | null
  texWidth: number
  texHeight: number
}

let cardCanvas: HTMLCanvasElement | null = null

/**
 * Text of a whole file card (name plus the code that fits) on a transparent
 * background, for the WebGL scene. The shader draws everything else.
 *
 * Returns one shared canvas: upload it before painting the next card.
 */
export async function paintCard(card: CardPaint): Promise<HTMLCanvasElement> {
  const maxLines = Math.ceil((card.height - HEADER_HEIGHT) / lineHeight(card.fontPx))
  const source = firstLines(card.source, maxLines)
  const html = await monaco.editor.colorize(source, card.language, { tabSize: 2 })
  const lines = htmlToRuns(html, maxLines)

  cardCanvas ??= document.createElement('canvas')
  cardCanvas.width = card.texWidth
  cardCanvas.height = card.texHeight
  const ctx = cardCanvas.getContext('2d', { willReadFrequently: true })!
  ctx.scale(card.texWidth / card.width, card.texHeight / card.height)

  ctx.textBaseline = 'middle'
  ctx.font = FONT
  let nameWidth = card.width - 30
  const green = card.light ? '#167a43' : '#5ee08b'
  const red = card.light ? '#b3362e' : '#ff8080'
  let right = card.width - 8
  if (card.hunks) {
    const { added, removed } = countChangedLines(card.hunks)
    ctx.textAlign = 'right'
    for (const [label, color] of [[`−${removed}`, red], [`+${added}`, green]]) {
      ctx.fillStyle = color
      ctx.fillText(label, right, HEADER_HEIGHT / 2 + 1)
      right -= ctx.measureText(label).width + 6
    }
    ctx.textAlign = 'left'
    nameWidth = right - 24
  }
  if (card.metrics) {
    const label = `${countLines(card.source)} ln · ${formatCount(card.source.length)} ch`
    ctx.fillStyle = card.light ? '#6d6758' : '#8b9ab4'
    ctx.textAlign = 'right'
    ctx.fillText(label, right, HEADER_HEIGHT / 2 + 1)
    ctx.textAlign = 'left'
    nameWidth -= ctx.measureText(label).width + 8
  }
  ctx.fillStyle = card.light ? '#222838' : '#e9effa'
  ctx.fillText(ellipsize(ctx, card.name, nameWidth), 22, HEADER_HEIGHT / 2 + 1)

  ctx.translate(0, HEADER_HEIGHT)
  if (card.hunks) drawChanges(ctx, card.hunks, card, countLines(card.source), green, red)
  drawRuns(ctx, lines, card.width, card.height - HEADER_HEIGHT, card.fontPx)
  return cardCanvas
}

/** Coloured lines behind the text, and a strip at the right with the whole file's changes. */
function drawChanges(
  ctx: CanvasRenderingContext2D,
  hunks: Hunk[],
  card: CardPaint,
  lineCount: number,
  green: string,
  red: string,
): void {
  const { width } = card
  const height = card.height - HEADER_HEIGHT
  const step = lineHeight(card.fontPx)
  for (const { start, added, removed } of hunks) {
    const y = PAD_Y + (start - 1) * step
    ctx.fillStyle = added > 0 ? green : red
    if (y < height) {
      ctx.globalAlpha = added > 0 ? 0.18 : 0.8
      ctx.fillRect(0, added > 0 ? y : y - 1, width, added > 0 ? Math.min(added * step, height - y) : 2)
      ctx.globalAlpha = 1
      if (added > 0) ctx.fillRect(0, y, 3, Math.min(added * step, height - y))
      if (added > 0 && removed.length > 0) {
        ctx.fillStyle = red
        ctx.fillRect(0, y - 1, 3, 4)
        ctx.fillStyle = green
      }
    }
    const top = Math.min(((start - 1) / lineCount) * height, height - 4)
    ctx.fillRect(width - 5, top, 5, Math.max(4, Math.min((added / lineCount) * height, height - top)))
  }
}

/** Without splitting the whole file, which may be hundreds of kilobytes. */
function firstLines(text: string, count: number): string {
  let end = -1
  for (let i = 0; i < count; i++) {
    end = text.indexOf('\n', end + 1)
    if (end < 0) return text
  }
  return text.slice(0, end)
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text
  let cut = text
  while (cut && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1)
  return `${cut}…`
}

export function countLines(text: string): number {
  let lines = 1
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++
  return lines
}

export function formatCount(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

/** Synchronous cache lookup, so a re-mounted preview can paint on its first render. */
export function peekPreviewSnapshot(
  path: string,
  model: monaco.editor.ITextModel,
  width: number,
  height: number,
  fontPx: number,
): HTMLCanvasElement | null {
  const hit = snapshots.get(snapshotKey(path, model.getVersionId(), width, height, fontPx))
  return hit?.canvas ?? null
}

/**
 * Bitmap snapshot for the lines of `model` that fit, de-duplicated per
 * path@version@size. Concurrent callers (twin node, re-render while in flight)
 * share one render and the same promise.
 */
export function getPreviewSnapshot(
  path: string,
  model: monaco.editor.ITextModel,
  width: number,
  height: number,
  fontPx: number,
): Promise<HTMLCanvasElement> {
  const key = snapshotKey(path, model.getVersionId(), width, height, fontPx)
  const hit = snapshots.get(key)
  if (hit) return Promise.resolve(hit.canvas)

  const running = inflight.get(key)
  if (running) return running

  const requestEpoch = epoch
  let request: Promise<HTMLCanvasElement>
  request = buildSnapshot(model, width, height, fontPx)
    .then((canvas) => {
      if (requestEpoch === epoch) {
        snapshots.set(key, { canvas, width, height })
        if (snapshots.size > MAX_SNAPSHOTS) {
          const oldest = snapshots.keys().next().value
          if (oldest !== undefined) snapshots.delete(oldest)
        }
      }
      return canvas
    })
    .finally(() => {
      if (inflight.get(key) === request) inflight.delete(key)
    })

  inflight.set(key, request)
  return request
}

/** Drop all cached bitmaps — call when models are reset, since version ids restart at 1. */
export function clearPreviewSnapshots(): void {
  epoch++
  snapshots.clear()
  inflight.clear()
  tokenStyles.clear()
}
