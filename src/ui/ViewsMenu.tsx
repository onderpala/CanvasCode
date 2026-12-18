import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MOST_VIEWS } from '../canvas/session'
import { deleteView, moveView, renameView, useViews } from '../canvas/views'

interface ViewsMenuProps {
  anchor: HTMLElement
  onShow: (index: number) => void
  /** Without an index, as a new view. */
  onSave: (index?: number) => void
  onClose: () => void
}

/** Arranged views of this folder, to go back to in a moment. */
export function ViewsMenu({ anchor, onShow, onSave, onClose }: ViewsMenuProps) {
  const views = useViews((s) => s.views)
  const [naming, setNaming] = useState<number | null>(null)
  const [place, setPlace] = useState({ top: 0, right: 0 })
  const boxRef = useRef<HTMLDivElement | null>(null)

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

  const full = views.length >= MOST_VIEWS
  return (
    <div
      ref={boxRef}
      className="hidden-menu views-menu"
      role="dialog"
      aria-label="Saved views"
      style={{ top: place.top, right: place.right }}
      onKeyDown={(e) => {
        if (naming !== null) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="hidden-menu__top">
        <button type="button" className="button button--primary" disabled={full} onClick={() => onSave()}
          title={full ? `${MOST_VIEWS} views at most: delete one, or save over one` : 'Keep what is in view now, arranged as it is'}>
          Save this view
        </button>
        <span className="hidden-menu__note">Kept in this folder, in .canvascode</span>
      </div>
      {views.length === 0 ? (
        <p className="views-menu__empty">
          Lock the canvas, arrange it, then save the view. Alt+1 to Alt+9 take you back to saved views, and unlocking puts everything back.
        </p>
      ) : (
        <ol className="views-menu__list">
          {views.map((view, index) => (
            <li key={`${index}:${view.name}`} className="views-menu__row">
              {naming === index ? (
                <input
                  className="hidden-menu__filter"
                  autoFocus
                  defaultValue={view.name}
                  aria-label="Name of the view"
                  onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      renameView(index, e.currentTarget.value)
                      setNaming(null)
                    } else if (e.key === 'Escape') setNaming(null)
                  }}
                  onBlur={(e) => {
                    renameView(index, e.target.value)
                    setNaming(null)
                  }}
                />
              ) : (
                <button type="button" className="views-menu__go" onClick={() => onShow(index)} onDoubleClick={() => setNaming(index)}
                  title={`Go to this view (Alt+${index + 1}). Double-click to rename.`}>
                  <span className="views-menu__name">{view.name}</span>
                  <span className="views-menu__size">{Object.keys(view.cards).length} files</span>
                  <kbd>Alt+{index + 1}</kbd>
                </button>
              )}
              <span className="views-menu__tools">
                <button type="button" aria-label={`Move ${view.name} up`} title="Up: a lower number" disabled={index === 0} onClick={() => moveView(index, -1)}>↑</button>
                <button type="button" aria-label={`Move ${view.name} down`} title="Down" disabled={index === views.length - 1} onClick={() => moveView(index, 1)}>↓</button>
                <button type="button" aria-label={`Rename ${view.name}`} title="Rename" onClick={() => setNaming(index)}>✎</button>
                <button type="button" aria-label={`Save over ${view.name}`} title="Save what is in view now over this one" onClick={() => onSave(index)}>⤓</button>
                <button type="button" aria-label={`Delete ${view.name}`} title="Delete" onClick={() => deleteView(index)}>×</button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
