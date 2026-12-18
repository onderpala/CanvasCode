import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { WorkspaceChanges } from './workspace'

const listen = (channel: string) => (callback: (value: unknown) => void): (() => void) => {
  const listener = (_event: IpcRendererEvent, value: unknown) => callback(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld('canvas', {
  platform: process.platform,
  systemVersion: process.getSystemVersion(),
  openFolder: () => ipcRenderer.invoke('workspace:open'),
  closeFolder: () => ipcRenderer.invoke('workspace:close'),
  saveFile: (file: { path: string; content: string; mtimeMs: number }) =>
    ipcRenderer.invoke('workspace:save', file),
  reportUnsaved: (count: number): void => ipcRenderer.send('workspace:unsaved', count),
  onWorkspaceChanges: (callback: (changes: WorkspaceChanges) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, changes: WorkspaceChanges) => callback(changes)
    ipcRenderer.on('workspace:changes', listener)
    return () => {
      ipcRenderer.removeListener('workspace:changes', listener)
    }
  },
  restoreFiles: (changes: Array<{ path: string; content: string | null; mtimeMs: number | null }>) =>
    ipcRenderer.invoke('workspace:restore', changes),
  /** Keep how the canvas is, in the opened folder. `wait` until it is done when the page is about to go. */
  saveSession: (root: string, text: string, wait: boolean): void => {
    if (wait) ipcRenderer.sendSync('workspace:session', root, text)
    else ipcRenderer.send('workspace:session', root, text)
  },
  sync: () => ipcRenderer.invoke('sync:run'),
  browser: {
    signInSources: () => ipcRenderer.invoke('browser:sign-in-sources'),
    importSignIns: (id: string) => ipcRenderer.invoke('browser:import-sign-ins', id),
    clear: () => ipcRenderer.invoke('browser:clear'),
    devtools: (pageId: number, hostId: number | null) => ipcRenderer.invoke('browser:devtools', pageId, hostId),
    inspect: (pageId: number, x: number, y: number) => ipcRenderer.invoke('browser:inspect', pageId, x, y),
    onOpen: listen('browser:open'),
  },
  files: {
    newFolder: (parent: string, name: string) => ipcRenderer.invoke('files:new-folder', parent, name),
    newFile: (parent: string, name: string) => ipcRenderer.invoke('files:new-file', parent, name),
    rename: (entry: { path: string } | { folder: string }, name: string) => ipcRenderer.invoke('files:rename', entry, name),
    delete: (entries: Array<{ path: string } | { folder: string }>) => ipcRenderer.invoke('files:delete', entries),
  },
  git: {
    status: () => ipcRenderer.invoke('git:status'),
    /** Text of files in the last commit. */
    committed: (paths: string[]) => ipcRenderer.invoke('git:committed', paths),
    branches: () => ipcRenderer.invoke('git:branches'),
    switchTo: (branch: string, create: boolean) => ipcRenderer.invoke('git:switch', branch, create),
    fetch: () => ipcRenderer.invoke('git:fetch'),
    pull: () => ipcRenderer.invoke('git:pull'),
    push: () => ipcRenderer.invoke('git:push'),
    commit: (files: string[], message: string) => ipcRenderer.invoke('git:commit', files, message),
    suggest: (files: string[]) => ipcRenderer.invoke('git:suggest', files),
    init: () => ipcRenderer.invoke('git:init'),
    publish: (name: string, isPrivate: boolean) => ipcRenderer.invoke('git:publish', name, isPrivate),
    onChanged: listen('git:changed'),
  },
  github: {
    state: () => ipcRenderer.invoke('github:state'),
    signIn: (): void => ipcRenderer.send('github:sign-in'),
    cancel: (): void => ipcRenderer.send('github:cancel'),
    useGh: (): void => ipcRenderer.send('github:use-gh'),
    signOut: (): void => ipcRenderer.send('github:sign-out'),
    repos: () => ipcRenderer.invoke('github:repos'),
    clone: (url: string) => ipcRenderer.invoke('github:clone', url),
    onState: listen('github:state'),
    onProgress: listen('github:progress'),
  },
  claude: {
    start: (options: { cols: number; rows: number; resume: boolean }) => ipcRenderer.invoke('claude:start', options),
    write: (data: string): void => ipcRenderer.send('claude:write', data),
    resize: (cols: number, rows: number): void => ipcRenderer.send('claude:resize', cols, rows),
    stop: (): void => ipcRenderer.send('claude:stop'),
    /** What to tell Claude about the board with the next message. */
    setBoard: (board: { selected: string[]; unsaved: string[]; element: string | null }): void => ipcRenderer.send('claude:board', board),
    setFocused: (focused: boolean): void => ipcRenderer.send('claude:focus', focused),
    onEvent: (callback: (event: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, event: unknown) => callback(event)
      ipcRenderer.on('claude:event', listener)
      return () => {
        ipcRenderer.removeListener('claude:event', listener)
      }
    },
  },
  terminal: {
    /** Null when it started, else what went wrong. */
    start: (options: { id: number; cols: number; rows: number; plugin?: string }) => ipcRenderer.invoke('terminal:start', options),
    write: (id: number, data: string): void => ipcRenderer.send('terminal:write', id, data),
    drawn: (id: number, length: number): void => ipcRenderer.send('terminal:drawn', id, length),
    resize: (id: number, cols: number, rows: number): void => ipcRenderer.send('terminal:resize', id, cols, rows),
    stop: (id: number) => ipcRenderer.invoke('terminal:stop', id),
    onEvent: listen('terminal:event'),
  },
  plugins: {
    list: () => ipcRenderer.invoke('plugins:list'),
    create: (name: string, request: string) => ipcRenderer.invoke('plugins:create', name, request),
    addExample: (id: string) => ipcRenderer.invoke('plugins:add-example', id),
    install: (address: string) => ipcRenderer.invoke('plugins:install', address),
    installFolder: () => ipcRenderer.invoke('plugins:install-folder'),
    update: (id: string) => ipcRenderer.invoke('plugins:update', id),
    remove: (id: string) => ipcRenderer.invoke('plugins:remove', id),
    reveal: (id: string | null) => ipcRenderer.invoke('plugins:reveal', id),
    open: (id: string) => ipcRenderer.invoke('plugins:open', id),
    log: (id: string, line: string): void => ipcRenderer.send('plugins:log', id, line),
    onChanged: listen('plugins:changed'),
    onProgress: listen('plugins:progress'),
  },
  askIgnore: (names: string[]) => ipcRenderer.invoke('ignore:ask', names),
  openOutside: (url: string): void => ipcRenderer.send('preview:open-outside', url),
  /** Show a file, or open a folder, in the system's file manager. */
  reveal: (target: { path: string } | { folder: string }): Promise<void> =>
    ipcRenderer.invoke('workspace:reveal', target),
  editText: (command: 'cut' | 'copy' | 'paste' | 'selectAll'): void =>
    ipcRenderer.send('text:command', command),
  windowControl: (action: 'minimize' | 'toggle-maximize' | 'close'): void =>
    ipcRenderer.send('window:control', action),
  onMaximizedChange: (callback: (maximized: boolean) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, maximized: boolean) => callback(maximized)
    ipcRenderer.on('window:maximized', listener)
    return () => {
      ipcRenderer.removeListener('window:maximized', listener)
    }
  },
  onMenuAction: (callback: (action: string) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, action: string) => callback(action)
    ipcRenderer.on('menu:action', listener)
    return () => {
      ipcRenderer.removeListener('menu:action', listener)
    }
  },
})
