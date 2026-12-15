import { useEffect, useRef, useState } from 'react'
import { useApp } from '../store'
import { PLUGIN_LIST } from '../plugins/registry'
import type { AppAction } from './actions'
import { WindowControls } from './WindowControls'

interface MenuItem {
  label?: string
  shortcut?: string
  action?: AppAction
  checked?: boolean
  disabled?: boolean
  separator?: boolean
}

interface MenuDef {
  id: string
  label: string
  items: MenuItem[]
}

interface AppMenuBarProps {
  onAction: (action: AppAction) => void
  selectedCount: number
  hiddenCount: number
}

export function AppMenuBar({ onAction, selectedCount, hiddenCount }: AppMenuBarProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  const mode = useApp((s) => s.mode)
  const showStats = useApp((s) => s.showStats)
  const explorerOpen = useApp((s) => s.explorerOpen)
  const sidePanelOpen = useApp((s) => s.sidePanelOpen)
  const sidePanelTab = useApp((s) => s.sidePanelTab)
  const plugins = useApp((s) => s.plugins)
  const theme = useApp((s) => s.theme)
  const unsavedCount = useApp((s) => Object.keys(s.unsaved).length)

  useEffect(() => {
    if (!openMenu) return
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenMenu(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu])

  const menus: MenuDef[] = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'Open Folder…', shortcut: 'Ctrl+O', action: 'open-folder' },
        { label: 'Reset Board', shortcut: 'Ctrl+Shift+R', action: 'reset' },
        { separator: true },
        { label: 'Save', shortcut: 'Ctrl+S', action: 'save', disabled: unsavedCount === 0 },
        { label: 'Save All', shortcut: 'Ctrl+Shift+S', action: 'save-all', disabled: unsavedCount === 0 },
        { separator: true },
        { label: 'Quit', action: 'quit' },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        { label: 'Explorer', shortcut: 'Ctrl+B', action: 'toggle-explorer', checked: explorerOpen },
        {
          label: 'AI Chat',
          shortcut: 'Ctrl+J',
          action: 'toggle-chat',
          checked: sidePanelOpen && sidePanelTab === 'chat',
        },
        {
          label: 'Plugins',
          shortcut: 'Ctrl+Shift+P',
          action: 'toggle-plugins',
          checked: sidePanelOpen && sidePanelTab === 'plugins',
        },
        { label: 'Stats HUD', action: 'toggle-stats', checked: showStats },
        {
          label: 'Light theme',
          shortcut: 'Ctrl+Shift+L',
          action: 'toggle-theme',
          checked: theme === 'light',
        },
        { separator: true },
        { label: 'Zoom In', shortcut: 'Ctrl+=', action: 'zoom-in' },
        { label: 'Zoom Out', shortcut: 'Ctrl+-', action: 'zoom-out' },
        { label: 'Fit View', shortcut: 'F', action: 'fit-view' },
        { label: 'Reset Zoom (100%)', shortcut: 'Ctrl+0', action: 'zoom-reset' },
      ],
    },
    {
      id: 'canvas',
      label: 'Canvas',
      items: [
        { label: 'Naive', shortcut: '1', action: 'mode-naive', checked: mode === 'naive' },
        { label: 'Counter-scale', shortcut: '2', action: 'mode-counter', checked: mode === 'counter' },
        { label: 'Overlay', shortcut: '3', action: 'mode-overlay', checked: mode === 'overlay' },
        { separator: true },
        { label: 'Hide Selected Files', shortcut: 'H', action: 'hide-selected', disabled: selectedCount === 0 },
        { label: 'Show All Hidden Files', shortcut: 'Shift+H', action: 'show-hidden', disabled: hiddenCount === 0 },
        { separator: true },
        { label: 'Tidy Up Board', action: 'tidy' },
        { label: 'Run Click Test', action: 'self-test' },
      ],
    },
    {
      id: 'plugins',
      label: 'Plugins',
      items: [
        ...PLUGIN_LIST.map(
          (p): MenuItem => ({
            label: p.name,
            action: `plugin:${p.id}`,
            checked: !!plugins[p.id],
          }),
        ),
        { separator: true },
        { label: 'Manage Plugins…', action: 'open-plugins' },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [{ label: 'Keyboard Shortcuts', shortcut: '?', action: 'shortcuts' }],
    },
  ]

  const activate = (item: MenuItem) => {
    if (item.disabled || !item.action) return
    setOpenMenu(null)
    onAction(item.action)
  }

  const chatActive = sidePanelOpen && sidePanelTab === 'chat'
  const pluginsActive = sidePanelOpen && sidePanelTab === 'plugins'

  return (
    <div
      className={`menubar${openMenu ? ' has-open-menu' : ''}`}
      data-platform={window.canvas?.platform}
      ref={rootRef}
    >
      <div className="menubar__brand">
        <span className="menubar__logo" aria-hidden>
          ◈
        </span>
        CanvasCode
        <span className="menubar__sub">workspace</span>
      </div>

      <nav className="menubar__menus" aria-label="Application menu">
        {menus.map((menu) => {
          const isOpen = openMenu === menu.id
          return (
            <div
              key={menu.id}
              className={`menubar__menu${isOpen ? ' is-open' : ''}`}
              onPointerEnter={() => {
                if (openMenu && openMenu !== menu.id) setOpenMenu(menu.id)
              }}
            >
              <button
                type="button"
                className={`menubar__trigger${isOpen ? ' is-open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={() => setOpenMenu(isOpen ? null : menu.id)}
              >
                {menu.label}
              </button>
              {isOpen && (
                <div className="menubar__dropdown" role="menu" aria-label={menu.label}>
                  {menu.items.map((item, i) =>
                    item.separator ? (
                      <div key={`sep-${i}`} className="menubar__sep" role="separator" />
                    ) : (
                      <button
                        key={item.label}
                        type="button"
                        role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                        aria-checked={item.checked}
                        className="menubar__item"
                        disabled={item.disabled}
                        onClick={() => activate(item)}
                      >
                        <span className="menubar__check" aria-hidden>
                          {item.checked ? '✓' : ''}
                        </span>
                        <span>{item.label}</span>
                        {item.shortcut && <span className="menubar__shortcut">{item.shortcut}</span>}
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          )
        })}
      </nav>

      <div className="menubar__spacer" />

      <div className="menubar__toggles">
        <button
          type="button"
          className={`menubar__toggle${explorerOpen ? ' is-active' : ''}`}
          onClick={() => onAction('toggle-explorer')}
          title="Toggle Explorer (Ctrl+B)"
        >
          Explorer
        </button>
        <button
          type="button"
          className={`menubar__toggle${chatActive ? ' is-active' : ''}`}
          onClick={() => onAction('toggle-chat')}
          title="Toggle AI Chat (Ctrl+J)"
        >
          AI Chat
        </button>
        <button
          type="button"
          className={`menubar__toggle${pluginsActive ? ' is-active' : ''}`}
          onClick={() => onAction('toggle-plugins')}
          title="Toggle Plugins (Ctrl+Shift+P)"
        >
          Plugins
        </button>
      </div>
      <WindowControls />
    </div>
  )
}
