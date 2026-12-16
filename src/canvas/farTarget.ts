import type { FolderRegion, Rect } from './folders'

/** Below this zoom, things are too small to aim at and get help. */
export const FAR_ZOOM = 0.25
/** How far, in screen px, the pointer may be from a card or a folder name. */
const REACH = 10
/** Cards smaller than this on screen are moved with their folder. */
const TINY = 14
/** Height, in screen px, of the strip at the top of a folder that stands for the folder. */
const STRIP = 14

export interface FarTarget {
  kind: 'card' | 'folder' | 'panel'
  id: string
  label: string
  rect: Rect
  fileIds: string[]
}

export interface FarCard {
  id: string
  name: string
  folder: string
  rect: Rect
  selected: boolean
}

/** What a press at a board position would take hold of, seen from far away. */
export function farTarget(
  x: number,
  y: number,
  zoom: number,
  cards: Iterable<FarCard>,
  regions: FolderRegion[],
  panels: { id: string; title: string; rect: Rect }[],
): FarTarget | null {
  const away = (r: Rect) =>
    Math.hypot(Math.max(r.x - x, 0, x - r.x - r.width), Math.max(r.y - y, 0, y - r.y - r.height)) * zoom

  const panel = panels.findLast((p) => away(p.rect) === 0)
  if (panel) return { kind: 'panel', id: panel.id, label: panel.title, rect: panel.rect, fileIds: [] }

  let near: FarCard | null = null
  let distance = REACH
  for (const card of cards) {
    const d = away(card.rect)
    // The last one is on top, except for selected ones.
    if (d < distance || (d === distance && d < REACH && (card.selected || !near?.selected))) {
      near = card
      distance = d
    }
  }

  const asFolder = (region: FolderRegion): FarTarget => ({
    kind: 'folder', id: region.path, label: region.label, rect: region, fileIds: region.fileIds,
  })
  if (!near || distance > 0) {
    // Inner folders come after the ones around them.
    const strip = regions.findLast((r) =>
      r.width * zoom >= TINY &&
      away({ ...r, height: Math.max(r.header, STRIP / zoom) }) < REACH / 2,
    )
    if (strip) return asFolder(strip)
  }
  if (!near) return null
  if (Math.max(near.rect.width, near.rect.height) * zoom < TINY) {
    const { folder } = near
    const region = regions.find((r) => r.path === folder && r.depth > 0)
    if (region) return asFolder(region)
  }
  return { kind: 'card', id: near.id, label: near.name, rect: near.rect, fileIds: [near.id] }
}
