import { create } from 'zustand'
import type { FileNodeType } from './FileNode'

/** Boards up to this size hand every node to React Flow. */
export const MOUNT_ALL_LIMIT = 300

interface BoardState {
  /** Every node on the board. React Flow may only know some of them. */
  nodes: FileNodeType[]
  /**
   * Nodes React Flow should mount on a large board, or null for all of them.
   * The GPU canvas draws every card regardless; mounting one only makes it
   * interactive, and thousands of mounted nodes cost time on every frame.
   */
  mounted: ReadonlySet<string> | null
  /** On a large board seen from far away, the card under the pointer. */
  hovered: string | null
}

export const useBoard = create<BoardState>(() => ({ nodes: [], mounted: null, hovered: null }))

export const nodeWidth = (node: FileNodeType) => node.width ?? node.data.width
export const nodeHeight = (node: FileNodeType) => node.height ?? node.data.height

/** Topmost card at a board position. Later nodes, and selected ones, are on top. */
export function nodeAt(nodes: FileNodeType[], x: number, y: number): FileNodeType | null {
  let hit: FileNodeType | null = null
  for (const node of nodes) {
    const { x: left, y: top } = node.position
    if (x < left || y < top || x > left + nodeWidth(node) || y > top + nodeHeight(node)) continue
    if (!hit?.selected || node.selected) hit = node
  }
  return hit
}
