import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Invoke, type ClipboardWriteRequest, type WindowListItem } from '@shared/ipc/channels'
import { windowManager } from '../windows/WindowManager'
import { settingsService } from '../userdata/SettingsService'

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

  ipcMain.handle(Invoke.winList, (event): WindowListItem[] => {
    const current = senderWindow(event)
    return windowManager.getDocumentWindows().map((win) => ({
      id: win.id,
      title: win.getTitle() || 'Untitled',
      focused: current?.id === win.id,
    }))
  })

  ipcMain.handle(Invoke.winFocus, (_event, payload) => {
    const id = typeof payload === 'number' ? payload : (payload as { id?: unknown })?.id
    if (typeof id !== 'number') return
    BrowserWindow.fromId(id)?.focus()
  })

  ipcMain.handle(Invoke.appOpenSettings, () => {
    windowManager.createSettingsWindow()
  })

  ipcMain.handle(Invoke.appShowAbout, async (event) => {
    const win = senderWindow(event)
    const options = {
      type: 'info' as const,
      title: 'About CotEditor',
      message: 'CotEditor for Windows',
      detail: [
        `Version ${app.getVersion()}`,
        'Unofficial private Windows port of CotEditor.',
        'CotEditor source code is Apache-2.0. CotEditor image resources are CC BY-NC-ND 4.0.',
        'Original project: https://coteditor.com',
      ].join('\n\n'),
      buttons: ['OK'],
      noLink: true,
    }
    if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options)
    else await dialog.showMessageBox(options)
  })

  ipcMain.handle(Invoke.appShowMessage, async (event, payload) => {
    const win = senderWindow(event)
    const { message, detail } = payload as { message?: string; detail?: string }
    const options = {
      type: 'info' as const,
      message: message ?? 'CotEditor',
      detail,
      buttons: ['OK'],
      noLink: true,
    }
    if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options)
    else await dialog.showMessageBox(options)
  })

  ipcMain.handle(Invoke.appPageSetup, async (event) => {
    const win = senderWindow(event)
    const options = {
      type: 'info' as const,
      message: 'Page setup uses the Windows print dialog.',
      detail: 'Choose File > Print to select printer, paper, scale, and page options.',
      buttons: ['OK'],
      noLink: true,
    }
    if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options)
    else await dialog.showMessageBox(options)
  })

  ipcMain.handle(Invoke.appPrint, (event) => {
    const win = senderWindow(event)
    if (!win || win.isDestroyed()) return
    win.webContents.print({
      silent: false,
      printBackground: settingsService.get('printBackground'),
    })
  })

  ipcMain.handle(Invoke.clipboardReadText, () => clipboard.readText())

  ipcMain.handle(Invoke.clipboardWrite, (_event, payload) => {
    const request = payload as ClipboardWriteRequest
    if (!request || typeof request.text !== 'string') return false
    clipboard.write({
      text: request.text,
      html: typeof request.html === 'string' ? request.html : undefined,
    })
    return true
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
