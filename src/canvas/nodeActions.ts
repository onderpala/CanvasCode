import { createContext } from 'react'

export interface NodeActions {
  setNodeSize: (id: string, width: number, height: number) => void
  /** Attach a file to the screen. */
  attach: (id: string) => void
}

export const NodeActionsContext = createContext<NodeActions>({
  setNodeSize: () => {},
  attach: () => {},
})
