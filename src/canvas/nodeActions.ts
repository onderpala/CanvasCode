import { createContext } from 'react'

export interface NodeActions {
  setNodeSize: (id: string, width: number, height: number) => void
}

export const NodeActionsContext = createContext<NodeActions>({
  setNodeSize: () => {},
})
