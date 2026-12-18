import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { buildTree, type FolderTree } from '../canvas/folders'
import { hueColor } from '../canvas/folderColors'
import { changeKind, useChanges } from '../changes/changes'
import { ChangesPanel, KIND_LETTER } from '../changes/ChangesPanel'
import { languageBadge, languageColor } from '../canvas/languages'
import type { Target } from '../canvas/visibility'
import { IgnoreBar } from '../ignore/IgnoreDialog'
import { PluginBadges } from '../plugins/PluginBadges'
import { PinIcon } from '../screen/ScreenLayer'
import { selectTier, useApp } from '../store'
import type { Entry } from '../workspace'

export interface ExplorerFile {
  id: string
  name: string
  path: string
  folder: string
  language: string
}

/** A name being typed: for something new in `parent`, or for something that exists. */
export type NameEdit = { kind: 'file' | 'folder'; parent: string } | { kind: 'rename'; entry: Entry }

interface ExplorerProps {
  files: ExplorerFile[]
  emptyFolders: readonly string[]
  edit: NameEdit | null
  /** Null on the sample board, which is nowhere on disk. */
  onEdit: ((edit: NameEdit | null) => void) | null
  /** Returns what is wrong with the name, or null when it is done. */
  onName: (edit: NameEdit, name: string) => Promise<string | null>
  onDelete: (entries: Entry[]) => void
  selectedId: string | null
  /** Files found in the opened folder, when that is more than the board holds. */
  totalFiles: number
  /** Files not shown on the canvas; they stay listed here. */
  hidden: ReadonlySet<string>
  onSetHidden: (targets: Target[], hidden: boolean) => void
  /** Files in a window attached to the screen instead of on the canvas. */
  attached: ReadonlySet<string>
  onAttach: (id: string) => void
  onDetach: (id: string) => void
  onFocusFile: (id: string) => void
  onFocusFolder: (path: string) => void
  /** Compare a changed file with how it was. */
  onReview: (path: string) => void
  /** Decide on files that look like noise. */
  onIgnored: () => void
  /** Size of a file in bytes, when sizes are shown. */
  sizeOf?: (path: string) => number | null
}

type Row =
  | { kind: 'folder'; key: string; depth: number; tree: FolderTree<ExplorerFile>; count: number; hue: number | null; open: boolean }
  | { kind: 'file'; key: string; depth: number; file: ExplorerFile }
  | { kind: 'new'; key: string; depth: number }

const byName = (a: ExplorerFile, b: ExplorerFile) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

const countFiles = (tree: FolderTree<ExplorerFile>): number =>
  tree.files.length + tree.children.reduce((sum, child) => sum + countFiles(child), 0)

const folderPaths = (tree: FolderTree<ExplorerFile>): string[] => [
  tree.path,
  ...tree.children.flatMap(folderPaths),
]

/** The visible rows, top to bottom: subfolders first, then files, like VS Code. */
function flatten(tree: FolderTree<ExplorerFile>, collapsed: ReadonlySet<string>, newIn: string | null): Row[] {
  const rows: Row[] = []
  let placed = false
  const visit = (node: FolderTree<ExplorerFile>, depth: number, hue: number | null) => {
    const open = !collapsed.has(node.path)
    rows.push({ kind: 'folder', key: `d:${node.path}`, depth, tree: node, count: countFiles(node), hue, open })
    if (!open) return
    // A folder folded into the one inside it has no row of its own.
    if (newIn !== null && `${node.path}/`.startsWith(`${newIn}/`) && !placed) {
      placed = true
      rows.push({ kind: 'new', key: 'new', depth: depth + 1 })
    }
    // Same colour rule as the folder areas on the board.
    node.children.forEach((child, i) =>
      visit(child, depth + 1, hue ?? (node.children.length > 1 ? i : null)),
    )
    for (const file of [...node.files].sort(byName)) {
      rows.push({ kind: 'file', key: `f:${file.id}`, depth: depth + 1, file })
    }
  }
  visit(tree, 0, null)
  return rows
}

/** Matches .explorer__row in styles.css. */
const ROW_HEIGHT = 24
const OVERSCAN = 12
const NOTHING: ReadonlySet<string> = new Set()

export const Explorer = memo(function Explorer({
  files,
  emptyFolders,
  edit,
  onEdit,
  onName,
  onDelete,
  selectedId,
  totalFiles,
  hidden,
  onSetHidden,
  attached,
  onAttach,
  onDetach,
  onFocusFile,
  onFocusFolder,
  sizeOf,
  onReview,
  onIgnored,
}: ExplorerProps) {
  const look = useApp((s) => s.preferences)
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(NOTHING)
  const [cursor, setCursor] = useState<string | null>(null)
  const accents = useApp((s) => !!s.plugins['language-accents'])
  const ignoreOn = useApp((s) => !!s.plugins['auto-ignore'])
  const listRef = useRef<HTMLDivElement | null>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 800 })

  const q = query.trim().toLowerCase()
  const tree = useMemo(() => {
    const matches = q
      ? files.filter((f) => `${f.folder}/${f.name}`.toLowerCase().includes(q))
      : files
    const folders = q ? emptyFolders.filter((folder) => folder.toLowerCase().includes(q)) : emptyFolders
    return matches.length + folders.length > 0 ? buildTree(matches, folders) : null
  }, [files, emptyFolders, q])
  const newIn = edit && edit.kind !== 'rename' ? edit.parent : null
  // While filtering, every match is shown whatever was collapsed before.
  const rows = useMemo(() => (tree ? flatten(tree, q ? NOTHING : collapsed, newIn) : []), [tree, collapsed, q, newIn])

  /** Folders with at least one file on the canvas; null when nothing is hidden. */
  const shownFolders = useMemo(() => {
    if (hidden.size === 0) return null
    const paths = new Set<string>()
    for (const { id, folder } of files) {
      if (hidden.has(id)) continue
      for (let end = folder.length; end > 0; end = folder.lastIndexOf('/', end - 1)) paths.add(folder.slice(0, end))
    }
    return paths
  }, [files, hidden])
  const isHidden = (row: Row) =>
    row.kind === 'file' ? hidden.has(row.file.id) : row.kind === 'folder' && row.count > 0 && !!shownFolders && !shownFolders.has(row.tree.path)
  const isAttached = (row: Row) => row.kind === 'file' && attached.has(row.file.id)
  const toggleHidden = (row: Row) =>
    row.kind !== 'new' && onSetHidden(
      [row.kind === 'file' ? { kind: 'file', file: row.file } : { kind: 'folder', path: row.tree.path }],
      !isHidden(row),
    )

  // Selecting a file on the board opens its folders here and scrolls to it.
  useEffect(() => {
    const file = files.find((f) => f.id === selectedId)
    if (!file) return
    setCursor(`f:${file.id}`)
    setCollapsed((prev) => {
      const next = [...prev].filter((p) => p !== file.folder && !file.folder.startsWith(`${p}/`))
      return next.length === prev.size ? prev : new Set(next)
    })
  }, [selectedId, files])

  // Only the rows in view are in the DOM: a large folder has thousands.
  const first = Math.max(0, Math.floor(scroll.top / ROW_HEIGHT) - OVERSCAN)
  const shown = rows.slice(first, Math.ceil((scroll.top + scroll.height) / ROW_HEIGHT) + OVERSCAN)

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => setScroll({ top: list.scrollTop, height: list.clientHeight })
    const resize = new ResizeObserver(measure)
    resize.observe(list)
    list.addEventListener('scroll', measure, { passive: true })
    return () => {
      resize.disconnect()
      list.removeEventListener('scroll', measure)
    }
  }, [])

  const reveal = (index: number) => {
    const list = listRef.current
    if (!list) return
    const top = index * ROW_HEIGHT
    if (top < list.scrollTop) list.scrollTop = top
    else if (top + ROW_HEIGHT > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + ROW_HEIGHT - list.clientHeight
    }
    // Render the rows there now, so one of them can take focus.
    flushSync(() => setScroll({ top: list.scrollTop, height: list.clientHeight }))
  }

  // Once per selection: collapsing something else later must not scroll back.
  const revealed = useRef<string | null>(null)
  useEffect(() => {
    if (revealed.current === selectedId) return
    const index = rows.findIndex((r) => r.key === `f:${selectedId}`)
    if (index >= 0) queueMicrotask(() => reveal(index))
    if (index >= 0 || !selectedId) revealed.current = selectedId
  }, [selectedId, rows])

  // A name being typed must be in view, in a folder that is open.
  useEffect(() => {
    if (!edit) return
    if (edit.kind !== 'rename') {
      const inside = edit.parent
      setQuery('')
      setCollapsed((prev) => {
        const next = [...prev].filter((p) => p !== inside && !inside.startsWith(`${p}/`))
        return next.length === prev.size ? prev : new Set(next)
      })
    } else {
      const path = entryFolder(edit, files)
      setCollapsed((prev) => {
        const next = [...prev].filter((p) => !path.startsWith(`${p}/`))
        return next.length === prev.size ? prev : new Set(next)
      })
    }
  }, [edit, files])
  const editKey = edit && (edit.kind !== 'rename' ? 'new' : 'folder' in edit.entry ? `d:${edit.entry.folder}` : `f:${files.find((f) => 'path' in edit.entry && f.path === edit.entry.path)?.id}`)
  const editAt = editKey ? rows.findIndex((r) => r.key === editKey) : -1
  useEffect(() => {
    if (editAt >= 0) queueMicrotask(() => reveal(editAt))
  }, [editAt])

  const entryOf = (row: Row): Entry | null =>
    row.kind === 'file' ? { path: row.file.path } : row.kind === 'folder' && row.tree.path.includes('/') ? { folder: row.tree.path } : null
  /** Where something new goes: the folder under the cursor, or the one of the file there. */
  const parentNow = () => {
    const row = rows[current]
    return row?.kind === 'file' ? row.file.folder : row?.kind === 'folder' ? row.tree.path : (rows[0]?.kind === 'folder' ? rows[0].tree.path.split('/')[0] : '')
  }

  const setOpen = (path: string, open: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (open) next.delete(path)
      else next.add(path)
      return next
    })

  const activate = (row: Row) => {
    if (row.kind === 'new') return
    setCursor(row.key)
    if (row.kind === 'file') onFocusFile(row.file.id)
    else setOpen(row.tree.path, !row.open)
  }

  const current = Math.max(0, rows.findIndex((r) => r.key === cursor))

  const onKeyDown = (e: KeyboardEvent) => {
    const row = rows[current]
    if (!row || e.ctrlKey || e.metaKey || e.altKey) return
    const go = (index: number) => {
      const to = Math.min(rows.length - 1, Math.max(0, index))
      const { key } = rows[to]
      setCursor(key)
      reveal(to)
      listRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
    }
    switch (e.key) {
      case 'ArrowDown':
        go(current + 1)
        break
      case 'ArrowUp':
        go(current - 1)
        break
      case 'Home':
        go(0)
        break
      case 'End':
        go(rows.length - 1)
        break
      case 'ArrowRight':
        if (row.kind === 'folder') {
          if (row.open) go(current + 1)
          else setOpen(row.tree.path, true)
        }
        break
      case 'ArrowLeft':
        if (row.kind === 'folder' && row.open && !q) setOpen(row.tree.path, false)
        else {
          const parent = rows.slice(0, current).map((r) => r.depth < row.depth).lastIndexOf(true)
          if (parent >= 0) go(parent)
        }
        break
      case 'Enter':
      case ' ':
        activate(row)
        break
      case 'F2':
      case 'Delete': {
        const entry = entryOf(row)
        if (!entry || !onEdit) return
        if (e.key === 'F2') onEdit({ kind: 'rename', entry })
        else onDelete([entry])
        break
      }
      case 'h':
        // Not the canvas shortcut too, which would hide the selected cards.
        if (!isAttached(row)) toggleHidden(row)
        e.stopPropagation()
        break
      case 'a':
        if (row.kind === 'file') (isAttached(row) ? onDetach : onAttach)(row.file.id)
        e.stopPropagation()
        break
      default:
        return
    }
    e.preventDefault()
  }

  return (
    <aside className="explorer" aria-label="Workspace explorer">
      <div className="panel-head">
        <span className="panel-head__title">Explorer</span>
        <span className="panel-head__count">
          {files.length.toLocaleString('en')}
          {totalFiles > files.length && ` of ${totalFiles.toLocaleString('en')}`} files
        </span>
        {onEdit && (['file', 'folder'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            className="explorer__collapse"
            title={kind === 'file' ? 'New file' : 'New folder'}
            aria-label={kind === 'file' ? 'New file' : 'New folder'}
            onClick={() => onEdit({ kind, parent: parentNow() })}
          >
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
              {kind === 'file'
                ? <path d="M8.5 13.5h-5v-11h5l3 3V8M8.5 2.5v3h3M12 10v5M9.5 12.5h5" />
                : <path d="M8 12.5H2v-9h4l1.5 1.8H14v3.2M12 9.5v5M9.5 12h5" />}
            </svg>
          </button>
        ))}
        <button
          type="button"
          className="explorer__collapse"
          title="Collapse folders"
          aria-label="Collapse folders"
          disabled={!tree || !!q}
          // The opened folder itself stays open, or the panel would look empty.
          onClick={() => tree && setCollapsed(new Set(folderPaths(tree).slice(1)))}
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
            <path d="M5 2.5h8.5V11M2.5 5H11v8.5H2.5zM4.8 9.25h3.9" />
          </svg>
        </button>
      </div>
      <div className="explorer__search">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter files and folders…"
          aria-label="Filter files and folders"
        />
      </div>
      <div className="explorer__list" role="tree" aria-label="Files" ref={listRef} onKeyDown={onKeyDown}>
        <div style={{ height: first * ROW_HEIGHT }} />
        {shown.map((row, i) => row.kind === 'new' || row.key === editKey ? (
          <div key={row.key} data-key={row.key} role="none" className="explorer__row is-naming" style={{ '--depth': row.depth } as CSSProperties}>
            <NameField
              key={row.key}
              label={row.kind !== 'new' ? 'New name' : edit!.kind === 'folder' ? 'Name of the new folder' : 'Name of the new file'}
              placeholder={row.kind !== 'new' ? '' : edit!.kind === 'folder' ? 'folder' : 'name.ts'}
              initial={row.kind === 'file' ? row.file.path.split(/[\\/]/).pop()! : row.kind === 'folder' ? row.tree.path.split('/').pop()! : ''}
              onName={(name) => onName(edit!, name)}
              onDone={(focus) => {
                onEdit?.(null)
                if (focus) queueMicrotask(() => listRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus())
              }}
            />
          </div>
        ) : (
          <div
            key={row.key}
            data-key={row.key}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={row.kind === 'folder' ? row.open : undefined}
            aria-selected={row.kind === 'file' && row.file.id === selectedId}
            tabIndex={first + i === current ? 0 : -1}
            aria-posinset={first + i + 1}
            aria-setsize={rows.length}
            className={`explorer__row is-${row.kind}${isHidden(row) ? ' is-hidden' : ''}`}
            style={{ '--depth': row.depth } as CSSProperties}
            title={row.kind === 'file' ? row.file.path : row.tree.path}
            onClick={() => activate(row)}
            onContextMenu={() => setCursor(row.key)}
          >
            {row.kind === 'folder' ? (
              <>
                <svg className="explorer__chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                  <path d="m6 4 4 4-4 4" />
                </svg>
                <svg
                  className="explorer__folder"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  style={hueColor(row.hue, look) ? { color: hueColor(row.hue, look)! } : undefined}
                  aria-hidden
                >
                  <path d="M1.5 4A1.5 1.5 0 0 1 3 2.5h3l1.5 1.7H13A1.5 1.5 0 0 1 14.5 5.7V12A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12z" />
                </svg>
                <span className="explorer__name">{row.tree.label}</span>
                <span className="explorer__count">{row.count}</span>
                <button
                  type="button"
                  tabIndex={-1}
                  className="explorer__locate"
                  title="Show this folder on the canvas"
                  aria-label={`Show ${row.tree.label} on the canvas`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onFocusFolder(row.tree.path)
                  }}
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
                    <circle cx="8" cy="8" r="4" />
                    <path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3" />
                  </svg>
                </button>
              </>
            ) : (
              <>
                <span
                  className="explorer__badge"
                  style={accents ? { color: languageColor(row.file.language) } : undefined}
                  aria-hidden
                >
                  {languageBadge(row.file.language)}
                </span>
                <span className="explorer__name">{row.file.name}</span>
                <FileMarks file={row.file} />
                {sizeOf && <span className="explorer__size">{formatSize(sizeOf(row.file.path))}</span>}
              </>
            )}
            {row.kind === 'file' && isAttached(row) ? (
              <button
                type="button"
                tabIndex={-1}
                className="explorer__eye is-attached"
                title="Attached to the screen. Click to return it to the canvas"
                aria-label={`Return ${row.file.name} to the canvas`}
                onClick={(e) => {
                  e.stopPropagation()
                  onDetach(row.file.id)
                }}
              >
                <PinIcon />
              </button>
            ) : (
            <button
              type="button"
              tabIndex={-1}
              className="explorer__eye"
              title={isHidden(row) ? 'Show on the canvas' : 'Hide from the canvas'}
              aria-label={`${isHidden(row) ? 'Show' : 'Hide'} ${row.kind === 'file' ? row.file.name : row.tree.label}`}
              onClick={(e) => {
                e.stopPropagation()
                toggleHidden(row)
              }}
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
                <path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8Z" />
                <circle cx="8" cy="8" r="1.9" />
                {isHidden(row) && <path d="m2.5 13.5 11-11" />}
              </svg>
            </button>
            )}
          </div>
        ))}
        <div style={{ height: Math.max(0, rows.length - first - shown.length) * ROW_HEIGHT }} />
        {rows.length === 0 && (
          <div className="explorer__empty">
            {q ? `Nothing matches “${query}”.` : 'Open a folder to see its files.'}
          </div>
        )}
      </div>
      {ignoreOn && <IgnoreBar onOpen={onIgnored} />}
      <ChangesPanel onReview={onReview} />
    </aside>
  )
})

/** The folder something is in, to open the ones above it. */
function entryFolder({ entry }: { entry: Entry }, files: ExplorerFile[]): string {
  if ('folder' in entry) return entry.folder
  const file = files.find((f) => f.path === entry.path)
  return file ? `${file.folder}/` : ''
}

interface NameFieldProps {
  label: string
  placeholder: string
  initial: string
  onName: (name: string) => Promise<string | null>
  /** Whether the keyboard goes back to the list. */
  onDone: (focus: boolean) => void
}

function NameField({ label, placeholder, initial, onName, onDone }: NameFieldProps) {
  const [name, setName] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement | null>(null)
  const state = useRef<'typing' | 'busy' | 'done'>('typing')

  useEffect(() => {
    const input = ref.current!
    // After the menu this came from has given focus back.
    const timer = window.setTimeout(() => {
      input.focus()
      const dot = initial.lastIndexOf('.')
      input.setSelectionRange(0, dot > 0 ? dot : initial.length)
    })
    return () => window.clearTimeout(timer)
  }, [initial])

  const finish = (focus: boolean) => {
    if (state.current === 'done') return
    state.current = 'done'
    onDone(focus)
  }
  const commit = async (leaving: boolean) => {
    if (state.current !== 'typing') return
    const next = name.trim()
    if (!next || next === initial) return finish(!leaving)
    state.current = 'busy'
    const wrong = await onName(next)
    if (wrong === null) return finish(!leaving)
    if (leaving) {
      useApp.getState().notify(wrong)
      return finish(false)
    }
    state.current = 'typing'
    setProblem(wrong)
  }

  return (
    <>
      <input
        ref={ref}
        value={name}
        aria-label={label}
        placeholder={placeholder}
        aria-invalid={problem !== null}
        spellCheck={false}
        onChange={(e) => {
          setName(e.target.value)
          setProblem(null)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') void commit(false)
          else if (e.key === 'Escape') finish(true)
        }}
        onBlur={() => {
          // Not when the whole app loses focus.
          if (document.hasFocus()) void commit(true)
        }}
      />
      {problem && <span className="explorer__problem" role="alert">{problem}</span>}
    </>
  )
}

/** 1.2 KB: short, and the same width in every row. */
export function formatSize(bytes: number | null): string {
  if (bytes === null) return ''
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/** Bytes the text takes as UTF-8, as on disk. */
export function utf8Length(text: string): number {
  let bytes = text.length
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) continue
    if (code < 0x800) bytes += 1
    else if (code >= 0xd800 && code <= 0xdbff) i++, (bytes += 2)
    else bytes += 2
  }
  return bytes
}

/** Subscribes alone, so a file going live does not re-render the whole tree. */
function FileMarks({ file }: { file: ExplorerFile }) {
  const live = useApp((s) => selectTier(file.id)(s) === 'live')
  const unsaved = useApp((s) => file.path in s.unsaved)
  const kind = useChanges((s) => s.byPath[file.path] && changeKind(s.byPath[file.path]))
  return (
    <>
      {kind && <span className={`change-letter is-${kind}`}>{KIND_LETTER[kind]}</span>}
      <PluginBadges path={file.path} />
      {unsaved && <span className="explorer__unsaved" title="Unsaved changes" />}
      {live && <span className="explorer__live" title="Open in a live editor" />}
    </>
  )
}
