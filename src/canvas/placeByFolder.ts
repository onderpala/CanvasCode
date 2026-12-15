import type { FileNodeData, FileNodeType } from './FileNode'
import { nodeHeight, nodeWidth } from './board'
import { findFreeSpot, layoutByFolder, type FolderItem, type Rect } from './folders'

type Positions = Map<string, { x: number; y: number }>

/** More than this many cards without a place: lay the board out again instead. */
const MAX_SINGLE_SPOTS = 50

export const byPath = (a: { path: string }, b: { path: string }) =>
  a.path.localeCompare(b.path, undefined, { numeric: true })

export const toItem = (n: FileNodeType): FolderItem & Rect => ({
  id: n.id,
  folder: n.data.folder,
  x: n.position.x,
  y: n.position.y,
  width: nodeWidth(n),
  height: nodeHeight(n),
})

/** Turn files into canvas nodes, grouped on the board by the folder they live in. */
export function placeByFolder(files: Array<{ id: string; data: FileNodeData }>): FileNodeType[] {
  const positions = layoutByFolder(
    files.map(({ id, data }) => ({
      id,
      folder: data.folder,
      width: data.width,
      height: data.height,
    })),
  )
  return files.map(({ id, data }) => ({
    id,
    type: 'file' as const,
    position: positions.get(id) ?? { x: 0, y: 0 },
    data,
    // Known up front, so a card mounted later is usable before it is measured.
    initialWidth: data.width,
    initialHeight: data.height,
  }))
}

/** Fresh positions for nodes already on the board, keeping their sizes. */
export const layoutNodes = (nodes: FileNodeType[]): Positions =>
  layoutByFolder([...nodes].sort((a, b) => byPath(a.data, b.data)).map(toItem))

/**
 * New positions for cards that come back after being hidden, where their old
 * place is gone: the board was tidied without them, or something is there now.
 *
 * `laidOut` is the last automatic layout. While nothing has been moved by hand
 * since, the whole board is laid out again; otherwise only the returning cards
 * get a free spot.
 */
export function placeReturning(
  visible: FileNodeType[],
  returning: ReadonlySet<string>,
  unplaced: ReadonlySet<string>,
  laidOut: ReadonlyMap<string, { x: number; y: number }>,
): { positions: Positions; relaid: boolean } {
  const items = visible.map(toItem)
  const staying = items.filter((i) => !returning.has(i.id))
  const homeless = items.filter(
    (a) =>
      returning.has(a.id) &&
      (unplaced.has(a.id) ||
        staying.some(
          (b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height,
        )),
  )
  const positions: Positions = new Map()
  if (homeless.length === 0) return { positions, relaid: false }
  const untouched = staying.every((i) => {
    const at = laidOut.get(i.id)
    return at?.x === i.x && at.y === i.y
  })
  if (untouched || homeless.length > MAX_SINGLE_SPOTS) return { positions: layoutNodes(visible), relaid: true }

  const without = new Set(homeless.map((i) => i.id))
  const settled = items.filter((i) => !without.has(i.id))
  for (const item of homeless) {
    const spot = findFreeSpot(item.folder, item, settled)
    positions.set(item.id, spot)
    settled.push({ ...item, ...spot })
  }
  return { positions, relaid: false }
}
