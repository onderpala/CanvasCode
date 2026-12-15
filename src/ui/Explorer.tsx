import { useMemo, useState } from 'react'
import type { FileNodeType } from '../canvas/FileNode'
import { languageColor } from '../canvas/languages'
import { selectTier, useApp } from '../store'

interface ExplorerProps {
  nodes: FileNodeType[]
  onFocusNode: (id: string) => void
}

export function Explorer({ nodes, onFocusNode }: ExplorerProps) {
  const [query, setQuery] = useState('')
  const accents = useApp((s) => s.plugins['language-accents'])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? nodes.filter(
          (n) => n.data.name.toLowerCase().includes(q) || n.data.path.toLowerCase().includes(q),
        )
      : nodes
    return [...list].sort((a, b) => a.data.name.localeCompare(b.data.name))
  }, [nodes, query])

  return (
    <aside className="explorer" aria-label="Workspace explorer">
      <div className="panel-head">
        <span className="panel-head__title">Explorer</span>
        <span className="panel-head__count">{nodes.length} files</span>
      </div>
      <div className="explorer__search">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter files…"
          aria-label="Filter files"
        />
      </div>
      <div className="explorer__list">
        {filtered.map((node) => (
          <ExplorerItem
            key={node.id}
            node={node}
            accent={accents ? languageColor(node.data.language) : '#64748b'}
            onFocus={onFocusNode}
          />
        ))}
        {filtered.length === 0 && <div className="explorer__empty">No files match “{query}”.</div>}
      </div>
      <div className="explorer__footer">Click a file to centre it on the canvas</div>
    </aside>
  )
}

function ExplorerItem({
  node,
  accent,
  onFocus,
}: {
  node: FileNodeType
  accent: string
  onFocus: (id: string) => void
}) {
  const tier = useApp(selectTier(node.id))
  return (
    <button
      type="button"
      className="explorer__item"
      title={`${node.data.path} — tier: ${tier}`}
      onClick={() => onFocus(node.id)}
    >
      <span className="explorer__dot" style={{ background: accent }} />
      <span className="explorer__name">{node.data.name}</span>
      <span className={`explorer__tier is-${tier}`}>{tier[0].toUpperCase()}</span>
    </button>
  )
}
