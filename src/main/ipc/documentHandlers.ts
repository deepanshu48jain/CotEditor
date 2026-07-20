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
import {
  DocumentAlreadyOpenError,
  DocumentOpenError,
  documentStore,
  type OpenOptions,
} from '../documents/DocumentStore'
import { folderSessions } from '../documents/FolderService'
import { recentFiles } from '../documents/RecentFiles'
import { autosaveService, type AutosaveEntry } from '../documents/AutosaveService'
import { cliServer } from '../cli/CliServer'
import { sessionStore } from '../windows/SessionStore'
import { settingsService } from '../userdata/SettingsService'
import type { SessionRestoreItem } from '@shared/ipc/channels'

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
async function openGuarded(
  win: BrowserWindow,
  path: string,
  options: OpenOptions = {},
): Promise<DocumentOpenResult | null> {
  try {
    return await documentStore.openPath(win.id, path, options)
  } catch (error) {
    if (error instanceof DocumentAlreadyOpenError) {
      if (options.folderRoot !== undefined) {
        await dialog.showMessageBox(win, {
          type: 'warning',
          message: `\"${basename(path)}\" is already open in another document window.`,
          detail: 'Close the existing document before opening it from this folder.',
          buttons: ['OK'],
          defaultId: 0,
          noLink: true,
        })
      } else {
        documentStore.focus(error.docId)
      }
      return null
    }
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
    return documentStore.openPath(win.id, path, { ...options, force: true })
  }
}

/** frontmost document tab as last reported by the renderer (Invoke.docSetActive) */
let activeDocId: string | null = null

/** mirror the open saved documents into the session file (relaunch restore) */
function syncSession(): void {
  sessionStore.setFilePaths(documentStore.openFilePaths())
  // derive the path at sync time so Save As of an untitled active doc updates it
  sessionStore.setActiveFilePath(activeDocId ? (documentStore.metaFor(activeDocId)?.path ?? null) : null)
}

/** the launch restore runs once, for the first window that asks */
let sessionRestoreConsumed = false

/** files from the launch command line, folded into the session restore list */
let coldStartFiles: string[] = []

/** build the launch restore list: session file paths + autosaved dirty buffers */
async function pendingRestores(windowId: number): Promise<SessionRestoreItem[]> {
  const items: SessionRestoreItem[] = []
  const autosaves = autosaveService.pending()
  const byPath = new Map(
    autosaves
      .filter(({ entry }) => entry.path !== null)
      .map(({ docId, entry }) => [entry.path!.toLowerCase(), { docId, entry }]),
  )

  const keepsWindows = settingsService.get('quitAlwaysKeepsWindows')
  const sessionPaths = keepsWindows ? sessionStore.load().filePaths : []
  const orderedPaths = [
    ...sessionPaths,
    // files with an autosaved buffer restore even without the session setting
    ...[...byPath.values()]
      .map(({ entry }) => entry.path!)
      .filter((p) => !sessionPaths.some((s) => s.toLowerCase() === p.toLowerCase())),
  ]

  // command-line files join the restore list (appended last, so they end up as
  // the rightmost tabs); the last one is the tab the user asked to see
  const argvLower = new Set(coldStartFiles.map((p) => p.toLowerCase()))
  orderedPaths.push(
    ...coldStartFiles.filter((p) => !orderedPaths.some((s) => s.toLowerCase() === p.toLowerCase())),
  )
  const lastArgv = coldStartFiles[coldStartFiles.length - 1]?.toLowerCase()
  // read before syncSession() below overwrites it with the restored state
  const activePath = lastArgv ?? sessionStore.load().activeFilePath?.toLowerCase()
  coldStartFiles = []

  for (const path of orderedPaths) {
    try {
      // explicitly opened files bypass the too-large/binary guards, as they
      // always did on the direct cold-start path
      const result = await documentStore.openPath(
        windowId,
        path,
        argvLower.has(path.toLowerCase()) ? { force: true } : undefined,
      )
      const autosave = byPath.get(path.toLowerCase())
      items.push({
        meta: result.meta,
        text: result.text,
        autosaveText: autosave ? autosave.entry.text : null,
        active: path.toLowerCase() === activePath,
      })
      if (autosave) autosaveService.clear(autosave.docId)
    } catch {
      // file vanished or unreadable: drop it from the session silently
    }
  }

  // untitled autosaves become fresh untitled documents carrying their text
  for (const { docId, entry } of autosaves) {
    if (entry.path !== null) continue
    const meta = documentStore.newUntitled(windowId)
    items.push({ meta, text: '', autosaveText: entry.text, active: false })
    autosaveService.clear(docId)
  }

  syncSession()
  return items
}

export function registerDocumentHandlers(argvFiles: string[] = []): void {
  coldStartFiles = argvFiles
  ipcMain.handle(Invoke.docNew, (event) => {
    const win = senderWindow(event)
    return win ? documentStore.newUntitled(win.id) : null
  })

  ipcMain.handle(Invoke.sessionPending, async (event): Promise<SessionRestoreItem[]> => {
    const win = senderWindow(event)
    if (!win || sessionRestoreConsumed) return []
    sessionRestoreConsumed = true
    return pendingRestores(win.id)
  })

  ipcMain.handle(Invoke.docAutosave, (_event, payload) => {
    const { docId, text } = payload as { docId: string; text: string }
    const meta = documentStore.metaFor(docId)
    if (!meta || !settingsService.get('enablesAutosaveInPlace')) return
    const entry: AutosaveEntry = {
      path: meta.path,
      displayName: meta.displayName,
      encoding: meta.encoding,
      lineEnding: meta.lineEnding,
      syntaxName: meta.syntaxName,
      text,
      savedAt: Date.now(),
    }
    autosaveService.record(docId, entry)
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
    const { path, folderRoot } = payload as { path: string; folderRoot?: string | null }
    const session = folderSessions.get(win.id)
    const ownsFolder =
      folderRoot !== null &&
      folderRoot !== undefined &&
      session !== null &&
      session.root.toLowerCase() === folderRoot.toLowerCase()
    const result = await openGuarded(win, path, ownsFolder ? { folderRoot } : undefined)
    syncSession()
    return result
  })

  ipcMain.handle(Invoke.docDocumentsAtPath, (event, payload): string[] => {
    const win = senderWindow(event)
    if (!win) return []
    const { path } = payload as { path: string }
    return documentStore.documentIdsAtPath(win.id, path)
  })

  ipcMain.handle(Invoke.docSave, async (_event, payload) => {
    const request = payload as DocumentSaveRequest
    const result = await documentStore.save(request)
    if (result.ok) {
      autosaveService.clear(request.docId)
      syncSession()
    }
    return result
  })

  ipcMain.handle(Invoke.docClose, (_event, payload) => {
    const { docId } = payload as { docId: string }
    documentStore.close(docId)
    autosaveService.clear(docId)
    cliServer.notifyDocClosed(docId)
    syncSession()
  })

  ipcMain.handle(Invoke.docSetDirty, (_event, payload) => {
    const { docId, dirty } = payload as { docId: string; dirty: boolean }
    documentStore.setDirty(docId, dirty)
  })

  ipcMain.handle(Invoke.docSetActive, (event, payload): string[] => {
    activeDocId = (payload as { docId: string | null }).docId
    const win = senderWindow(event)
    const released = win ? documentStore.releaseCleanFolderDocuments(win.id, activeDocId) : []
    for (const docId of released) {
      autosaveService.clear(docId)
      cliServer.notifyDocClosed(docId)
    }
    syncSession()
    return released
  })

  ipcMain.handle(Invoke.docSetLineEnding, (_event, payload) => {
    const { docId, lineEnding } = payload as { docId: string; lineEnding: LineEnding }
    if (LINE_ENDINGS.has(lineEnding)) documentStore.setLineEnding(docId, lineEnding)
  })

  ipcMain.handle(Invoke.docRevert, (_event, payload) => {
    const { docId } = payload as { docId: string }
    autosaveService.clear(docId)
    return documentStore.revert(docId)
  })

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
