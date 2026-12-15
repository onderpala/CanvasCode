import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

export interface LoadedFile {
  path: string
  folder: string
  name: string
  language: string
  content: string
}

contextBridge.exposeInMainWorld('canvas', {
  platform: process.platform,
  openFolder: (): Promise<LoadedFile[]> => ipcRenderer.invoke('canvas:openFolder'),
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
