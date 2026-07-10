import { contextBridge, ipcRenderer, webUtils } from 'electron'

/** Typed IPC bridge exposed as `window.cot`. Channels are defined in src/shared/ipc/channels.ts. */
const api = {
  invoke: (channel: string, payload?: unknown): Promise<unknown> =>
    ipcRenderer.invoke(channel, payload),
  on: (channel: string, callback: (payload: unknown) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  /** absolute filesystem path of a dropped File (File.path was removed from Chromium) */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
}

export type CotBridge = typeof api

contextBridge.exposeInMainWorld('cot', api)
