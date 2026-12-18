import { useEffect, useRef, useState } from 'react'
import { isRunning, usePlugins } from '../plugins/plugins'
import { useApp } from '../store'
import { ClaudeStatus } from '../claude/ClaudeWindow'
import { useGit } from '../git/git'
import { useViews } from '../canvas/views'
import type { AppAction } from './actions'
import { WindowControls } from './WindowControls'
import { ArrangeIcon, BrowserIcon, ViewsIcon, ClaudeIcon, ExplorerIcon, GitIcon, LockIcon, PluginsIcon, TerminalIcon } from './icons'

interface MenuItem {
  /** Where labels may repeat. */
  key?: string
  label?: string
  shortcut?: string
  action?: AppAction
  checked?: boolean
  disabled?: boolean
  separator?: boolean
  /** Title of the group that follows. */
  heading?: string
  slider?: Slider
}

interface Slider {
  label: string
  hint: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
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
  claudeOpen: boolean
  terminalOpen: boolean
  previewOpen: boolean
  gitOpen: boolean
  /** A folder is open, rather than the sample board. */
  folderOpen: boolean
}

export function AppMenuBar({ onAction, selectedCount, hiddenCount, claudeOpen, terminalOpen, previewOpen, gitOpen, folderOpen }: AppMenuBarProps) {
  const views = useViews((s) => s.views)
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  const mode = useApp((s) => s.mode)
  const showStats = useApp((s) => s.showStats)
  const explorerOpen = useApp((s) => s.explorerOpen)
  const pluginsOpen = useApp((s) => s.pluginsOpen)
  const gitStatus = useGit((s) => s.status)
  const claudeOn = useApp((s) => !!s.plugins['claude-code'])
  const terminalOn = useApp((s) => !!s.plugins.terminal)
  const previewOn = useApp((s) => !!s.plugins['web-preview'])
  const ignoreOn = useApp((s) => !!s.plugins['auto-ignore'])
  const commands = usePlugins((s) => s.commands)
  const allowed = usePlugins((s) => s.allowed)
  const running = usePlugins((s) => s.installed).filter((p) => isRunning(p, allowed))
  const poolMax = useApp((s) => s.poolMax)
  const liveThreshold = useApp((s) => s.liveThreshold)
  const previewThreshold = useApp((s) => s.previewThreshold)
  const fontSize = useApp((s) => s.fontSize)
  const ownSizes = useApp((s) => Object.keys(s.fontSizes).length)
  const { setFontSize, setPoolMax, setLiveThreshold, setPreviewThreshold } = useApp.getState()
  const theme = useApp((s) => s.theme)
  const preferences = useApp((s) => s.preferences)
  const locked = useApp((s) => s.canvasLocked)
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
        { label: 'Open from GitHub…', action: 'open-github' },
        { label: 'Sync Chats and Canvas with GitHub…', action: 'sync-github', disabled: !folderOpen },
        { separator: true },
        { label: 'New File…', action: 'new-file', disabled: !folderOpen },
        { label: 'New Folder…', action: 'new-folder', disabled: !folderOpen },
        { separator: true },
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
        { label: 'Git', shortcut: 'Ctrl+Shift+G', action: 'toggle-git', checked: gitOpen },
        ...(claudeOn
          ? [{ label: 'Claude Code', shortcut: 'Ctrl+J', action: 'toggle-claude' as const, checked: claudeOpen }]
          : []),
        ...(terminalOn
          ? [
              { label: 'Terminal', shortcut: 'Ctrl+T', action: 'toggle-terminal' as const, checked: terminalOpen },
              { label: 'New Terminal', shortcut: 'Ctrl+Shift+T', action: 'new-terminal' as const },
            ]
          : []),
        ...(previewOn
          ? [{ label: 'Web', shortcut: 'Ctrl+Shift+B', action: 'toggle-preview' as const, checked: previewOpen }]
          : []),
        {
          label: 'Plugins',
          shortcut: 'Ctrl+Shift+P',
          action: 'toggle-plugins',
          checked: pluginsOpen,
        },
        { label: 'Performance Stats', action: 'toggle-stats', checked: showStats },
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
        { separator: true },
        { label: 'Lock Canvas', shortcut: 'Ctrl+Shift+K', action: 'toggle-lock', checked: locked },
        { label: 'Arrange What Is in View', action: 'arrange-view' },
        { label: 'Save This View', action: 'save-view', disabled: !folderOpen },
        { label: 'Saved Views…', action: 'views-menu', disabled: !folderOpen },
        ...views.map((view, index) => ({ key: `view-${index}`, label: `   ${view.name}`, shortcut: `Alt+${index + 1}`, action: `view:${index + 1}` as const })),
        { label: 'Arrange When Locking', action: 'pref:arrangeOnLock', checked: preferences.arrangeOnLock },
        { label: 'File Sizes in Explorer', action: 'pref:showFileSizes', checked: preferences.showFileSizes },
        { heading: 'Folder colours' },
        { key: 'colors-off', label: 'Off', action: 'pref:folderColors:off', checked: preferences.folderColors === 'off' },
        { key: 'colors-subtle', label: 'Subtle', action: 'pref:folderColors:subtle', checked: preferences.folderColors === 'subtle' },
        { key: 'colors-full', label: 'Full', action: 'pref:folderColors:full', checked: preferences.folderColors === 'full' },
        { label: 'Fade When Zoomed In', action: 'pref:fadeFolderColors', checked: preferences.fadeFolderColors, disabled: preferences.folderColors === 'off' },
        { label: 'Calm Colours', action: 'pref:calmColors', checked: preferences.calmColors, disabled: preferences.folderColors === 'off' },
        { heading: 'Font size' },
        {
          slider: {
            label: 'Default',
            hint: 'Text size of all files without one of their own. Right-click a file to give it one.',
            value: fontSize, min: 0, max: 100, step: 1, onChange: setFontSize,
          },
        },
        {
          label: ownSizes > 0 ? `Use Default for All Files (${ownSizes} differ${ownSizes === 1 ? 's' : ''})` : 'Use Default for All Files',
          action: 'font-reset', disabled: ownSizes === 0,
        },
        { heading: 'Editor zoom mode' },
        { label: 'Naive', shortcut: '1', action: 'mode-naive', checked: mode === 'naive' },
        { label: 'Counter-scale', shortcut: '2', action: 'mode-counter', checked: mode === 'counter' },
        { label: 'Overlay', shortcut: '3', action: 'mode-overlay', checked: mode === 'overlay' },
        { heading: 'Detail' },
        {
          slider: {
            label: 'Live editors',
            hint: 'How many files can be open in a live editor at once',
            value: poolMax, min: 1, max: 16, step: 1, onChange: setPoolMax,
          },
        },
        {
          slider: {
            label: 'Live from zoom',
            hint: 'Files become editable from this zoom on',
            value: liveThreshold, min: 0.2, max: 1.5, step: 0.05, onChange: setLiveThreshold,
          },
        },
        {
          slider: {
            label: 'Preview from zoom',
            hint: 'Files show their code from this zoom on',
            value: previewThreshold, min: 0.05, max: 0.8, step: 0.05, onChange: setPreviewThreshold,
          },
        },
      ],
    },
    {
      id: 'canvas',
      label: 'Canvas',
      items: [
        { label: 'Attach Selected File', shortcut: 'A', action: 'attach-selected', disabled: selectedCount !== 1 },
        { label: 'Select Everything in View', shortcut: 'Ctrl+Shift+A', action: 'select-in-view', disabled: !folderOpen },
        { label: 'Hide Selected Files', shortcut: 'H', action: 'hide-selected', disabled: selectedCount === 0 },
        { label: 'Show All Hidden Files', shortcut: 'Shift+H', action: 'show-hidden', disabled: hiddenCount === 0 },
        { label: 'Hide and Show Folders…', shortcut: 'Ctrl+Shift+H', action: 'hidden-menu', disabled: !folderOpen },
        ...(ignoreOn ? [{ label: 'Ignored Files…', action: 'ignored-files' as const }] : []),
        { separator: true },
        { label: 'Tidy Up Board', action: 'tidy' },
        { label: 'Run Click Test', action: 'self-test' },
      ],
    },
    ...(window.canvas
      ? [{
          id: 'plugins',
          label: 'Plugins',
          items: [
            ...running.filter((p) => p.panel).map((p) => ({ key: p.id, label: p.name, action: `plugin-panel:${p.id}` as const })),
            ...commands.filter((c) => !c.files).map((c) => ({
              key: `${c.frame} ${c.id}`, label: c.title, action: `plugin-command:${c.frame} ${c.id}` as const,
            })),
            ...(running.length > 0 ? [{ separator: true }] : []),
            { label: 'Create Plugin…', action: 'create-plugin' as const },
            { label: 'Manage Plugins', shortcut: 'Ctrl+Shift+P', action: 'toggle-plugins' as const },
          ],
        }]
      : []),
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
                    ) : item.heading ? (
                      <div key={item.heading} className="menubar__heading">
                        {item.heading}
                      </div>
                    ) : item.slider ? (
                      <SliderRow key={item.slider.label} {...item.slider} />
                    ) : (
                      <button
                        key={item.key ?? item.label}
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
        {hiddenCount > 0 && (
          <button
            type="button"
            className="menubar__toggle menubar__hidden"
            data-menu="hidden"
            onClick={() => onAction('hidden-menu')}
            title="See what is hidden, and hide or show folders and files"
            aria-haspopup="dialog"
          >
            {hiddenCount.toLocaleString('en')} hidden <span aria-hidden="true">▾</span>
          </button>
        )}
        <div className="menubar__group" aria-label="Canvas">
          <Toggle active={locked} onClick={() => onAction('toggle-lock')} icon={<LockIcon open={!locked} />} label={locked ? 'Locked' : 'Lock'} menu="lock"
            title={locked ? 'Unlock the canvas: things go back to where they were (Ctrl+Shift+K)' : 'Lock the canvas: the wheel scrolls what is under the pointer (Ctrl+Shift+K)'} />
          {locked && <Toggle onClick={() => onAction('arrange-view')} icon={<ArrangeIcon />} label="Arrange" menu="lock" title="Fill the view with what is in it, closing the gaps" />}
          {(locked || views.length > 0) && folderOpen && (
            <button type="button" className="menubar__toggle menubar__views" data-menu="lock" onClick={() => onAction('views-menu')} aria-haspopup="dialog"
              title="Saved views: save this one, or go to one (Alt+1 to Alt+9)">
              <ViewsIcon />
              <span className="menubar__label">Views{views.length > 0 ? ` ${views.length}` : ''}</span>
              <span aria-hidden="true">▾</span>
            </button>
          )}
        </div>
        <div className="menubar__group" aria-label="Project">
          <Toggle active={explorerOpen} onClick={() => onAction('toggle-explorer')} icon={<ExplorerIcon />} label="Explorer" menu="explorer" title="Show or hide the Explorer (Ctrl+B)" />
          <Toggle active={gitOpen} onClick={() => onAction('toggle-git')} icon={<GitIcon />} label="Git" menu="git" title="Show or hide Git (Ctrl+Shift+G)">
            {gitStatus && (
              <span className="menubar__branch">
                {gitStatus.branch ?? 'no branch'}
                {gitStatus.ahead > 0 && ` ↑${gitStatus.ahead}`}
                {gitStatus.behind > 0 && ` ↓${gitStatus.behind}`}
              </span>
            )}
          </Toggle>
        </div>
        {(claudeOn || terminalOn) && (
          <div className="menubar__group" aria-label="Run">
            {claudeOn && (
              <Toggle active={claudeOpen} onClick={() => onAction('toggle-claude')} icon={<ClaudeIcon />} label="Claude" menu="claude" title="Show or hide Claude Code (Ctrl+J)">
                <ClaudeStatus />
              </Toggle>
            )}
            {terminalOn && <Toggle active={terminalOpen} onClick={() => onAction('toggle-terminal')} icon={<TerminalIcon />} label="Terminal" menu="terminal" title="Show or hide terminals (Ctrl+T)" />}
          </div>
        )}
        {previewOn && <Toggle active={previewOpen} onClick={() => onAction('toggle-preview')} icon={<BrowserIcon />} label="Web" menu="preview" title="Show or hide the web window: your dev server and other sites (Ctrl+Shift+B)" />}
        <Toggle active={pluginsOpen} onClick={() => onAction('toggle-plugins')} icon={<PluginsIcon />} label="Plugins" menu="plugins" title="Show or hide Plugins (Ctrl+Shift+P)" />
      </div>
      <WindowControls />
    </div>
  )
}

function Toggle({ active = false, onClick, icon, label, title, children, menu }: { active?: boolean; onClick: () => void; icon: React.ReactNode; label: string; title: string; children?: React.ReactNode; menu?: string }) {
  return (
    <button type="button" className={`menubar__toggle${active ? ' is-active' : ''}`} onClick={onClick} title={title} aria-pressed={active} data-menu={menu}>
      {icon}
      <span className="menubar__label">{label}</span>
      {children}
    </button>
  )
}

function SliderRow({ label, hint, value, min, max, step, onChange }: Slider) {
  return (
    <label className="menubar__slider" title={hint}>
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output>{step < 1 ? `${Math.round(value * 100)}%` : value}</output>
    </label>
  )
}
