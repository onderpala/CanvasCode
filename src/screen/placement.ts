/**
 * Where a window attached to the screen sits.
 *
 * A floating window remembers its distance from the nearest corner, so it stays
 * put there when the app window or a side panel changes size. A docked one
 * fills its side, shared with the other windows docked there.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export type Side = 'left' | 'right'

export interface Placement {
  /** Distance from the corner named by `fromRight` and `fromBottom`. */
  x: number
  y: number
  fromRight: boolean
  fromBottom: boolean
  width: number
  height: number
  /** Set while docked; the fields above are then where it floats next. */
  dock: Side | null
}

export const MIN_WIDTH = 240
export const MIN_HEIGHT = 140
const SNAP = 12
const GAP = 12

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

export function floatAt(rect: Rect, area: Size): Placement {
  const fromRight = rect.x + rect.width / 2 > area.width / 2
  const fromBottom = rect.y + rect.height / 2 > area.height / 2
  return {
    x: Math.round(fromRight ? area.width - rect.x - rect.width : rect.x),
    y: Math.round(fromBottom ? area.height - rect.y - rect.height : rect.y),
    fromRight,
    fromBottom,
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    dock: null,
  }
}

/** Keep a moved window inside the area, and pull it onto a nearby edge. */
export function settle(rect: Rect, area: Size): Rect {
  const pull = (at: number, length: number, total: number) => {
    if (Math.abs(at) < SNAP) return 0
    if (Math.abs(total - at - length) < SNAP) return total - length
    return at
  }
  return {
    ...rect,
    x: clamp(pull(rect.x, rect.width, area.width), 0, Math.max(0, area.width - rect.width)),
    y: clamp(pull(rect.y, rect.height, area.height), 0, Math.max(0, area.height - rect.height)),
  }
}

/** Resize from the edges in `handle` ('n', 'se', …) by a pointer movement. */
export function resize(rect: Rect, handle: string, dx: number, dy: number, area: Size): Rect {
  let left = rect.x
  let top = rect.y
  let right = rect.x + rect.width
  let bottom = rect.y + rect.height
  if (handle.includes('w')) left = clamp(left + dx, 0, right - MIN_WIDTH)
  if (handle.includes('e')) right = clamp(right + dx, left + MIN_WIDTH, Math.max(area.width, left + MIN_WIDTH))
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - MIN_HEIGHT)
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + MIN_HEIGHT, Math.max(area.height, top + MIN_HEIGHT))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * First place for a window: over the card it comes from when that is in view,
 * otherwise in the top right corner, below the ones already there.
 */
export function firstPlacement(card: Rect | null, area: Size, count: number): Placement {
  const size = {
    width: clamp(card?.width ?? 440, Math.min(360, area.width), Math.max(MIN_WIDTH, area.width * 0.6)),
    height: clamp(card?.height ?? 320, Math.min(240, area.height), Math.max(MIN_HEIGHT, area.height * 0.7)),
  }
  const inView =
    card &&
    card.x + card.width > 0 &&
    card.y + card.height > 0 &&
    card.x < area.width &&
    card.y < area.height
  const offset = GAP + (count % 8) * 28
  const at = inView ? card : { x: area.width - size.width - offset, y: offset }
  return floatAt(settle({ x: at.x, y: at.y, ...size }, area), area)
}
