import { contextBridge, ipcRenderer } from 'electron'

/** Typed IPC bridge exposed as `window.cot`. Channels are defined in src/shared/ipc/channels.ts. */
const api = {
  invoke: (channel: string, payload?: unknown): Promise<unknown> =>
    ipcRenderer.invoke(channel, payload),
  on: (channel: string, callback: (payload: unknown) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
}

export type CotBridge = typeof api

contextBridge.exposeInMainWorld('cot', api)
