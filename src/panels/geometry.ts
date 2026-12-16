import type { Rect } from '../canvas/folders'

const GAP = 72
export const MIN_PANEL = { width: 320, height: 200 }

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

export function around(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  }
}

/**
 * A place on the canvas outside the files, on the side nearest to `near`: files
 * keep their places, and folder outlines have nothing strange in them.
 */
export function besideBoard(
  board: Rect | null,
  others: Rect[],
  { width, height }: { width: number; height: number },
  near: { x: number; y: number },
): Rect {
  const size = { width, height }
  const centred = { x: near.x - size.width / 2, y: near.y - size.height / 2 }
  if (!board) return clear({ ...centred, ...size }, others, 'x')
  const within = (at: number, length: number, from: number, total: number) =>
    Math.max(from, Math.min(at, Math.max(from, from + total - length)))
  const x = within(centred.x, size.width, board.x, board.width)
  const y = within(centred.y, size.height, board.y, board.height)
  const spots = [
    clear({ x: board.x + board.width + GAP, y, ...size }, others, 'x'),
    clear({ x: board.x - GAP - size.width, y, ...size }, others, '-x'),
    clear({ x, y: board.y + board.height + GAP, ...size }, others, 'y'),
    clear({ x, y: board.y - GAP - size.height, ...size }, others, '-y'),
  ]
  const distance = (r: Rect) => Math.hypot(r.x + r.width / 2 - near.x, r.y + r.height / 2 - near.y)
  return spots.reduce((best, spot) => (distance(spot) < distance(best) ? spot : best))
}

/** Move away from the board until nothing is in the way. */
function clear(rect: Rect, others: Rect[], way: 'x' | '-x' | 'y' | '-y'): Rect {
  const at = { ...rect }
  for (let hit = others.find((o) => overlaps(at, o)); hit; hit = others.find((o) => overlaps(at, o))) {
    if (way === 'x') at.x = hit.x + hit.width + GAP
    else if (way === '-x') at.x = hit.x - at.width - GAP
    else if (way === 'y') at.y = hit.y + hit.height + GAP
    else at.y = hit.y - at.height - GAP
  }
  return at
}

/** Panels that a new layout of the files would put files under, moved out of the way. */
export function settle<T extends { rect: Rect }>(panels: T[], board: Rect | null): T[] {
  const placed = panels.filter((p) => !board || !overlaps(p.rect, board))
  return panels.map((panel) => {
    if (placed.includes(panel)) return panel
    const centre = { x: panel.rect.x + panel.rect.width / 2, y: panel.rect.y + panel.rect.height / 2 }
    const moved = { ...panel, rect: besideBoard(board, placed.map((p) => p.rect), panel.rect, centre) }
    placed.push(moved)
    return moved
  })
}

/** Resize by the edges in `handle`, by a distance on the canvas. */
export function stretch(rect: Rect, handle: string, dx: number, dy: number): Rect {
  const { width: minW, height: minH } = MIN_PANEL
  const width = Math.max(minW, rect.width + (handle.includes('e') ? dx : handle.includes('w') ? -dx : 0))
  const height = Math.max(minH, rect.height + (handle.includes('s') ? dy : handle.includes('n') ? -dy : 0))
  return {
    x: handle.includes('w') ? rect.x + rect.width - width : rect.x,
    y: handle.includes('n') ? rect.y + rect.height - height : rect.y,
    width,
    height,
  }
}
