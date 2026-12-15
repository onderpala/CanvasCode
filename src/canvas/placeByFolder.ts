import type { FileNodeData, FileNodeType } from './FileNode'
import { layoutByFolder } from './folders'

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
