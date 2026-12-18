import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FileRef, Target } from '../canvas/visibility'

interface HiddenMenuProps {
  files: FileRef[]
  hidden: ReadonlySet<string>
  /** The button it hangs from. */
  anchor: HTMLElement
  onSet: (targets: Target[], hide: boolean) => void
  onShowAll: () => void
  onClose: () => void
}

interface Row {
  key: string
  target: Target
  name: string
  depth: number
  /** Files in it, and how many of those are hidden. */
  total: number
  off: number
  folder: boolean
}

interface FolderInfo {
  path: string
  total: number
  off: number
  folders: Set<string>
  files: FileRef[]
}

function tree(files: FileRef[], hidden: ReadonlySet<string>): Map<string, FolderInfo> {
  const folders = new Map<string, FolderInfo>()
  const get = (path: string) => {
    let info = folders.get(path)
    if (!info) folders.set(path, (info = { path, total: 0, off: 0, folders: new Set(), files: [] }))
    return info
  }
  for (const file of files) {
    const parts = file.folder.split('/')
    get(file.folder).files.push(file)
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/')
      const info = get(path)
      info.total++
      if (hidden.has(file.id)) info.off++
      if (i > 1) get(parts.slice(0, i - 1).join('/')).folders.add(path)
    }
  }
  return folders
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

/**
 * What is hidden, and what could be: whole folders or single files, one at a time
 * or many at once, by pointer or keyboard.
 */
export function HiddenMenu({ files, hidden, anchor, onSet, onShowAll, onClose }: HiddenMenuProps) {
  const folders = useMemo(() => tree(files, hidden), [files, hidden])
  const roots = useMemo(() => [...new Set(files.map((f) => f.folder.split('/')[0]))].sort(byName), [files])
  // Open from the start: the project, and every folder with something hidden but not all of it.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => {
    const start = new Set(roots)
    for (const info of folders.values()) if (info.off > 0 && info.off < info.total) start.add(info.path)
    return start
  })
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [cursor, setCursor] = useState(0)
  const [anchorAt, setAnchorAt] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [place, setPlace] = useState({ top: 0, right: 0 })

  useLayoutEffect(() => {
    const rect = anchor.getBoundingClientRect()
    setPlace({ top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) })
  }, [anchor])

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!boxRef.current?.contains(target) && !anchor.contains(target)) onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [anchor, onClose])

  const rows = useMemo((): Row[] => {
    const out: Row[] = []
    const fileRow = (file: FileRef, depth: number): Row => ({
      key: `${file.folder}/${file.name}`, target: { kind: 'file', file }, name: file.name, depth,
      total: 1, off: hidden.has(file.id) ? 1 : 0, folder: false,
    })
    const needle = filter.trim().toLowerCase()
    if (needle) {
      // Searching: a flat list of what matches, folders first.
      for (const info of [...folders.values()].sort((a, b) => byName(a.path, b.path))) {
        if (info.path.includes('/') && info.path.toLowerCase().includes(needle)) {
          out.push({ key: `${info.path}/`, target: { kind: 'folder', path: info.path }, name: info.path.slice(info.path.indexOf('/') + 1), depth: 0, total: info.total, off: info.off, folder: true })
        }
      }
      for (const file of files) {
        const path = `${file.folder}/${file.name}`
        if (path.toLowerCase().includes(needle)) out.push({ ...fileRow(file, 0), name: path.slice(path.indexOf('/') + 1) })
        if (out.length > 500) break
      }
      return out
    }
    const walk = (path: string, depth: number) => {
      const info = folders.get(path)
      if (!info) return
      for (const child of [...info.folders].sort(byName)) {
        const sub = folders.get(child)!
        out.push({ key: `${child}/`, target: { kind: 'folder', path: child }, name: child.slice(child.lastIndexOf('/') + 1), depth, total: sub.total, off: sub.off, folder: true })
        if (open.has(child)) walk(child, depth + 1)
      }
      for (const file of [...info.files].sort((a, b) => byName(a.name, b.name))) out.push(fileRow(file, depth))
    }
    for (const root of roots) walk(root, 0)
    return out
  }, [files, folders, roots, open, filter, hidden])

  const at = Math.min(cursor, Math.max(0, rows.length - 1))
  const current = rows[at]
  /** What the buttons and keys act on: the picked rows, or the one under the cursor. */
  const chosen = () => {
    const list = rows.filter((row) => picked.has(row.key))
    return list.length > 0 ? list : current ? [current] : []
  }
  const apply = (list: Row[], hide: boolean) => {
    if (list.length > 0) onSet(list.map((row) => row.target), hide)
  }

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-at="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at])

  const toggleOpen = (row: Row, to?: boolean) => {
    if (!row.folder || row.target.kind !== 'folder') return
    const path = row.target.path
    setOpen((before) => {
      const next = new Set(before)
      if (to ?? !next.has(path)) next.add(path)
      else next.delete(path)
      return next
    })
  }

  const pick = (index: number, how: { range: boolean; add: boolean }) => {
    setCursor(index)
    if (how.range && anchorAt !== null) {
      const [from, to] = anchorAt < index ? [anchorAt, index] : [index, anchorAt]
      setPicked(new Set(rows.slice(from, to + 1).map((row) => row.key)))
      return
    }
    setAnchorAt(index)
    if (how.add) {
      setPicked((before) => {
        const next = new Set(before)
        const key = rows[index].key
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    } else setPicked(new Set())
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keys here are the list's, not the canvas's.
    e.stopPropagation()
    const inFilter = (e.target as HTMLElement).tagName === 'INPUT'
    const move = (to: number) => {
      e.preventDefault()
      const next = Math.max(0, Math.min(rows.length - 1, to))
      if (e.shiftKey) {
        const start = anchorAt ?? at
        if (anchorAt === null) setAnchorAt(at)
        const [from, end] = start < next ? [start, next] : [next, start]
        setPicked(new Set(rows.slice(from, end + 1).map((row) => row.key)))
      } else {
        // A plain move starts over from where it lands.
        setAnchorAt(next)
        setPicked(new Set())
      }
      setCursor(next)
    }
    switch (e.key) {
      case 'Escape':
        e.preventDefault()
        if (picked.size > 0) setPicked(new Set())
        else onClose()
        return
      case 'ArrowDown':
        move(at + 1)
        return
      case 'ArrowUp':
        move(at - 1)
        return
      case 'Home':
        if (!inFilter) move(0)
        return
      case 'End':
        if (!inFilter) move(rows.length - 1)
        return
      case 'ArrowRight':
        if (!inFilter && current) {
          e.preventDefault()
          toggleOpen(current, true)
        }
        return
      case 'ArrowLeft':
        if (!inFilter && current) {
          e.preventDefault()
          toggleOpen(current, false)
        }
        return
    }
    if (inFilter && e.key !== 'Enter') return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setPicked(new Set(rows.map((row) => row.key)))
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      const list = chosen()
      // Hide them all unless they all are already.
      apply(list, !list.every((row) => row.off === row.total))
    } else if (e.key.toLowerCase() === 'h' && !mod) {
      e.preventDefault()
      apply(chosen(), true)
    } else if (e.key.toLowerCase() === 's' && !mod) {
      e.preventDefault()
      apply(chosen(), false)
    }
  }

  const count = hidden.size
  const many = picked.size
  return (
    <div
      ref={boxRef}
      className="hidden-menu"
      role="dialog"
      aria-label="Hidden files"
      style={{ top: place.top, right: place.right }}
      onKeyDown={onKeyDown}
    >
      <div className="hidden-menu__top">
        <button type="button" className="button button--primary" disabled={count === 0} onClick={onShowAll}>
          Show all{count > 0 ? ` ${count.toLocaleString('en')}` : ''}
        </button>
        <span className="hidden-menu__note">{count.toLocaleString('en')} of {files.length.toLocaleString('en')} files hidden</span>
      </div>
      <input
        className="hidden-menu__filter"
        autoFocus
        value={filter}
        placeholder="Find a folder or file"
        aria-label="Find a folder or file"
        spellCheck={false}
        onChange={(e) => {
          setFilter(e.target.value)
          setCursor(0)
          setPicked(new Set())
          setAnchorAt(null)
        }}
      />
      <div ref={listRef} className="hidden-menu__list" role="tree" aria-multiselectable="true" tabIndex={0}>
        {rows.map((row, index) => {
          const state = row.off === 0 ? 'shown' : row.off === row.total ? 'hidden' : 'some'
          return (
            <div
              key={row.key}
              data-at={index}
              role="treeitem"
              aria-selected={picked.has(row.key)}
              aria-expanded={row.folder && row.target.kind === 'folder' ? open.has(row.target.path) : undefined}
              className={`hidden-menu__row is-${state}${index === at ? ' is-cursor' : ''}${picked.has(row.key) ? ' is-picked' : ''}`}
              style={{ paddingLeft: 6 + row.depth * 14 }}
              title={row.key}
              onMouseDown={(e) => {
                if (e.button !== 0) return
                e.preventDefault()
                listRef.current?.focus()
                pick(index, { range: e.shiftKey, add: e.ctrlKey || e.metaKey })
              }}
              onDoubleClick={() => toggleOpen(row)}
            >
              {row.folder && !filter ? (
                <button type="button" className="hidden-menu__twist" aria-label={open.has((row.target as { path: string }).path) ? 'Close' : 'Open'}
                  onMouseDown={(e) => e.stopPropagation()} onClick={() => toggleOpen(row)}>
                  {open.has((row.target as { path: string }).path) ? '▾' : '▸'}
                </button>
              ) : (
                <span className="hidden-menu__twist" />
              )}
              <input
                type="checkbox"
                aria-label={`Show ${row.name}`}
                checked={state !== 'hidden'}
                ref={(el) => {
                  if (el) el.indeterminate = state === 'some'
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={() => {
                  // Ticking one of the picked rows acts on all of them.
                  const list = picked.has(row.key) ? rows.filter((r) => picked.has(r.key)) : [row]
                  apply(list, state !== 'hidden')
                }}
              />
              <span className={`hidden-menu__name${row.folder ? ' is-folder' : ''}`}>{row.name}{row.folder ? '/' : ''}</span>
              {row.folder && <span className="hidden-menu__count">{row.off > 0 ? `${row.off}/${row.total}` : row.total}</span>}
            </div>
          )
        })}
        {rows.length === 0 && <p className="hidden-menu__none">Nothing matches.</p>}
      </div>
      <div className="hidden-menu__bottom">
        <button type="button" className="button" onClick={() => apply(chosen(), true)} disabled={!current}>
          Hide{many > 1 ? ` ${many}` : ''}
        </button>
        <button type="button" className="button" onClick={() => apply(chosen(), false)} disabled={!current}>
          Show{many > 1 ? ` ${many}` : ''}
        </button>
        <span className="hidden-menu__keys">Shift or Ctrl to pick many · H hide · S show · Space switch</span>
      </div>
    </div>
  )
}
