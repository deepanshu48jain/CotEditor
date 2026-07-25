import { app, BrowserWindow, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import type {
  PrinterInfo,
  PrintLayout,
  PrintRenderResult,
  PrintSendRequest,
} from '@shared/ipc/channels'
import {
  listPrinters,
  releaseIdlePrintWindow,
  renderPreview,
  savePdf,
  sendToPrinter,
  sweepPrintTempFiles,
} from '../print/PrintService'

/**
 * IPC surface of the print panel (Swift: `PrintPanelAccessoryController` talking
 * to its `NSPrintOperation`). All four handlers resolve a falsy value rather
 * than rejecting: a print panel that throws across IPC leaves its UI stuck
 * mid-operation, and none of these failures are the renderer's to recover from.
 *
 * The work itself lives in `PrintService`, which owns the hidden render window
 * and the temp files.
 */
export function registerPrintHandlers(): void {
  ipcMain.handle(Invoke.printPrinters, async (): Promise<PrinterInfo[]> => listPrinters())

  ipcMain.handle(
    Invoke.printRender,
    async (event, payload): Promise<PrintRenderResult | null> => {
      const request = payload as { html?: string; layout?: PrintLayout } | undefined
      const win = senderWindow(event)
      if (!win || !request?.html || !request.layout) return null
      return renderPreview(win.id, request.html, request.layout)
    },
  )

  ipcMain.handle(Invoke.printSend, async (_event, payload): Promise<boolean> => {
    const request = payload as Partial<PrintSendRequest> | undefined
    if (!request?.html || !request.layout) return false
    return sendToPrinter({ ...request, html: request.html, layout: request.layout })
  })

  ipcMain.handle(Invoke.printSavePdf, async (event, payload): Promise<boolean> => {
    const request = payload as
      | { html?: string; layout?: PrintLayout; suggestedName?: string }
      | undefined
    if (!request?.html || !request.layout) return false
    return savePdf(senderWindow(event), {
      html: request.html,
      layout: request.layout,
      ...(request.suggestedName ? { suggestedName: request.suggestedName } : {}),
    })
  })

  // the render window is kept warm between previews, so it has to stand down
  // when the app's last real window goes: it is a window like any other as far
  // as `window-all-closed` is concerned
  app.on('browser-window-created', (_event, win) => {
    win.on('closed', () => releaseIdlePrintWindow())
  })

  // preview PDFs are per-window and swept when their window closes; this is the
  // backstop for a quit that skips those events
  app.on('will-quit', () => sweepPrintTempFiles())
}

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}
