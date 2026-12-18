import type { Rect } from './folders'

export interface ArrangeItem extends Rect {
  id: string
}

/** Room between things, in canvas units. */
export const ARRANGE_GAP = 20

/**
 * Lay out what is in view so it fills a frame of the view's shape: rows as the
 * user had them, top to bottom and left to right, every row as wide as the
 * widest, and the rows sharing the height. Things only grow, so text stays as
 * readable as it was. Returns the new rects, and the frame they fill.
 */
export function arrange(items: ArrangeItem[], aspect: number, gap = ARRANGE_GAP): { rects: Map<string, Rect>; frame: Rect } | null {
  if (items.length === 0 || !(aspect > 0)) return null
  const rows = intoRows(items)

  const rowWidth = (row: ArrangeItem[]) => row.reduce((sum, item) => sum + item.width, 0) + gap * (row.length - 1)
  const rowHeight = (row: ArrangeItem[]) => Math.max(...row.map((item) => item.height))
  const heights = rows.map(rowHeight)
  const naturalWidth = Math.max(...rows.map(rowWidth))
  const naturalHeight = heights.reduce((a, b) => a + b, 0) + gap * (rows.length - 1)

  // The smallest frame of the view's shape that holds everything at its size.
  const width = Math.max(naturalWidth, naturalHeight * aspect)
  const height = width / aspect
  const spareHeight = height - gap * (rows.length - 1)
  const rowScale = spareHeight / (naturalHeight - gap * (rows.length - 1))

  const left = Math.min(...items.map((i) => i.x))
  const top = Math.min(...items.map((i) => i.y))
  const rects = new Map<string, Rect>()
  let y = top
  rows.forEach((row, index) => {
    const h = heights[index] * rowScale
    const spareWidth = width - gap * (row.length - 1)
    const widthScale = spareWidth / row.reduce((sum, item) => sum + item.width, 0)
    let x = left
    for (const item of row) {
      const w = item.width * widthScale
      rects.set(item.id, { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) })
      x += w + gap
    }
    y += h + gap
  })
  return { rects, frame: { x: left, y: top, width, height } }
}

/** Things side by side: a row goes on while the next one starts above the middle of the row so far. */
export function intoRows(items: ArrangeItem[]): ArrangeItem[][] {
  const byTop = [...items].sort((a, b) => a.y - b.y || a.x - b.x)
  const rows: ArrangeItem[][] = []
  let bottom = -Infinity
  let middle = -Infinity
  for (const item of byTop) {
    if (rows.length > 0 && item.y < middle) {
      rows[rows.length - 1].push(item)
      bottom = Math.max(bottom, item.y + item.height)
    } else {
      rows.push([item])
      bottom = item.y + item.height
    }
    const row = rows[rows.length - 1]
    const rowTop = Math.min(...row.map((i) => i.y))
    middle = rowTop + (bottom - rowTop) / 2
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x))
}

/** The part of `rect` inside `view`, as a share of `rect`. */
export function shareInside(rect: Rect, view: Rect): number {
  const w = Math.min(rect.x + rect.width, view.x + view.width) - Math.max(rect.x, view.x)
  const h = Math.min(rect.y + rect.height, view.y + view.height) - Math.max(rect.y, view.y)
  return w > 0 && h > 0 ? (w * h) / (rect.width * rect.height) : 0
}
