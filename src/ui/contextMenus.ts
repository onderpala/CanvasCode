import { PLUGIN_LIST } from '../plugins/registry'
import { useApp } from '../store'
import type { Side } from '../screen/placement'
import { keepChanges, useChanges } from '../changes/changes'
import { undoChanges } from '../changes/ChangesPanel'
import { claudeTerminal, stopClaude, useClaude } from '../claude/session'
import type { Panel } from '../panels/panels'
import { runCommand } from '../plugins/host'
import { commandsFor } from '../plugins/plugins'
import { activeTab } from '../browser/browser'
import { inspectInPane, openSignIns, openWebDevTools, type PageClick } from '../browser/WebWindow'
import { terminalView } from '../terminal/terminals'
import { isOnDisk, saveFile } from '../workspace'
import type { Target } from '../canvas/visibility'
import type { Entry } from '../workspace'
import type { AppAction } from './actions'
import type { ContextMenuGroups, ContextMenuItem } from './ContextMenu'
import type { ExplorerFile } from './Explorer'

/** What the menus can do to the board. */
export interface BoardOps {
  files: ExplorerFile[]
  hidden: ReadonlySet<string>
  /** Files in a window attached to the screen, with the side they are docked on. */
  attached: ReadonlyMap<string, Side | null>
  attach: (id: string) => void
  detach: (id: string) => void
  dock: (id: string, side: Side | null) => void
  hide: (targets: Target[]) => void
  show: (targets: Target[]) => void
  showOnly: (targets: Target[]) => void
  focusFile: (id: string) => void
  focusFolder: (path: string) => void
  /** Compare a changed file with how it was. */
  review: (path: string) => void
  run: (action: AppAction) => void
  /** Making, renaming and deleting; null on the sample board. */
  disk: {
    create: (kind: 'file' | 'folder', parent: string) => void
    rename: (entry: Entry) => void
    remove: (entries: Entry[]) => void
  } | null
}

export type TextCommand = 'cut' | 'copy' | 'paste' | 'selectAll'

const FILE_MANAGER =
  { win32: 'File Explorer', darwin: 'Finder' }[window.canvas?.platform ?? ''] ?? 'File Manager'

const item = (label: string, run: () => void, rest: Partial<ContextMenuItem> = {}): ContextMenuItem => ({
  label,
  run,
  ...rest,
})

function copyText(text: string): void {
  navigator.clipboard
    .writeText(text)
    .catch(() => useApp.getState().notify('Could not copy to the clipboard.'))
}

const withoutRoot = (path: string) => path.split('/').slice(1).join('/')

export const relativePath = (file: ExplorerFile) =>
  [withoutRoot(file.folder), file.path.split(/[\\/]/).pop()].filter(Boolean).join('/')

/** Full path of a folder, worked out from a file somewhere inside it. */
function folderPath(folder: string, file: ExplorerFile): string {
  const up = file.folder.split('/').length - folder.split('/').length + 1
  return file.path.split(/(?=[\\/])/).slice(0, -up).join('')
}

const inFolder = (path: string) => (file: ExplorerFile) =>
  file.folder === path || file.folder.startsWith(`${path}/`)

export function filesMenu(files: ExplorerFile[], ops: BoardOps): ContextMenuGroups {
  const targets = files.map((file): Target => ({ kind: 'file', file }))
  const [file] = files
  const many = files.length > 1
  const hidden = files.every((f) => ops.hidden.has(f.id))
  if (!many && ops.attached.has(file.id)) return [attachedItems(file, ops), ...fileItems(files, ops)]
  return [
    [
      ...(many ? [] : [item('Zoom to File', () => ops.focusFile(file.id))]),
      hidden
        ? item(many ? `Show ${files.length} Files` : 'Show File', () => ops.show(targets))
        : item(many ? `Hide ${files.length} Files` : 'Hide File', () => ops.hide(targets), { shortcut: 'H' }),
      item(many ? 'Show Only These Files' : 'Show Only This File', () => ops.showOnly(targets)),
    ],
    many ? [] : [item('Attach to Screen', () => ops.attach(file.id), { shortcut: 'A' })],
    ...fileItems(files, ops),
  ]
}

function fontItem(files: ExplorerFile[]): ContextMenuItem {
  const { fontSize, fontSizes, setFontSizes } = useApp.getState()
  const paths = files.map((f) => f.path)
  return item('Font size', () => setFontSizes(paths, null), {
    slider: {
      value: fontSizes[paths[0]] ?? fontSize,
      onChange: (size) => setFontSizes(paths, size),
      reset: paths.some((path) => path in fontSizes) ? 'default' : null,
    },
  })
}

function attachedItems(file: ExplorerFile, ops: BoardOps): ContextMenuItem[] {
  const side = ops.attached.get(file.id)
  return [
    item('Return to Canvas', () => ops.detach(file.id)),
    ...dockItems(side ?? null, ops, file.id),
  ]
}

/** What can be done with files wherever they are shown. */
function fileItems(files: ExplorerFile[], ops: BoardOps): ContextMenuGroups {
  const [file] = files
  const many = files.length > 1
  const { unsaved } = useApp.getState()
  const modified = files.filter((f) => f.path in unsaved)
  const { byPath, since } = useChanges.getState()
  const changed = files.map((f) => f.path).filter((path) => path in byPath)
  return [
    [fontItem(files)],
    commandsFor(files.map((f) => f.name)).map((c) => item(c.title, () => runCommand(c.frame, c.id, files.map(relativePath)))),
    changed.length > 0
      ? [item('Review Changes', () => ops.review(changed[0])), ...(since === 'open' ? [item('Keep Changes', () => keepChanges(changed))] : []), item('Undo Changes…', () => void undoChanges(changed))]
      : [],
    modified.length > 0
      ? [item('Save', () => void (async () => {
          for (const { path } of modified) if (!(await saveFile(path))) return
        })())]
      : [],
    [
      item(many ? 'Copy Paths' : 'Copy Path', () => copyText(files.map((f) => f.path).join('\n'))),
      item(many ? 'Copy Relative Paths' : 'Copy Relative Path', () =>
        copyText(files.map(relativePath).join('\n')),
      ),
      ...(!many && isOnDisk(file.path)
        ? [item(`Show in ${FILE_MANAGER}`, () => void window.canvas?.reveal({ path: file.path }))]
        : []),
    ],
    ops.disk
      ? [
          ...(many ? [] : [item('Rename…', () => ops.disk!.rename({ path: file.path }), { shortcut: 'F2' })]),
          item(many ? `Delete ${files.length} Files…` : 'Delete…', () => ops.disk!.remove(files.map(({ path }) => ({ path }))), { shortcut: 'Del' }),
        ]
      : [],
  ]
}

export function folderMenu(path: string, ops: BoardOps): ContextMenuGroups {
  const targets: Target[] = [{ kind: 'folder', path }]
  const inside = ops.files.filter(inFolder(path))
  const hidden = inside.filter((f) => ops.hidden.has(f.id)).length
  const [first] = inside
  const relative = withoutRoot(path)
  const { disk } = ops
  const create = disk
    ? [item('New File…', () => disk.create('file', path)), item('New Folder…', () => disk.create('folder', path))]
    : []
  const change = disk && relative
    ? [item('Rename…', () => disk.rename({ folder: path }), { shortcut: 'F2' }), item('Delete…', () => disk.remove([{ folder: path }]), { shortcut: 'Del' })]
    : []
  // Nothing on the canvas to act on.
  if (!first) {
    const open = disk ? [item(`Open in ${FILE_MANAGER}`, () => void window.canvas?.reveal({ folder: path }))] : []
    return [create, open, change]
  }
  return [
    create,
    [
      item('Zoom to Folder', () => ops.focusFolder(path)),
      ...(hidden < inside.length
        ? [item('Hide Folder', () => ops.hide(targets))]
        : []),
      ...(hidden > 0
        ? [
            item(
              hidden === inside.length ? 'Show Folder' : `Show Hidden Files Inside (${hidden.toLocaleString('en')})`,
              () => ops.show(targets),
            ),
          ]
        : []),
      item('Show Only This Folder', () => ops.showOnly(targets)),
    ],
    first
      ? [
          item('Copy Path', () => copyText(folderPath(path, first))),
          ...(relative ? [item('Copy Relative Path', () => copyText(relative))] : []),
          ...(isOnDisk(first.path)
            ? [item(`Open in ${FILE_MANAGER}`, () => void window.canvas?.reveal({ folder: path }))]
            : []),
        ]
      : [],
    change,
  ]
}

export function boardMenu(ops: BoardOps): ContextMenuGroups {
  return [
    ops.hidden.size > 0
      ? [
          item(`Show All Hidden Files (${ops.hidden.size.toLocaleString('en')})`, () => ops.run('show-hidden'), {
            shortcut: 'Shift+H',
          }),
        ]
      : [],
    [
      item('Fit View', () => ops.run('fit-view'), { shortcut: 'F' }),
      item('Tidy Up Board', () => ops.run('tidy')),
      ...(useApp.getState().plugins['auto-ignore'] ? [item('Ignored Files…', () => ops.run('ignored-files'))] : []),
    ],
    [
      item('Open Folder…', () => ops.run('open-folder'), { shortcut: 'Ctrl+O' }),
      item('Open from GitHub…', () => ops.run('open-github')),
      ...(Object.keys(useApp.getState().unsaved).length > 0
        ? [item('Save All', () => ops.run('save-all'), { shortcut: 'Ctrl+Shift+S' })]
        : []),
    ],
  ]
}

export const dockItems = (side: Side | null, ops: Pick<BoardOps, 'dock'>, id: string): ContextMenuItem[] => [
  ...(side !== 'left' ? [item('Dock Left', () => ops.dock(id, 'left'))] : []),
  ...(side !== 'right' ? [item('Dock Right', () => ops.dock(id, 'right'))] : []),
  ...(side ? [item('Float', () => ops.dock(id, null))] : []),
]

/** For the window comparing a changed file. */
export const reviewMenu = (side: Side | null, ops: BoardOps, id: string): ContextMenuGroups => [
  textMenu(),
  dockItems(side, ops, id),
]

export interface PanelOps extends BoardOps {
  toCanvas: (id: string) => void
  toScreen: (id: string) => void
  /** Move a window on the canvas into the view. */
  bringHere: (id: string) => void
  /** Show a window: on the canvas, the view goes to it. */
  goTo: (id: string) => void
  close: (id: string) => void
}

/** For Claude Code, a terminal or the web preview. */
export function panelMenu(panel: Panel, ops: PanelOps): ContextMenuGroups {
  const { id, kind } = panel
  const terminal = kind === 'claude' ? claudeTerminal() : kind === 'terminal' ? terminalView(panel.number!) : undefined
  const { url } = activeTab()
  return [
    terminal
      ? [
          ...(terminal.hasSelection() ? [item('Copy', () => terminal.copy(), { shortcut: 'Ctrl+C' })] : []),
          item('Paste', () => void terminal.paste(), { shortcut: 'Ctrl+V' }),
        ]
      : [],
    kind === 'preview'
      ? [
          ...(url ? [item('Open in Your Browser', () => window.canvas?.openOutside(url)), item('Copy Address', () => copyText(url))] : []),
          item('DevTools', () => openWebDevTools(), { disabled: !url }),
          item('Sign-ins from Another Browser…', openSignIns),
        ]
      : [],
    panel.onCanvas
      ? [
          item('Bring Into View', () => ops.bringHere(id)),
          ...(useApp.getState().canvasLocked ? [] : [item('Go to It', () => ops.goTo(id))]),
          item('Attach to Screen', () => ops.toScreen(id)),
        ]
      : [item('Move to Canvas', () => ops.toCanvas(id)), ...dockItems(panel.placement.dock, ops, id)],
    [
      ...(kind === 'terminal' ? [item('New Terminal', () => ops.run('new-terminal'), { shortcut: 'Ctrl+Shift+T' })] : []),
      item(kind === 'terminal' ? 'Close Terminal' : `Hide ${panel.title}`, () => ops.close(id)),
      ...(kind === 'claude' && useClaude.getState().status === 'running' ? [item('Start Over', stopClaude)] : []),
    ],
  ]
}

/** For the page in the web preview, at the place of the click. */
export function pageMenu({ view, params }: PageClick): ContextMenuGroups {
  const { linkURL, selectionText, isEditable, x, y } = params
  const isWeb = /^https?:/i.test(linkURL)
  return [
    isWeb ? [item('Open Link in Browser', () => window.canvas?.openOutside(linkURL)), item('Copy Link', () => copyText(linkURL))] : [],
    isEditable
      ? [item('Cut', () => view.cut()), item('Copy', () => view.copy()), item('Paste', () => view.paste()), item('Select All', () => view.selectAll())]
      : selectionText
        ? [item('Copy', () => view.copy())]
        : [],
    [
      item('Back', () => view.goBack(), { disabled: !view.canGoBack() }),
      item('Forward', () => view.goForward(), { disabled: !view.canGoForward() }),
      item('Reload', () => view.reload(), { shortcut: 'Ctrl+R' }),
    ],
    [item('Inspect Here in DevTools', () => inspectInPane(view, x, y))],
  ]
}

/** For the bars and panels: what is shown in the window. */
export function panelsMenu(run: BoardOps['run']): ContextMenuGroups {
  const s = useApp.getState()
  const minimap = PLUGIN_LIST.find((p) => p.id === 'minimap')
  return [
    [
      item('Explorer', () => run('toggle-explorer'), { checked: s.explorerOpen, shortcut: 'Ctrl+B' }),
      item('Plugins', () => run('toggle-plugins'), { checked: s.pluginsOpen, shortcut: 'Ctrl+Shift+P' }),
      item('Performance Stats', () => run('toggle-stats'), { checked: s.showStats }),
      ...(minimap
        ? [item(minimap.name, () => run('plugin:minimap'), { checked: !!s.plugins.minimap })]
        : []),
    ],
    [
      item('Light Theme', () => run('toggle-theme'), {
        checked: s.theme === 'light',
        shortcut: 'Ctrl+Shift+L',
      }),
    ],
  ]
}

/** For text fields and live editors; acts on whatever has focus. */
export function textMenu(): ContextMenuItem[] {
  const command = (name: TextCommand) => () => {
    if (window.canvas) window.canvas.editText(name)
    else document.execCommand(name)
  }
  return [
    item('Cut', command('cut'), { shortcut: 'Ctrl+X' }),
    item('Copy', command('copy'), { shortcut: 'Ctrl+C' }),
    item('Paste', command('paste'), { shortcut: 'Ctrl+V' }),
    item('Select All', command('selectAll'), { shortcut: 'Ctrl+A' }),
  ]
}
