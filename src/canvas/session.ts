import type { Placement } from '../screen/placement'
import type { Rect } from './folders'
import { validSize } from './fontSize'

/**
 * How a canvas was left, kept in the folder it shows: `.canvascode/canvas.json`.
 * Paths are inside that folder, with '/' between the parts, so it still fits
 * after the folder is moved or renamed.
 *
 * The folder can come from anywhere, so what is read is checked, and nothing in
 * here starts a program or opens an address.
 */
export interface CanvasSession {
  version: 1
  /** The point of the canvas in the middle of the view. */
  view: { x: number; y: number; zoom: number } | null
  /** x, y, width and height; x and y are null for a card that never had a place. */
  cards: Record<string, [number | null, number | null, number, number]>
  /** Hidden or shown, by file or folder; folders end in '/', and '' is the opened one. */
  rules: Record<string, boolean>
  /** Files in a window on the screen, the one at the back first. */
  attached: Array<{ file: string; placement: Placement }>
  /** Files with a text size of their own. */
  fonts: Record<string, number>
  /** Folders without files. */
  folders: string[]
  links: Array<[string, string]>
  panels: Record<string, SavedPanel>
  /** Arranged views to go back to, Alt+1 for the first. */
  views: SavedView[]
}

/** Some cards and windows, arranged, and where the view was on them. */
export interface SavedView {
  name: string
  view: { x: number; y: number; zoom: number }
  /** x, y, width and height, by file. */
  cards: Record<string, [number, number, number, number]>
  panels: Record<string, Rect>
  /** Width over height of the view it was saved in: on another screen it is arranged again. */
  aspect?: number
}

export const MOST_VIEWS = 9

export interface SavedPanel {
  open: boolean
  onCanvas: boolean
  placed: boolean
  rect: Rect
  placement: Placement
}

const FURTHEST = 10_000_000
const LARGEST = 20_000

type Loose = Record<string, unknown>
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value)
const entries = (value: unknown) => (isObject(value) ? Object.entries(value) : [])
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && value >= min && value <= max
const isPlace = (value: unknown) => within(value, -FURTHEST, FURTHEST)
const isLength = (value: unknown) => within(value, 40, LARGEST)

function readPlacement(value: unknown): Placement | null {
  if (!isObject(value)) return null
  const { x, y, width, height, fromRight, fromBottom, dock } = value
  if (!isPlace(x) || !isPlace(y) || !isLength(width) || !isLength(height)) return null
  return {
    x: x as number, y: y as number, width: width as number, height: height as number,
    fromRight: !!fromRight, fromBottom: !!fromBottom, dock: dock === 'left' || dock === 'right' ? dock : null,
  }
}

/** Null when there is nothing usable in it. */
export function readSession(text: string | null): CanvasSession | null {
  let value: unknown
  try {
    value = JSON.parse(text ?? 'null')
  } catch {
    return null
  }
  if (!isObject(value) || value.version !== 1) return null
  const session: CanvasSession = { version: 1, view: null, cards: {}, rules: {}, attached: [], fonts: {}, folders: [], links: [], panels: {}, views: [] }
  // Names come from the file, and one could be '__proto__'.
  for (const key of ['cards', 'rules', 'fonts', 'panels'] as const) Object.setPrototypeOf(session[key], null)

  const { view } = value
  if (isObject(view) && isPlace(view.x) && isPlace(view.y) && within(view.zoom, 0.01, 4)) {
    session.view = { x: view.x as number, y: view.y as number, zoom: view.zoom }
  }
  for (const [path, card] of entries(value.cards)) {
    const [x, y, width, height] = list(card)
    if (!isLength(width) || !isLength(height)) continue
    const placed = isPlace(x) && isPlace(y)
    session.cards[path] = [placed ? (x as number) : null, placed ? (y as number) : null, width as number, height as number]
  }
  for (const [key, hidden] of entries(value.rules)) if (typeof hidden === 'boolean') session.rules[key] = hidden
  for (const item of list(value.attached)) {
    const placement = isObject(item) ? readPlacement(item.placement) : null
    if (placement) session.attached.push({ file: String((item as Loose).file), placement })
  }
  for (const [path, size] of entries(value.fonts)) {
    const valid = validSize(size)
    if (valid !== null) session.fonts[path] = valid
  }
  session.folders = list(value.folders).filter((folder): folder is string => typeof folder === 'string')
  for (const link of list(value.links)) {
    const [from, to] = list(link)
    if (typeof from === 'string' && typeof to === 'string') session.links.push([from, to])
  }
  for (const [id, panel] of entries(value.panels)) {
    if (!isObject(panel) || !isObject(panel.rect)) continue
    const placement = readPlacement(panel.placement)
    const { x, y, width, height } = panel.rect
    if (!placement || !isPlace(x) || !isPlace(y) || !isLength(width) || !isLength(height)) continue
    session.panels[id] = {
      open: panel.open === true, onCanvas: panel.onCanvas === true, placed: panel.placed === true, placement,
      rect: { x: x as number, y: y as number, width: width as number, height: height as number },
    }
  }
  for (const item of list(value.views).slice(0, 100)) {
    const saved = readView(item)
    if (saved && session.views.length < MOST_VIEWS) session.views.push(saved)
  }
  return session
}

function readView(value: unknown): SavedView | null {
  if (!isObject(value) || typeof value.name !== 'string' || !isObject(value.view)) return null
  const { x, y, zoom } = value.view
  if (!isPlace(x) || !isPlace(y) || !within(zoom, 0.01, 4)) return null
  const saved: SavedView = { name: value.name.slice(0, 60), view: { x: x as number, y: y as number, zoom: zoom as number }, cards: {}, panels: {} }
  if (within(value.aspect, 0.1, 10)) saved.aspect = value.aspect as number
  Object.setPrototypeOf(saved.cards, null)
  Object.setPrototypeOf(saved.panels, null)
  for (const [path, card] of entries(value.cards)) {
    const [cx, cy, width, height] = list(card)
    if (isPlace(cx) && isPlace(cy) && isLength(width) && isLength(height)) saved.cards[path] = [cx as number, cy as number, width as number, height as number]
  }
  for (const [id, rect] of entries(value.panels)) {
    if (!isObject(rect)) continue
    const { x: px, y: py, width, height } = rect
    if (isPlace(px) && isPlace(py) && isLength(width) && isLength(height)) saved.panels[id] = { x: px as number, y: py as number, width: width as number, height: height as number }
  }
  return Object.keys(saved.cards).length + Object.keys(saved.panels).length > 0 ? saved : null
}

/** To a hundredth of a pixel: enough to look the same, and shorter. */
export const tidyNumber = (value: number) => Math.round(value * 100) / 100

/** Cards on lines of their own, for whoever looks at it or keeps it in Git. */
export function writeSession({ cards, ...rest }: CanvasSession): string {
  const lines = Object.entries(cards).map(([path, card]) => `    ${JSON.stringify(path)}: ${JSON.stringify(card)}`)
  const others = Object.entries(rest).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
  return `{\n${others.join(',\n')},\n  "cards": {\n${lines.join(',\n')}\n  }\n}\n`
}

/** Everything but where the user was looking, to tell whether anything was changed. */
export const withoutView = (session: CanvasSession): string => JSON.stringify({ ...session, view: null })
