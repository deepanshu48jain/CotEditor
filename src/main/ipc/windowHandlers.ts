import { BrowserWindow, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import { windowManager } from '../windows/WindowManager'

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

export function registerWindowHandlers(): void {
  ipcMain.handle(Invoke.winMinimize, (event) => {
    senderWindow(event)?.minimize()
  })

  ipcMain.handle(Invoke.winToggleMaximize, (event) => {
    const win = senderWindow(event)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })

  ipcMain.handle(Invoke.winClose, (event) => {
    senderWindow(event)?.close()
  })

  ipcMain.handle(Invoke.winDestroy, (event) => {
    const win = senderWindow(event)
    if (win) windowManager.destroyWindow(win)
  })

  ipcMain.handle(Invoke.winGetState, (event) => {
    const win = senderWindow(event)
    return win ? windowManager.getState(win) : null
  })

  ipcMain.handle(Invoke.winSetAppearance, (event, payload) => {
    const win = senderWindow(event)
    if (!win) return
    if (payload === 'system' || payload === 'light' || payload === 'dark') {
      windowManager.setAppearance(win, payload)
    }
  })

  ipcMain.handle(Invoke.winSetAlwaysOnTop, (event, payload) => {
    const win = senderWindow(event)
    if (win && typeof payload === 'boolean') windowManager.setAlwaysOnTop(win, payload)
  })

  ipcMain.handle(Invoke.winSetOpacity, (event, payload) => {
    const win = senderWindow(event)
    if (win && typeof payload === 'number' && Number.isFinite(payload)) {
      windowManager.setOpacity(win, payload)
    }
  })

  ipcMain.handle(Invoke.winToggleFullscreen, (event) => {
    const win = senderWindow(event)
    if (win) win.setFullScreen(!win.isFullScreen())
  })

  ipcMain.handle(Invoke.winNew, () => {
    windowManager.createDocumentWindow()
  })

  ipcMain.handle(Invoke.shellOpenExternal, async (_event, payload) => {
    if (typeof payload !== 'string') return
    let url: URL
    try {
      url = new URL(payload)
    } catch {
      return
    }
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      await shell.openExternal(url.href)
    }
  })
}
