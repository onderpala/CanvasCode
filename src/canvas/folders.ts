/**
 * Folder hierarchy geometry: where files go when a board is laid out, and the
 * rectangle each folder occupies.
 *
 * Layout and regions are separate passes on purpose. `layoutByFolder` runs once
 * when a folder is opened; `computeFolderRegions` derives rectangles from
 * wherever the files are *now*, so a region keeps wrapping its files after they
 * are moved or resized. Both use the same padding rules, so a fresh layout has
 * no overlapping regions.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface FolderItem {
  id: string
  /** Folder the file lives in, '/'-separated, starting with the opened folder's name. */
  folder: string
  width: number
  height: number
}

export interface FolderRegion extends Rect {
  path: string
  label: string
  depth: number
  header: number
  /** Which branch this belongs to, shared with its subfolders; null above the first branching. */
  hue: number | null
  /** Every file inside, including those in subfolders. */
  fileIds: string[]
}

export interface FolderTree<T> {
  path: string
  label: string
  files: T[]
  children: FolderTree<T>[]
}

/** One per top-level branch, cycled. Shared by the board and the Explorer. */
export const FOLDER_HUES = ['#4c82f0', '#d98a1f', '#1fa37c', '#c2569b', '#8a6fe0', '#7d9a2c']

export const FILE_GAP = 48
const FOLDER_GAP = 72
const PAD = 40
/** Preferred width : height of a packed folder, roughly the canvas viewport. */
const ASPECT = 1.25
const PACK_STEPS = 24

/** Bigger folders get a taller header so their name stays readable from further out. */
function headerHeight(contentHeight: number): number {
  return Math.round(Math.min(220, Math.max(96, contentHeight * 0.07)))
}

export function buildTree<T extends { folder: string }>(items: T[], emptyFolders: readonly string[] = []): FolderTree<T> {
  const root: FolderTree<T> = { path: '', label: '', files: [], children: [] }
  const folderAt = (folder: string) => {
    let at = root
    for (const name of folder.split('/').filter(Boolean)) {
      const path = at.path ? `${at.path}/${name}` : name
      let next = at.children.find((c) => c.path === path)
      if (!next) {
        next = { path, label: name, files: [], children: [] }
        at.children.push(next)
      }
      at = next
    }
    return at
  }
  for (const item of items) folderAt(item.folder).files.push(item)
  for (const folder of emptyFolders) folderAt(folder)
  return collapse(root)
}

/** Fold `src > main > java` into one `src/main/java` when the steps hold nothing else. */
function collapse<T>(tree: FolderTree<T>): FolderTree<T> {
  const children = tree.children
    .map(collapse)
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
  if (tree.files.length === 0 && children.length === 1) {
    const [only] = children
    return { ...only, label: tree.label ? `${tree.label}/${only.label}` : only.label }
  }
  return { ...tree, children }
}

interface Block {
  width: number
  height: number
  place: (x: number, y: number) => void
}

/** Files keep the order they are given in within their folder. */
export function layoutByFolder(items: FolderItem[]): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>()

  const files = (files: FolderItem[]): Block => {
    const [first] = files
    const alike = files.every((f) => Math.abs(f.width - first.width) < 2 && Math.abs(f.height - first.height) < 2)
    // A grid of mixed sizes would leave every card the room of the largest one.
    return alike ? fileGrid(files) : pack(files.map(fileBlock), FILE_GAP)
  }

  const fileBlock = ({ id, width, height }: FolderItem): Block => ({
    width,
    height,
    place: (x, y) => positions.set(id, { x, y }),
  })

  const fileGrid = (files: FolderItem[]): Block => {
    const cellW = Math.max(...files.map((f) => f.width))
    const cellH = Math.max(...files.map((f) => f.height))
    const columns = Math.min(
      files.length,
      Math.ceil(Math.sqrt((files.length * ASPECT * cellH) / cellW)),
    )
    const rows = Math.ceil(files.length / columns)
    return {
      width: columns * (cellW + FILE_GAP) - FILE_GAP,
      height: rows * (cellH + FILE_GAP) - FILE_GAP,
      place: (x, y) =>
        files.forEach((file, i) =>
          positions.set(file.id, {
            x: x + (i % columns) * (cellW + FILE_GAP),
            y: y + Math.floor(i / columns) * (cellH + FILE_GAP),
          }),
        ),
    }
  }

  const folderBlock = (tree: FolderTree<FolderItem>): Block => {
    const blocks = tree.children.map(folderBlock)
    if (tree.files.length > 0) blocks.unshift(files(tree.files))
    const content = pack(blocks)
    const header = headerHeight(content.height)
    return {
      width: content.width + PAD * 2,
      height: header + content.height + PAD,
      place: (x, y) => content.place(x + PAD, y + header),
    }
  }

  if (items.length > 0) folderBlock(buildTree(items)).place(0, 0)
  return positions
}

/** Try a range of row widths and keep the one that fits the viewport shape best. */
function pack(blocks: Block[], gap = FOLDER_GAP): Block {
  // Tallest first: each row's height is set by its first block, and shorter
  // ones stack in columns beside it.
  const sorted = [...blocks].sort((a, b) => b.height - a.height)
  const widest = Math.max(...sorted.map((b) => b.width))
  const total = sorted.reduce((sum, b) => sum + b.width + gap, 0)
  const size = (b: Block) => Math.max(b.width / ASPECT, b.height)

  let best = packRows(sorted, widest, gap)
  for (let step = 1; step <= PACK_STEPS; step++) {
    const candidate = packRows(sorted, widest + ((total - widest) * step) / PACK_STEPS, gap)
    if (size(candidate) < size(best)) best = candidate
  }
  return best
}

function packRows(blocks: Block[], maxWidth: number, gap: number): Block {
  const offsets: Array<{ x: number; y: number }> = []
  const row = { y: 0, height: 0 }
  const column = { x: 0, width: 0, height: 0 }
  let width = 0
  for (const block of blocks) {
    const stacks =
      column.height > 0 &&
      column.height + gap + block.height <= row.height &&
      column.x + block.width <= maxWidth
    if (stacks) {
      column.height += gap
    } else {
      if (column.height > 0) column.x += column.width + gap
      if (column.x > 0 && column.x + block.width > maxWidth) {
        row.y += row.height + gap
        row.height = 0
        column.x = 0
      }
      column.width = 0
      column.height = 0
    }
    offsets.push({ x: column.x, y: row.y + column.height })
    column.height += block.height
    column.width = Math.max(column.width, block.width)
    row.height = Math.max(row.height, column.height)
    width = Math.max(width, column.x + column.width)
  }
  return {
    width,
    height: row.y + row.height,
    place: (px, py) => blocks.forEach((b, i) => b.place(px + offsets[i].x, py + offsets[i].y)),
  }
}

/**
 * Colour of every folder. Worked out from all files, hidden ones too, so hiding
 * one folder does not recolour the others.
 */
export function folderHues(items: Array<{ folder: string }>, emptyFolders: readonly string[] = []): ReadonlyMap<string, number | null> {
  const hues = new Map<string, number | null>()
  const visit = (tree: FolderTree<unknown>, hue: number | null) => {
    hues.set(tree.path, hue)
    // Colours start at the first level that actually branches; otherwise a
    // repo whose code all sits under `src` would be one single colour.
    tree.children.forEach((child, i) => visit(child, hue ?? (tree.children.length > 1 ? i : null)))
  }
  visit(buildTree(items, emptyFolders), null)
  return hues
}

/** Parents come before their children, so painting in order nests correctly. */
export function computeFolderRegions(
  items: Array<FolderItem & Rect>,
  hues: ReadonlyMap<string, number | null>,
): FolderRegion[] {
  const regions: FolderRegion[] = []

  const visit = (
    tree: FolderTree<FolderItem & Rect>,
    depth: number,
  ): FolderRegion => {
    const region: FolderRegion = {
      path: tree.path,
      label: tree.label,
      depth,
      hue: hues.get(tree.path) ?? null,
      header: 0,
      fileIds: tree.files.map((f) => f.id),
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    }
    regions.push(region)
    const inner: Rect[] = [...tree.files]
    tree.children.forEach((child) => {
      const r = visit(child, depth + 1)
      inner.push(r)
      region.fileIds.push(...r.fileIds)
    })

    const left = Math.min(...inner.map((r) => r.x))
    const top = Math.min(...inner.map((r) => r.y))
    const right = Math.max(...inner.map((r) => r.x + r.width))
    const bottom = Math.max(...inner.map((r) => r.y + r.height))
    region.header = headerHeight(bottom - top)
    region.x = left - PAD
    region.y = top - region.header
    region.width = right - left + PAD * 2
    region.height = bottom - top + region.header + PAD
    return region
  }

  if (items.length > 0) visit(buildTree(items), 0)
  return regions
}

/**
 * A free spot for a file that appears while the board is in use: the first gap
 * in its folder's grid, or beside or below it, wherever the folder's outline
 * would cover the fewest files of others. Nothing else moves.
 */
export function findFreeSpot(
  folder: string,
  size: { width: number; height: number },
  items: Array<FolderItem & Rect>,
): { x: number; y: number } {
  if (items.length === 0) return { x: 0, y: 0 }
  const inside = (parent: string) => (item: FolderItem) =>
    item.folder === parent || item.folder.startsWith(`${parent}/`)

  // Next to files of the same folder, or of the nearest parent that has any.
  let near = items.filter((item) => item.folder === folder)
  for (let parent = folder; near.length === 0 && parent; ) {
    near = items.filter(inside(parent))
    parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/')))
  }
  if (near.length === 0) near = items
  const left = Math.min(...near.map((r) => r.x))
  const top = Math.min(...near.map((r) => r.y))
  const right = Math.max(...near.map((r) => r.x + r.width), left + size.width)
  const stepX = size.width + FILE_GAP
  const stepY = size.height + FILE_GAP
  const taken = (x: number, y: number) =>
    items.some(
      (r) =>
        x < r.x + r.width + FILE_GAP / 2 &&
        r.x < x + size.width + FILE_GAP / 2 &&
        y < r.y + r.height + FILE_GAP / 2 &&
        r.y < y + size.height + FILE_GAP / 2,
    )
  const bottom = Math.max(...near.map((r) => r.y + r.height))
  const others = items.filter((item) => !near.includes(item) && !inside(folder)(item))
  /** Files of others under the outline once it reaches to this spot. */
  const covered = (x: number, y: number) => {
    const toRight = Math.max(right, x + size.width) + PAD
    const toBottom = Math.max(bottom, y + size.height) + PAD
    return others.filter(
      (r) => r.x < toRight && r.x + r.width > left - PAD && r.y < toBottom && r.y + r.height > top - PAD,
    ).length
  }
  let best: { x: number; y: number; cost: number; growth: number } | null = null
  // One column and one row more than the folder has now.
  for (let y = top; y < bottom + stepY; y += stepY) {
    for (let x = left; x < right + stepX; x += stepX) {
      if (taken(x, y)) continue
      const growX = Math.max(0, x + size.width - right)
      const growY = Math.max(0, y + size.height - bottom)
      if (growX <= 1 && growY <= 1) return { x, y }
      const cost = covered(x, y)
      // Growing one way is better than both.
      const growth = growX + growY
      if (!best || cost < best.cost || (cost === best.cost && growth < best.growth)) best = { x, y, cost, growth }
    }
  }
  if (best) return { x: best.x, y: best.y }
  for (let y = bottom + FILE_GAP; ; y += stepY) {
    for (let x = left; x + size.width <= right + 1; x += stepX) {
      if (!taken(x, y)) return { x, y }
    }
  }
}
