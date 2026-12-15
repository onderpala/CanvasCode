import { PLUGIN_LIST } from '../plugins/registry'
import { useApp } from '../store'
import { isOnDisk, saveFile } from '../workspace'
import type { Target } from '../canvas/visibility'
import type { AppAction } from './actions'
import type { ContextMenuGroups, ContextMenuItem } from './ContextMenu'
import type { ExplorerFile } from './Explorer'

/** What the menus can do to the board. */
export interface BoardOps {
  files: ExplorerFile[]
  hidden: ReadonlySet<string>
  hide: (targets: Target[]) => void
  show: (targets: Target[]) => void
  showOnly: (targets: Target[]) => void
  focusFile: (id: string) => void
  focusFolder: (path: string) => void
  run: (action: AppAction) => void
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

const relativePath = (file: ExplorerFile) =>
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
  const { unsaved } = useApp.getState()
  const modified = files.filter((f) => f.path in unsaved)
  return [
    [
      ...(many ? [] : [item('Zoom to File', () => ops.focusFile(file.id))]),
      hidden
        ? item(many ? `Show ${files.length} Files` : 'Show File', () => ops.show(targets))
        : item(many ? `Hide ${files.length} Files` : 'Hide File', () => ops.hide(targets), { shortcut: 'H' }),
      item(many ? 'Show Only These Files' : 'Show Only This File', () => ops.showOnly(targets)),
    ],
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
  ]
}

export function folderMenu(path: string, ops: BoardOps): ContextMenuGroups {
  const targets: Target[] = [{ kind: 'folder', path }]
  const inside = ops.files.filter(inFolder(path))
  const hidden = inside.filter((f) => ops.hidden.has(f.id)).length
  const [first] = inside
  const relative = withoutRoot(path)
  return [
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
    ],
    [
      item('Open Folder…', () => ops.run('open-folder'), { shortcut: 'Ctrl+O' }),
      ...(Object.keys(useApp.getState().unsaved).length > 0
        ? [item('Save All', () => ops.run('save-all'), { shortcut: 'Ctrl+Shift+S' })]
        : []),
    ],
  ]
}

/** For the bars and panels: what is shown in the window. */
export function panelsMenu(run: BoardOps['run']): ContextMenuGroups {
  const s = useApp.getState()
  const tab = (name: string) => s.sidePanelOpen && s.sidePanelTab === name
  const minimap = PLUGIN_LIST.find((p) => p.id === 'minimap')
  return [
    [
      item('Explorer', () => run('toggle-explorer'), { checked: s.explorerOpen, shortcut: 'Ctrl+B' }),
      item('AI Chat', () => run('toggle-chat'), { checked: tab('chat'), shortcut: 'Ctrl+J' }),
      item('Plugins', () => run('toggle-plugins'), { checked: tab('plugins'), shortcut: 'Ctrl+Shift+P' }),
      item('Stats HUD', () => run('toggle-stats'), { checked: s.showStats }),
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

export function messageMenu(message: string): ContextMenuItem[] {
  const selection = window.getSelection()?.toString() ?? ''
  return [
    ...(selection ? [item('Copy', () => copyText(selection), { shortcut: 'Ctrl+C' })] : []),
    item('Copy Message', () => copyText(message)),
  ]
}
