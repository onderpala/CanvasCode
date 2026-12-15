import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

export interface LoadedFile {
  path: string
  name: string
  language: string
  content: string
}

contextBridge.exposeInMainWorld('canvas', {
  openFolder: (): Promise<LoadedFile[]> => ipcRenderer.invoke('canvas:openFolder'),
  onMenuAction: (callback: (action: string) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, action: string) => callback(action)
    ipcRenderer.on('menu:action', listener)
    return () => {
      ipcRenderer.removeListener('menu:action', listener)
    }
  },
})
