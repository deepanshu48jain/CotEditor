import { app, BrowserWindow, clipboard, dialog, ipcMain, screen, shell } from 'electron'
import type { IpcMainInvokeEvent, Rectangle } from 'electron'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  Invoke,
  type ClipboardWriteRequest,
  type PendingOpenEntry,
  type WindowListItem,
} from '@shared/ipc/channels'
import { windowManager } from '../windows/WindowManager'

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

/** the message-box styles a renderer may ask for (Electron's `type` values) */
type MessageBoxType = 'none' | 'info' | 'error' | 'question' | 'warning'
const MESSAGE_BOX_TYPES = new Set<MessageBoxType>(['none', 'info', 'error', 'question', 'warning'])

export function registerWindowHandlers(): void {
  ipcMain.handle(Invoke.winMinimize, (event) => {
    senderWindow(event)?.minimize()
  })

  // pre-zoom bounds per window id (the green traffic light's restore target)
  const zoomMemory = new Map<number, Rectangle>()
  const zoomCleanupHooked = new WeakSet<BrowserWindow>()

  ipcMain.handle(Invoke.winToggleMaximize, (event) => {
    const win = senderWindow(event)
    if (!win) return
    // Our frameless transparent window doesn't reliably report isMaximized()
    // on Windows, so the green button zooms by bounds instead (macOS zoom
    // semantics): fill the work area, click again to restore the prior frame.
    const bounds = win.getBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    const near = (a: number, b: number) => Math.abs(a - b) <= 2
    const isZoomed =
      near(bounds.x, area.x) &&
      near(bounds.y, area.y) &&
      near(bounds.width, area.width) &&
      near(bounds.height, area.height)

    // The zoom-restore check runs FIRST: Electron can report a frameless
    // window that exactly covers the screen as "fullscreen", and
    // setFullScreen(false) would then restore to bogus (minimum) bounds.
    if (isZoomed && zoomMemory.has(win.id)) {
      const prior = zoomMemory.get(win.id)!
      zoomMemory.delete(win.id)
      win.setBounds(prior)
      return
    }
    // leaving real fullscreen (F11) mirrors macOS's green-button behavior
    if (win.isFullScreen()) {
      win.setFullScreen(false)
      return
    }
    if (win.isMaximized()) {
      win.unmaximize()
      return
    }
    if (isZoomed) {
      // zoomed with no memory (e.g. restored session): fall back to the
      // default window size, centered on the current display
      const width = 700
      const height = 620
      win.setBounds({
        width,
        height,
        x: area.x + Math.round((area.width - width) / 2),
        y: area.y + Math.round((area.height - height) / 2),
      })
      return
    }
    const id = win.id
    zoomMemory.set(id, bounds)
    if (!zoomCleanupHooked.has(win)) {
      zoomCleanupHooked.add(win)
      win.once('closed', () => zoomMemory.delete(id))
    }
    win.setBounds(area)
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

  // what a freshly created window was asked to open: bare paths, or entries
  // carrying a detached tab's unsaved text / a read-only open
  ipcMain.handle(Invoke.winPendingOpenPaths, (event): PendingOpenEntry[] => {
    const win = senderWindow(event)
    return win ? windowManager.takePendingOpen(win.id) : []
  })

  // `noDocumentOnLaunchOption: none`: the window boots with no scratch document
  ipcMain.handle(Invoke.winPendingSuppressUntitled, (event): boolean => {
    const win = senderWindow(event)
    return win ? windowManager.takePendingSuppressUntitled(win.id) : false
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

  ipcMain.handle(Invoke.appOpenSettings, (_event, payload) => {
    const pane = (payload as { pane?: string } | undefined)?.pane
    windowManager.createSettingsWindow(pane)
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
    const { message, detail, type } = payload as {
      message?: string
      detail?: string
      type?: MessageBoxType
    }
    const options = {
      // callers that report a failure (folder file operations, say) send
      // 'warning' or 'error' and must not render as a friendly info sheet
      type: type !== undefined && MESSAGE_BOX_TYPES.has(type) ? type : ('info' as const),
      message: message ?? 'CotEditor',
      detail,
      buttons: ['OK'],
      noLink: true,
    }
    if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options)
    else await dialog.showMessageBox(options)
  })

  ipcMain.handle(Invoke.appBeep, () => {
    shell.beep()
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

  /**
   * Hand a link to the OS. Web links go to the default browser; a `file:` URL
   * (the folder preview pane's "Open with Default App") is resolved to a real
   * path and handed to `shell.openPath`, which launches the registered handler
   * without ever building a shell command line. Anything else — `javascript:`,
   * `ms-msdt:`, custom protocols — is dropped, and a path that does not exist
   * is dropped too, so the renderer can never point this at a made-up target.
   */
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
      return
    }
    if (url.protocol === 'file:') {
      let path: string
      try {
        path = fileURLToPath(url)
      } catch {
        return
      }
      if (!existsSync(path)) return
      await shell.openPath(path)
    }
  })
}
