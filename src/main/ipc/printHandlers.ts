import { BrowserWindow, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Invoke } from '@shared/ipc/channels'

/**
 * Dedicated print pipeline (Swift: PrintTextView): the renderer builds a
 * static print document (line numbers, invisibles, theme colors, headers)
 * and main loads it into a hidden window whose contents go to the system
 * print dialog. The hidden window closes when printing resolves.
 */
export function registerPrintHandlers(): void {
  ipcMain.handle(Invoke.appPrintHtml, async (event, payload): Promise<boolean> => {
    const sender = BrowserWindow.fromWebContents((event as IpcMainInvokeEvent).sender)
    const { html, printBackground } = payload as { html: string; printBackground: boolean }

    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
      parent: sender ?? undefined,
    })

    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      return await new Promise<boolean>((resolve) => {
        win.webContents.print(
          { silent: false, printBackground },
          (success) => resolve(success),
        )
      })
    } catch {
      return false
    } finally {
      if (!win.isDestroyed()) win.destroy()
    }
  })
}
