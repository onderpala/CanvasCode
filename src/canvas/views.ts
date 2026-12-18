import { create } from 'zustand'
import { MOST_VIEWS, type SavedView } from './session'

/** The open folder's saved views. */
export const useViews = create<{ views: SavedView[] }>(() => ({ views: [] }))

export const setViews = (views: SavedView[]) => useViews.setState({ views: views.slice(0, MOST_VIEWS) })

export function renameView(index: number, name: string): void {
  const { views } = useViews.getState()
  const clean = name.trim().slice(0, 60)
  if (!clean || !views[index]) return
  setViews(views.map((v, i) => (i === index ? { ...v, name: clean } : v)))
}

export function deleteView(index: number): void {
  setViews(useViews.getState().views.filter((_, i) => i !== index))
}

/** Up or down the list, which changes its Alt+number. */
export function moveView(index: number, by: number): void {
  const views = [...useViews.getState().views]
  const to = index + by
  if (to < 0 || to >= views.length) return
  ;[views[index], views[to]] = [views[to], views[index]]
  setViews(views)
}

/** A name not in use yet: "View 2". */
export function freshName(views: SavedView[]): string {
  for (let n = views.length + 1; ; n++) if (!views.some((v) => v.name === `View ${n}`)) return `View ${n}`
}
