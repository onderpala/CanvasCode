import { create } from 'zustand'
import { emptyMemory, projectOf, readSorted, suggest, visit, type Group, type Memory, type SeenFile } from './learn'

const STORAGE = 'canvascode:ignore'

function stored(): Memory {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Partial<Memory> | null
    return value && typeof value === 'object' ? { ...emptyMemory(), ...value } : emptyMemory()
  } catch {
    return emptyMemory()
  }
}

interface IgnoreState {
  memory: Memory
  /** Full path of the opened folder. */
  root: string | null
  groups: readonly Group[]
  /** From Claude, until they are decided on. */
  asked: readonly Group[]
  /** Not now: gone until the folder is opened again. */
  dismissed: boolean
}

export const useIgnore = create<IgnoreState>(() => ({ memory: stored(), root: null, groups: [], asked: [], dismissed: false }))

/** Change what is remembered about the opened folder. */
export function remember(change: (memory: Memory, root: string) => Memory): void {
  const { memory, root } = useIgnore.getState()
  if (root === null) return
  save(change(memory, root))
}

function save(memory: Memory): void {
  useIgnore.setState({ memory })
  try {
    localStorage.setItem(STORAGE, JSON.stringify(memory))
  } catch {
    // Full: still works until the app closes.
  }
}

export const setAuto = (auto: boolean) => save({ ...useIgnore.getState().memory, auto })
export function forgetAll(): void {
  const { memory } = useIgnore.getState()
  const projects = Object.fromEntries(
    Object.entries(memory.projects).map(([root, p]) => [root, { ...p, kept: [], hid: [], used: [], visits: 0 }]),
  )
  save({ ...memory, votes: {}, projects })
}

export function openProject(root: string | null): void {
  if (root === useIgnore.getState().root && root === null) return
  useIgnore.setState({ root, groups: [], asked: [], dismissed: false })
  if (root !== null) remember((memory) => visit(memory, root, Date.now()))
}

export const ignoredPaths = (): string[] => {
  const { memory, root } = useIgnore.getState()
  return root === null ? [] : projectOf(memory, root).ignored
}

export function findSuggestions(files: SeenFile[], hidden: ReadonlySet<string>): readonly Group[] {
  const { memory, root, asked } = useIgnore.getState()
  if (root === null) return []
  const groups = suggest(memory, root, files, hidden)
  const { kept, ignored } = projectOf(memory, root)
  const taken = new Set([...groups.flatMap((g) => g.paths), ...kept, ...ignored, ...hidden])
  const extra = asked.flatMap((group) => {
    const paths = group.paths.filter((path) => !taken.has(path))
    return paths.length > 0 ? [{ ...group, paths }] : []
  })
  return [...groups, ...extra]
}

/** Have Claude look at the names of the files. Returns how many it picked. */
export async function askClaude(files: string[]): Promise<number> {
  const { root } = useIgnore.getState()
  if (root === null) return 0
  const result = await window.canvas!.askIgnore(files)
  if (!result.ok) throw new Error(result.message)
  if (useIgnore.getState().root !== root) return 0
  const asked = readSorted(result.value, files, useIgnore.getState().memory, root)
  useIgnore.setState({ asked })
  return asked.reduce((sum, group) => sum + group.paths.length, 0)
}
