/**
 * Which files are hidden from the board.
 *
 * Hiding is kept as rules on folders and files, and the rule closest to a file
 * decides. So a file that appears later in a hidden folder is hidden too, and a
 * single file can still be shown inside one. Rules use names, not node ids:
 * a file that is deleted and written again stays hidden.
 */

export interface FileRef {
  id: string
  name: string
  /** '/'-separated, starting with the opened folder's name. */
  folder: string
}

export type Target = { kind: 'file'; file: FileRef } | { kind: 'folder'; path: string }

/** Key of a folder ('a/b/') or file ('a/b/c.ts') -> hidden. Every key starts with its parent's. */
export type HideRules = ReadonlyMap<string, boolean>

export const NO_RULES: HideRules = new Map()

const keyOf = (target: Target) =>
  target.kind === 'file' ? `${target.file.folder}/${target.file.name}` : `${target.path}/`

/** What applies to `key` through the folders above it. */
function inherited(rules: HideRules, key: string): boolean {
  for (let end = key.lastIndexOf('/', key.length - 2); end > 0; end = key.lastIndexOf('/', end - 1)) {
    const rule = rules.get(key.slice(0, end + 1))
    if (rule !== undefined) return rule
  }
  return false
}

/** Hide or show files and folders. A folder takes everything inside along. */
export function withHidden(rules: HideRules, targets: Target[], hidden: boolean): HideRules {
  const next = new Map(rules)
  for (const target of targets) {
    const key = keyOf(target)
    for (const other of [...next.keys()]) {
      if (other === key || (target.kind === 'folder' && other.startsWith(key))) next.delete(other)
    }
    if (inherited(next, key) !== hidden) next.set(key, hidden)
  }
  return next
}

/** The same rules after a folder ('a/b/') or file ('a/b/c.ts') got another name. */
export function movedRules(rules: HideRules, from: string, to: string): HideRules {
  return new Map([...rules].map(([key, hidden]) => [key === from || (from.endsWith('/') && key.startsWith(from)) ? to + key.slice(from.length) : key, hidden]))
}

/** Hide everything except `targets`. */
export function onlyShowing(targets: Target[]): HideRules {
  const roots = targets.map((t): Target => {
    const folder = t.kind === 'file' ? t.file.folder : t.path
    return { kind: 'folder', path: folder.split('/')[0] }
  })
  return withHidden(withHidden(NO_RULES, roots, true), targets, false)
}

export function hiddenIds(rules: HideRules, files: FileRef[]): ReadonlySet<string> {
  const ids = new Set<string>()
  if (rules.size === 0) return ids
  for (const file of files) {
    const key = keyOf({ kind: 'file', file })
    if (rules.get(key) ?? inherited(rules, key)) ids.add(file.id)
  }
  return ids
}
