import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { basename } from 'node:path'
import { Invoke } from '@shared/ipc/channels'
import type { EncodingLossyCheckRequest } from '@shared/ipc/channels'
import {
  LINE_ENDING_CHARS,
  type DocumentOpenResult,
  type DocumentSaveRequest,
  type LineEnding,
} from '@shared/documents/types'
import { DocumentOpenError, documentStore } from '../documents/DocumentStore'
import { recentFiles } from '../documents/RecentFiles'

export type CloseConfirmation = 'save' | 'cancel' | 'discard'

const LINE_ENDINGS = new Set(Object.keys(LINE_ENDING_CHARS))

const OPEN_FILTERS = [
  { name: 'All Files', extensions: ['*'] },
  { name: 'Text Files', extensions: ['txt'] },
]

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`
}

/** opens a path, turning the too-large/binary guards into an Open Anyway alert */
async function openGuarded(win: BrowserWindow, path: string): Promise<DocumentOpenResult | null> {
  try {
    return await documentStore.openPath(win.id, path)
  } catch (error) {
    if (!(error instanceof DocumentOpenError)) throw error
    const name = basename(path)
    const { message, detail } =
      error.code === 'tooLarge'
        ? {
            message: `“${name}” is a very large file (${formatSize(error.size ?? 0)}).`,
            detail:
              'Opening such a large file may make CotEditor slow or unresponsive. Do you really want to open the file?',
          }
        : {
            message: `“${name}” does not appear to be a text file.`,
            detail: 'The file may be binary data. Do you really want to open the file?',
          }
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message,
      detail,
      buttons: ['Cancel', 'Open Anyway'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    if (response !== 1) return null
    return documentStore.openPath(win.id, path, { force: true })
  }
}

export function registerDocumentHandlers(): void {
  ipcMain.handle(Invoke.docNew, (event) => {
    const win = senderWindow(event)
    return win ? documentStore.newUntitled(win.id) : null
  })

  ipcMain.handle(Invoke.docOpenDialog, async (event): Promise<DocumentOpenResult[]> => {
    const win = senderWindow(event)
    if (!win) return []
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: OPEN_FILTERS,
    })
    if (canceled) return []
    const results: DocumentOpenResult[] = []
    for (const path of filePaths) {
      const result = await openGuarded(win, path)
      if (result) results.push(result)
    }
    return results
  })

  ipcMain.handle(Invoke.docOpenPath, async (event, payload): Promise<DocumentOpenResult | null> => {
    const win = senderWindow(event)
    if (!win) return null
    const { path } = payload as { path: string }
    return openGuarded(win, path)
  })

  ipcMain.handle(Invoke.docSave, (_event, payload) =>
    documentStore.save(payload as DocumentSaveRequest),
  )

  ipcMain.handle(Invoke.docClose, (_event, payload) => {
    documentStore.close((payload as { docId: string }).docId)
  })

  ipcMain.handle(Invoke.docSetDirty, (_event, payload) => {
    const { docId, dirty } = payload as { docId: string; dirty: boolean }
    documentStore.setDirty(docId, dirty)
  })

  ipcMain.handle(Invoke.docSetLineEnding, (_event, payload) => {
    const { docId, lineEnding } = payload as { docId: string; lineEnding: LineEnding }
    if (LINE_ENDINGS.has(lineEnding)) documentStore.setLineEnding(docId, lineEnding)
  })

  ipcMain.handle(Invoke.docRevert, (_event, payload) =>
    documentStore.revert((payload as { docId: string }).docId),
  )

  // external-change "Update": re-read from disk (same as revert, no confirmation)
  ipcMain.handle(Invoke.docReloadFromDisk, (_event, payload) =>
    documentStore.revert((payload as { docId: string }).docId),
  )

  // Warnings inspector: open/save-time inconsistent line endings + incompatible chars
  ipcMain.handle(Invoke.docWarnings, (_event, payload) =>
    documentStore.getWarnings((payload as { docId: string }).docId),
  )

  // live incompatible-character scan of the current buffer against a target encoding
  ipcMain.handle(Invoke.encodingLossyCheck, (_event, payload) => {
    const { text, encoding } = payload as EncodingLossyCheckRequest
    return documentStore.incompatibleCharacters(text, encoding)
  })

  ipcMain.handle(Invoke.docRecents, (): string[] => recentFiles.list())

  ipcMain.handle(Invoke.docClearRecents, () => {
    recentFiles.clear()
    app.clearRecentDocuments()
  })

  ipcMain.handle(Invoke.docShowInExplorer, (_event, payload) => {
    const meta = documentStore.getMeta((payload as { docId: string }).docId)
    if (meta?.path) shell.showItemInFolder(meta.path)
  })

  ipcMain.handle(Invoke.docCopyPath, (_event, payload) => {
    const meta = documentStore.getMeta((payload as { docId: string }).docId)
    if (meta?.path) clipboard.writeText(meta.path)
  })

  ipcMain.handle(Invoke.docConfirmClose, async (event, payload): Promise<CloseConfirmation> => {
    const { displayName } = payload as { docId: string; displayName: string }
    const options = {
      type: 'warning' as const,
      message: `Do you want to save the changes made to the document “${displayName}”?`,
      detail: 'Your changes will be lost if you do not save them.',
      buttons: ['Save', 'Cancel', 'Do Not Save'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }
    const win = senderWindow(event)
    const { response } =
      win && !win.isDestroyed()
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options)
    return response === 0 ? 'save' : response === 1 ? 'cancel' : 'discard'
  })
}
