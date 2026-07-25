import { BrowserWindow, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { Invoke, Push } from '@shared/ipc/channels'
import { windowManager } from '../windows/WindowManager'

/**
 * Floating find panel (Swift: FindPanelController): one panel window shared by
 * every document window, relaying find/replace actions to the frontmost
 * document and results back.
 *
 * Routing (all four legs):
 *   panel   —Invoke.findExecute→       main —Push.findPerform→ frontmost document
 *   document—Invoke.findReportResult→  main —Push.findResult→  panel
 *   document—Invoke.findSetFieldString→main —Push.findFieldChanged→ panel
 *   panel   —Invoke.findSetFieldString→main —Push.findFieldChanged→ every document
 *
 * The last leg keeps each document window's mirror of the find/replace strings
 * current so the Find menu items (Find Next, Replace All, …) act on what the
 * panel shows, exactly as macOS's app-wide shared TextFinder does.
 *
 * The Multiple Replace panel (also a floating singleton `NSPanel` upstream)
 * rides the same routing; see `registerMultipleReplacePanelHandlers` below.
 */

/** the minimal window surface the router needs (kept structural for testing) */
export interface FindRouteTarget {
  isDestroyed(): boolean
  webContents: { send(channel: string, payload?: unknown): void }
}

/** Sends `payload` when the target exists and is alive; returns whether it was delivered. */
export function sendToWindow(
  target: FindRouteTarget | null | undefined,
  channel: string,
  payload?: unknown,
): boolean {
  if (!target || target.isDestroyed()) return false
  target.webContents.send(channel, payload)
  return true
}

/**
 * Where a `find:set-field-string` message goes: back to the panel when a
 * document window sent it (Use Selection for Find), out to every document
 * window when the panel sent it (the user typed in the find field).
 */
export function fieldStringTargets<T extends FindRouteTarget>(
  senderIsPanel: boolean,
  panel: T | null,
  documents: readonly T[],
): T[] {
  if (senderIsPanel) return [...documents]
  return panel ? [panel] : []
}

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

export function registerFindPanelHandlers(): void {
  ipcMain.handle(Invoke.findShowPanel, () => {
    const panel = windowManager.createFindPanelWindow()
    if (!panel || panel.isDestroyed()) return
    if (!panel.isVisible()) panel.show()
    panel.focus()
  })

  ipcMain.handle(Invoke.findHidePanel, () => {
    const panel = windowManager.findPanelWindow
    if (panel && !panel.isDestroyed()) panel.hide()
  })

  // the panel asks the frontmost document window to run a find action
  ipcMain.handle(Invoke.findExecute, (_event, payload) => {
    sendToWindow(windowManager.lastFocusedDocumentWindow, Push.findPerform, payload)
  })

  // a document window reports the outcome back to the panel
  ipcMain.handle(Invoke.findReportResult, (_event, payload) => {
    sendToWindow(windowManager.findPanelWindow, Push.findResult, payload)
  })

  ipcMain.handle(Invoke.findSetFieldString, (event, payload) => {
    const panel = windowManager.findPanelWindow
    const sender = senderWindow(event)
    const senderIsPanel = panel !== null && sender !== null && sender.id === panel.id
    for (const target of fieldStringTargets(
      senderIsPanel,
      panel,
      windowManager.getDocumentWindows(),
    )) {
      sendToWindow(target, Push.findFieldChanged, payload)
    }
  })

  registerMultipleReplacePanelHandlers()
}

/**
 * The Multiple Replace panel (Swift: `MultipleReplacePanelController`, a
 * singleton floating `NSPanel` like the find panel) uses the same routing:
 *
 *   panel —Invoke.multipleReplaceExecute→ main —Push.multipleReplacePerform→ frontmost document
 *
 * The document window runs the replacement against its own active editor and
 * shows the result HUD there, so nothing has to travel back.
 */
function registerMultipleReplacePanelHandlers(): void {
  ipcMain.handle(Invoke.multipleReplaceShowPanel, () => {
    const panel = windowManager.createPanelWindow('multipleReplace')
    if (!panel || panel.isDestroyed()) return
    if (!panel.isVisible()) panel.show()
    panel.focus()
  })

  ipcMain.handle(Invoke.multipleReplaceHidePanel, () => {
    const panel = windowManager.panelWindow('multipleReplace')
    if (panel && !panel.isDestroyed()) panel.hide()
  })

  ipcMain.handle(Invoke.multipleReplaceExecute, (_event, payload) => {
    sendToWindow(windowManager.lastFocusedDocumentWindow, Push.multipleReplacePerform, payload)
  })
}
