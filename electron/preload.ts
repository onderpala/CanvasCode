import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { WorkspaceChanges } from './workspace'

contextBridge.exposeInMainWorld('canvas', {
  platform: process.platform,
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
