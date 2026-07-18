import { BrowserWindow, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Invoke } from '@shared/ipc/channels'

/**
 * Dedicated print pipeline (Swift: PrintTextView): the renderer builds a
 * static print document (line numbers, invisibles, theme colors, headers)
 * and main loads it into a preview window that prints itself.
 *
 * Two Windows constraints shape this: the print dialog never presents for a
 * hidden owner window, so the window MUST be visible (it doubles as a print
 * preview, which macOS shows in its print sheet anyway); and
 * webContents.print() fails outright with "Invalid printer settings" on
 * machines without a default printer, so the dialog is opened via the
 * in-page window.print() path, which works regardless. Backgrounds are
 * handled by print-color-adjust CSS baked into the document. afterprint
 * fires on both print and cancel; the preview closes then.
 */
export function registerPrintHandlers(): void {
  ipcMain.handle(Invoke.appPrintHtml, async (event, payload): Promise<boolean> => {
    const sender = BrowserWindow.fromWebContents((event as IpcMainInvokeEvent).sender)
    const { html } = payload as { html: string }

    const win = new BrowserWindow({
      show: false,
      width: 700,
      height: 880,
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
      parent: sender ?? undefined,
    })

    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      win.show()
      return await Promise.race([
        win.webContents.executeJavaScript(
          `new Promise((resolve) => {
            window.addEventListener('afterprint', () => resolve(true), { once: true })
            window.print()
          })`,
          true,
        ) as Promise<boolean>,
        // manual close of the preview cancels the whole flow
        new Promise<boolean>((resolve) => win.once('closed', () => resolve(false))),
      ])
    } catch {
      return false
    } finally {
      if (!win.isDestroyed()) win.destroy()
    }
  })
}
