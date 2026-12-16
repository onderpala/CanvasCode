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
import { buildTree, FOLDER_HUES, type FolderTree } from '../canvas/folders'
import { changeKind, useChanges } from '../changes/changes'
import { ChangesPanel, KIND_LETTER } from '../changes/ChangesPanel'
import { languageBadge, languageColor } from '../canvas/languages'
import type { Target } from '../canvas/visibility'
import { IgnoreBar } from '../ignore/IgnoreDialog'
import { PluginBadges } from '../plugins/PluginBadges'
import { PinIcon } from '../screen/ScreenLayer'
import { selectTier, useApp } from '../store'

export interface ExplorerFile {
  id: string
  name: string
  path: string
  folder: string
  language: string
}

interface ExplorerProps {
  files: ExplorerFile[]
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
}

type Row =
  | { kind: 'folder'; key: string; depth: number; tree: FolderTree<ExplorerFile>; count: number; hue: number | null; open: boolean }
  | { kind: 'file'; key: string; depth: number; file: ExplorerFile }

const byName = (a: ExplorerFile, b: ExplorerFile) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

const countFiles = (tree: FolderTree<ExplorerFile>): number =>
  tree.files.length + tree.children.reduce((sum, child) => sum + countFiles(child), 0)

const folderPaths = (tree: FolderTree<ExplorerFile>): string[] => [
  tree.path,
  ...tree.children.flatMap(folderPaths),
]

/** The visible rows, top to bottom: subfolders first, then files, like VS Code. */
function flatten(tree: FolderTree<ExplorerFile>, collapsed: ReadonlySet<string>): Row[] {
  const rows: Row[] = []
  const visit = (node: FolderTree<ExplorerFile>, depth: number, hue: number | null) => {
    const open = !collapsed.has(node.path)
    rows.push({ kind: 'folder', key: `d:${node.path}`, depth, tree: node, count: countFiles(node), hue, open })
    if (!open) return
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
  selectedId,
  totalFiles,
  hidden,
  onSetHidden,
  attached,
  onAttach,
  onDetach,
  onFocusFile,
  onFocusFolder,
  onReview,
  onIgnored,
}: ExplorerProps) {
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
    return matches.length > 0 ? buildTree(matches) : null
  }, [files, q])
  // While filtering, every match is shown whatever was collapsed before.
  const rows = useMemo(() => (tree ? flatten(tree, q ? NOTHING : collapsed) : []), [tree, collapsed, q])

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
    row.kind === 'file' ? hidden.has(row.file.id) : !!shownFolders && !shownFolders.has(row.tree.path)
  const isAttached = (row: Row) => row.kind === 'file' && attached.has(row.file.id)
  const toggleHidden = (row: Row) =>
    onSetHidden(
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

  const setOpen = (path: string, open: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (open) next.delete(path)
      else next.add(path)
      return next
    })

  const activate = (row: Row) => {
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
        {shown.map((row, i) => (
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
                  style={row.hue === null ? undefined : { color: FOLDER_HUES[row.hue % FOLDER_HUES.length] }}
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
