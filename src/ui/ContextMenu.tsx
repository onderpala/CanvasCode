import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useApp } from '../store'

export interface ContextMenuItem {
  label: string
  run: () => void
  shortcut?: string
  checked?: boolean
  disabled?: boolean
  /** A value from 0 to 100 to set right here; `run` then puts back the usual one. */
  slider?: { value: number; onChange: (value: number) => void; reset: string | null }
}

/** Groups of items, with a line between them. */
export type ContextMenuGroups = ContextMenuItem[][]

export interface ContextMenuState {
  x: number
  y: number
  groups: ContextMenuGroups
}

const MARGIN = 6

export function ContextMenu({ x, y, groups, onClose }: ContextMenuState & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null)
  // Text commands act on whatever had focus, so it is given back before they run.
  const before = useRef<Element | null>(null)

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const { width, height } = menu.getBoundingClientRect()
    // Open towards the side with room, never past the window's edge.
    const left = x + width + MARGIN > window.innerWidth ? x - width : x
    const lowest = window.innerHeight - height - MARGIN
    // No room above either: only as far up as it takes.
    const top = y <= lowest ? y : y - height >= MARGIN ? y - height : lowest
    menu.style.left = `${Math.max(MARGIN, left)}px`
    menu.style.top = `${Math.max(MARGIN, top)}px`
    if (!menu.contains(document.activeElement)) before.current = document.activeElement
    menu.focus({ preventScroll: true })
  }, [x, y, groups])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    // Capture: the canvas stops some of these events from bubbling.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('wheel', onClose, { capture: true, passive: true })
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('wheel', onClose, { capture: true })
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  const restoreFocus = () => {
    if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true })
  }

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation()
    const items = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    switch (e.key) {
      case 'ArrowDown':
        items[(at + 1) % items.length]?.focus()
        break
      case 'ArrowUp':
        items[at <= 0 ? items.length - 1 : at - 1]?.focus()
        break
      case 'Home':
        items[0]?.focus()
        break
      case 'End':
        items[items.length - 1]?.focus()
        break
      case 'Escape':
      case 'Tab':
        restoreFocus()
        onClose()
        break
      default:
        return
    }
    e.preventDefault()
  }

  return (
    <div
      ref={ref}
      className="menubar__dropdown context-menu"
      role="menu"
      aria-label="Context menu"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {groups.filter((g) => g.length > 0).map((group, i) => (
        <Fragment key={i}>
          {i > 0 && <div className="menubar__sep" role="separator" />}
          {group.map((item) => item.slider ? <SliderItem key={item.label} label={item.label} run={item.run} {...item.slider} /> : (
            <button
              key={item.label}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked}
              className="menubar__item"
              disabled={item.disabled}
              onClick={() => {
                restoreFocus()
                onClose()
                item.run()
              }}
            >
              {group.some((other) => other.checked !== undefined) && (
                <span className="menubar__check" aria-hidden>
                  {item.checked ? '✓' : ''}
                </span>
              )}
              <span className="context-menu__label">{item.label}</span>
              {item.shortcut && <span className="menubar__shortcut">{item.shortcut}</span>}
            </button>
          ))}
        </Fragment>
      ))}
    </div>
  )
}

function SliderItem({ label, value, onChange, reset, run }: { label: string; run: () => void } & NonNullable<ContextMenuItem['slider']>) {
  const [now, setNow] = useState(value)
  const [usual, setUsual] = useState(reset === null)
  return (
    <div className="menubar__slider context-menu__slider">
      <label>
        <span>{label}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={now}
          onChange={(e) => {
            const next = Number(e.target.value)
            setNow(next)
            setUsual(false)
            onChange(next)
          }}
        />
        <output>{now}</output>
      </label>
      <button
        type="button"
        disabled={usual}
        title="Use the default size"
        onClick={() => {
          run()
          setNow(useApp.getState().fontSize)
          setUsual(true)
        }}
      >
        Default
      </button>
    </div>
  )
}
