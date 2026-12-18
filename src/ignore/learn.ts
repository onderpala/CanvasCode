import { maybeNoise, noiseInName, noiseInText } from './noise'

/**
 * What is learned about which files someone does not need to see. Kept on this
 * computer only. Paths are inside the project, with '/' between the parts.
 */
export interface Memory {
  /** Ignore without asking. */
  auto: boolean
  /** Kinds of files, with how often they were hidden and used: 'dir:fixtures' -> [3, 0]. */
  votes: Record<string, [number, number]>
  projects: Record<string, Project>
}

export interface Project {
  ignored: string[]
  /** Not to be suggested (again). */
  kept: string[]
  /** Hidden by hand, and not shown again since. Folders end in '/'. */
  hid: string[]
  used: string[]
  /** Folders ('a/b/') whose files were on screen, near enough to read. */
  seen?: string[]
  visits: number
  lastVisit: number
}

export interface Group {
  reason: string
  paths: string[]
  /** Certain enough to be ignored without asking, where the user allows that. */
  sure: boolean
}

export interface SeenFile {
  path: string
  text: string
}

export const emptyMemory = (): Memory => ({ auto: false, votes: {}, projects: {} })
const emptyProject = (): Project => ({ ignored: [], kept: [], hid: [], used: [], visits: 0, lastVisit: 0 })

const MOST_PROJECTS = 60
const MOST_USED = 2000
const VISIT_GAP_MS = 60 * 60 * 1000

const NEVER_OPENED_VISITS = 6
const NEVER_OPENED_USED = 10
const NEVER_OPENED_FILES = 5
const NEVER_OPENED_SHARE = 0.35
const MOST_SEEN = 2000

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const isInside = (path: string, folder: string) => path.startsWith(folder)

export const projectOf = (memory: Memory, root: string): Project => memory.projects[root] ?? emptyProject()

function withProject(memory: Memory, root: string, patch: Partial<Project>): Memory {
  const projects = { ...memory.projects, [root]: { ...projectOf(memory, root), ...patch } }
  const extra = Object.entries(projects).sort(([, a], [, b]) => b.lastVisit - a.lastVisit).slice(MOST_PROJECTS)
  for (const [key] of extra) if (key !== root) delete projects[key]
  return { ...memory, projects }
}

export function visit(memory: Memory, root: string, now: number): Memory {
  const { visits, lastVisit } = projectOf(memory, root)
  // Opening it again right away is the same visit.
  return withProject(memory, root, { visits: visits + (now - lastVisit > VISIT_GAP_MS ? 1 : 0), lastVisit: now })
}

/** Kinds a file belongs to, from narrow to wide. */
function kindsOf(path: string): string[] {
  const parts = path.split('/')
  const name = parts.pop()!
  const dots = name.split('.')
  return [
    `name:${name}`,
    ...(dots.length > 2 ? [`end:.${dots.slice(-2).join('.')}`] : []),
    ...parts.map((part) => `dir:${part}`),
    ...(dots.length > 1 ? [`end:.${dots.at(-1)}`] : []),
  ]
}

function vote(memory: Memory, kinds: Iterable<string>, hidden: boolean): Memory {
  const votes = { ...memory.votes }
  for (const kind of new Set(kinds)) {
    const [hides, uses] = votes[kind] ?? [0, 0]
    votes[kind] = hidden ? [hides + 1, uses] : [hides, uses + 1]
  }
  return { ...memory, votes }
}

/** Files ('a/b.ts') and folders ('a/') were hidden by hand. One click is one vote, however many files it hid. */
export function learnHidden(memory: Memory, root: string, targets: string[]): Memory {
  const { hid, kept } = projectOf(memory, root)
  const kinds = targets.flatMap((target) =>
    target.endsWith('/') ? (target.length > 1 ? [`dir:${baseName(target.slice(0, -1))}`] : []) : kindsOf(target).filter((k) => !k.startsWith('dir:')),
  )
  const next = withProject(memory, root, {
    hid: [...new Set([...hid, ...targets])],
    kept: kept.filter((path) => !targets.some((target) => target === path || (target.endsWith('/') && isInside(path, target)))),
  })
  return vote(next, kinds, true)
}

/** Shown again by hand: not noise after all. */
export function learnShown(memory: Memory, root: string, targets: string[], files: string[]): Memory {
  const covers = (path: string) => targets.some((target) => target === path || target === '/' || (target.endsWith('/') && isInside(path, target)))
  const { ignored, kept, hid } = projectOf(memory, root)
  const back = [...new Set([...ignored, ...files.filter((f) => hid.some((h) => h === f || (h.endsWith('/') && isInside(f, h))))])].filter(covers)
  return withProject(memory, root, {
    ignored: ignored.filter((path) => !covers(path)),
    kept: [...new Set([...kept, ...back])],
    hid: hid.filter((path) => !covers(path)),
  })
}

/** Opened, edited or changed by the agent. */
export function learnUsed(memory: Memory, root: string, path: string): Memory {
  const { used } = projectOf(memory, root)
  if (used.includes(path)) return memory
  return vote(withProject(memory, root, { used: [...used, path].slice(-MOST_USED) }), kindsOf(path), false)
}

/** Files were on screen, near enough to read: their folders are not unused. */
export function learnSeen(memory: Memory, root: string, paths: string[]): Memory {
  const { seen = [] } = projectOf(memory, root)
  const folders = new Set(seen)
  const before = folders.size
  for (const path of paths) folders.add(path.slice(0, path.lastIndexOf('/') + 1))
  if (folders.size === before) return memory
  return withProject(memory, root, { seen: [...folders].slice(-MOST_SEEN) })
}

/** A file or folder ('a/b/') got another name. */
export function moved(memory: Memory, root: string, from: string, to: string): Memory {
  const place = (path: string) => (path === from || (from.endsWith('/') && path.startsWith(from)) ? to + path.slice(from.length) : path)
  const { ignored, kept, hid, used } = projectOf(memory, root)
  return withProject(memory, root, { ignored: ignored.map(place), kept: kept.map(place), hid: hid.map(place), used: used.map(place) })
}

export function ignore(memory: Memory, root: string, paths: string[]): Memory {
  const { ignored } = projectOf(memory, root)
  return withProject(memory, root, { ignored: [...new Set([...ignored, ...paths])] })
}

export function keep(memory: Memory, root: string, paths: string[]): Memory {
  const { kept, ignored } = projectOf(memory, root)
  const keeping = new Set(paths)
  return withProject(memory, root, { kept: [...new Set([...kept, ...paths])], ignored: ignored.filter((p) => !keeping.has(p)) })
}

const describeKind = (kind: string) => {
  const [type, name] = [kind.slice(0, kind.indexOf(':')), kind.slice(kind.indexOf(':') + 1)]
  if (type === 'dir') return `You often hide folders named ${name}`
  if (type === 'end') return `You often hide ${name} files`
  return `You often hide ${name}`
}

/** What could be ignored, with the reason. Files already decided on are left out. */
export function suggest(memory: Memory, root: string, files: SeenFile[], alreadyHidden: ReadonlySet<string>): Group[] {
  const project = projectOf(memory, root)
  const decided = new Set([...project.ignored, ...project.kept, ...project.used, ...alreadyHidden])
  const hidFolders = project.hid.filter((h) => h.endsWith('/'))
  const hidFiles = new Set(project.hid)
  const groups = new Map<string, Group>()
  const add = (reason: string, sure: boolean, path: string) => {
    const group = groups.get(reason)
    if (group) group.paths.push(path)
    else groups.set(reason, { reason, sure, paths: [path] })
  }

  const open = files.filter(({ path }) => !decided.has(path))
  const left: string[] = []
  for (const { path, text } of open) {
    if (hidFiles.has(path) || hidFolders.some((folder) => isInside(path, folder))) {
      add('You hid these before', true, path)
      continue
    }
    const noise = noiseInName(path) ?? noiseInText(baseName(path), text)
    if (noise) {
      add(noise, true, path)
      continue
    }
    const maybe = maybeNoise(path, text)
    if (maybe) {
      add(maybe, false, path)
      continue
    }
    const kind = kindsOf(path).find((k) => {
      const [hides, uses] = memory.votes[k] ?? [0, 0]
      return hides - 3 * uses >= 3
    })
    if (kind) add(describeKind(kind), memory.votes[kind][0] >= 5 && memory.votes[kind][1] === 0, path)
    else left.push(path)
  }

  // Whole folders no one looks at, once there is enough to go by.
  if (project.visits >= NEVER_OPENED_VISITS && project.used.length >= NEVER_OPENED_USED) {
    const inFolder = new Map<string, string[]>()
    for (const path of left) {
      for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) {
        const folder = path.slice(0, at + 1)
        if (project.used.some((used) => isInside(used, folder))) continue
        // Read on the canvas without being opened counts too.
        if (project.seen?.some((seen) => seen.startsWith(folder))) continue
        // The widest one that holds nothing that was used.
        inFolder.set(folder, [...(inFolder.get(folder) ?? []), path])
        break
      }
    }
    const quiet = [...inFolder.values()].filter((paths) => paths.length >= NEVER_OPENED_FILES).flat()
    // Never a large part of the board at once: that is more likely a gap in what was noticed.
    if (quiet.length <= files.length * NEVER_OPENED_SHARE) {
      for (const path of quiet) add(`In folders you have not opened or looked at in ${project.visits} visits`, false, path)
    }
  }
  return [...groups.values()]
}

/** Read Claude's answer. It may name anything, so only files that exist count. */
export function readSorted(answer: string, files: string[], memory: Memory, root: string): Group[] {
  const { kept, ignored } = projectOf(memory, root)
  const decided = new Set([...kept, ...ignored])
  let json: unknown
  try {
    json = JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1))
  } catch {
    throw new Error('Claude’s answer could not be read. Try again.')
  }
  if (!Array.isArray(json)) return []
  const taken = new Set<string>()
  return json.slice(0, 20).flatMap((value: unknown): Group[] => {
    const { reason, paths } = (value ?? {}) as { reason?: unknown; paths?: unknown }
    if (!Array.isArray(paths)) return []
    const named = paths.filter((p): p is string => typeof p === 'string' && p !== '' && p !== '/')
    const found = files.filter(
      (file) => !taken.has(file) && !decided.has(file) && named.some((p) => p === file || (p.endsWith('/') && isInside(file, p))),
    )
    found.forEach((file) => taken.add(file))
    return found.length > 0 ? [{ reason: `Claude: ${String(reason ?? 'rarely opened').slice(0, 60)}`, paths: found, sure: false }] : []
  })
}
