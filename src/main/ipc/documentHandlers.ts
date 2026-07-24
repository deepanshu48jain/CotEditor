import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { statSync } from 'node:fs'
import { basename } from 'node:path'
import { Invoke } from '@shared/ipc/channels'
import type { DocOpenDialogOptions, EncodingLossyCheckRequest } from '@shared/ipc/channels'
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
import { windowManager } from '../windows/WindowManager'
import { recentFiles } from '../documents/RecentFiles'
import { autosaveService, type AutosaveEntry } from '../documents/AutosaveService'
import { cliServer } from '../cli/CliServer'
import { sessionStore, type WindowSession } from '../windows/SessionStore'
import { settingsService } from '../userdata/SettingsService'
import type { SessionRestoreItem } from '@shared/ipc/channels'

export type CloseConfirmation = 'save' | 'cancel' | 'discard'

const LINE_ENDINGS = new Set(Object.keys(LINE_ENDING_CHARS))

const OPEN_FILTERS = [
  { name: 'All Files', extensions: ['*'] },
  { name: 'Text Files', extensions: ['txt'] },
]

/** Open-panel properties, revealing hidden files when the accessory asks for it. */
function openDialogProperties(
  options: DocOpenDialogOptions,
): Array<'openFile' | 'multiSelections' | 'showHiddenFiles'> {
  const properties: Array<'openFile' | 'multiSelections' | 'showHiddenFiles'> = [
    'openFile',
    'multiSelections',
  ]
  if (options.showHiddenFiles) properties.push('showHiddenFiles')
  return properties
}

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

/** each window's frontmost document, as last reported via Invoke.docSetActive */
const activeByWindow = new Map<number, string | null>()

/** the folder + saved files a window should reopen on boot (per-window restore) */
interface WindowRestoreSpec {
  folderRoot: string | null
  paths: string[]
  activePath: string | null
  /** receives command-line files and autosaved buffers with no window of their own */
  primary: boolean
}

/** windowId -> what that restored window still needs to open (consumed once on boot) */
const windowRestores = new Map<number, WindowRestoreSpec>()

/** every saved path across all restore specs, for spotting autosaves orphaned by a closed window */
let plannedPaths = new Set<string>()

/** files from the launch command line, folded into the primary window's restore */
let coldStartFiles: string[] = []

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Snapshot every live document window's restorable state (folder + saved files + active). */
function buildWindowSessions(): WindowSession[] {
  return windowManager
    .getDocumentWindows()
    .map((win): WindowSession => {
      const activeDocId = activeByWindow.get(win.id) ?? null
      return {
        folderRoot: folderSessions.get(win.id)?.root ?? null,
        filePaths: documentStore.openFilePathsForWindow(win.id),
        activeFilePath: activeDocId ? (documentStore.metaFor(activeDocId)?.path ?? null) : null,
      }
    })
    .filter((w) => w.folderRoot !== null || w.filePaths.length > 0)
}

/** Mirror the live windows into the session file (relaunch restore). */
export function syncSession(): void {
  sessionStore.setWindows(buildWindowSessions())
}

/**
 * Plan the launch restore: one spec per saved window — folder windows and plain
 * document windows alike — plus a primary window to host command-line files and
 * autosaved buffers when no saved window can. Empty when nothing needs restoring.
 */
export function planSessionRestore(): WindowRestoreSpec[] {
  const keepsWindows = settingsService.get('quitAlwaysKeepsWindows')
  const saved = keepsWindows ? sessionStore.load().windows : []
  const specs: WindowRestoreSpec[] = saved
    .map((w) => ({
      folderRoot: w.folderRoot !== null && isDirectory(w.folderRoot) ? w.folderRoot : null,
      paths: [...w.filePaths],
      activePath: w.activeFilePath,
      primary: false,
    }))
    .filter((s) => s.folderRoot !== null || s.paths.length > 0)

  plannedPaths = new Set(specs.flatMap((s) => s.paths.map((p) => p.toLowerCase())))

  // command-line files and autosaved buffers need a window even without a session
  const needsPrimary = coldStartFiles.length > 0 || autosaveService.pending().length > 0
  if (needsPrimary) {
    const plain = specs.find((s) => s.folderRoot === null)
    if (plain) plain.primary = true
    else specs.push({ folderRoot: null, paths: [], activePath: null, primary: true })
  }
  return specs
}

/** Attach a restore spec to a freshly created window; consumed by sessionPending. */
export function registerWindowRestore(windowId: number, spec: WindowRestoreSpec): void {
  windowRestores.set(windowId, spec)
}

/** One window's restore items: its saved files (+ primary extras) with autosave overlays. */
async function buildRestoreItems(
  windowId: number,
  spec: WindowRestoreSpec,
): Promise<SessionRestoreItem[]> {
  const items: SessionRestoreItem[] = []
  const autosaves = autosaveService.pending()
  const byPath = new Map(
    autosaves
      .filter(({ entry }) => entry.path !== null)
      .map(({ docId, entry }) => [entry.path!.toLowerCase(), { docId, entry }]),
  )

  const paths = [...spec.paths]
  const argvLower = new Set<string>()
  if (spec.primary) {
    // command-line files (appended last so they are the rightmost/frontmost tabs)
    for (const p of coldStartFiles) {
      argvLower.add(p.toLowerCase())
      if (!paths.some((s) => s.toLowerCase() === p.toLowerCase())) paths.push(p)
    }
    // autosaved files whose window is gone from the session restore into the primary
    for (const { entry } of byPath.values()) {
      const p = entry.path!
      if (plannedPaths.has(p.toLowerCase())) continue
      if (!paths.some((s) => s.toLowerCase() === p.toLowerCase())) paths.push(p)
    }
  }

  const lastArgv = spec.primary ? coldStartFiles[coldStartFiles.length - 1]?.toLowerCase() : undefined
  const activeLower = lastArgv ?? spec.activePath?.toLowerCase() ?? null
  if (spec.primary) coldStartFiles = []

  for (const path of paths) {
    try {
      // command-line files bypass the too-large/binary guards, as on cold start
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
        active: path.toLowerCase() === activeLower,
      })
      if (autosave) autosaveService.clear(autosave.docId)
    } catch {
      // file vanished or unreadable: drop it from the session silently
    }
  }

  // untitled autosaves become fresh untitled documents in the primary window
  if (spec.primary) {
    for (const { docId, entry } of autosaves) {
      if (entry.path !== null) continue
      const meta = documentStore.newUntitled(windowId)
      items.push({ meta, text: '', autosaveText: entry.text, active: false })
      autosaveService.clear(docId)
    }
  }

  // persist the just-restored state so a folder window's files survive a quit
  // right after boot (regardless of whether the sidebar or the docs opened first)
  syncSession()
  return items
}

export function registerDocumentHandlers(argvFiles: string[] = []): void {
  coldStartFiles = argvFiles

  // When a window closes, forget its documents so the session stops listing it.
  // (Skipped while quitting: the cached session already reflects the windows open
  // at quit, and tearing them down one by one must not shrink it.)
  app.on('browser-window-created', (_event, win) => {
    win.on('closed', () => {
      documentStore.closeWindow(win.id)
      activeByWindow.delete(win.id)
      windowRestores.delete(win.id)
      if (windowManager.isQuitting) return
      const othersLive = BrowserWindow.getAllWindows().some(
        (other) => other.id !== win.id && !other.isDestroyed(),
      )
      if (othersLive) syncSession()
    })
  })

  ipcMain.handle(Invoke.docNew, (event) => {
    const win = senderWindow(event)
    return win ? documentStore.newUntitled(win.id) : null
  })

  // File > Open (read-only) from a folder window spawns a new document window;
  // the renderer pulls this flag on boot to apply window-scoped Prevent Editing.
  ipcMain.handle(Invoke.winPendingOpenReadOnly, (event): boolean => {
    const win = senderWindow(event)
    return win ? windowManager.takePendingOpenReadOnly(win.id) : false
  })

  ipcMain.handle(Invoke.sessionPending, async (event): Promise<SessionRestoreItem[]> => {
    const win = senderWindow(event)
    if (!win) return []
    const spec = windowRestores.get(win.id)
    if (!spec) return []
    windowRestores.delete(win.id)
    return buildRestoreItems(win.id, spec)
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

  ipcMain.handle(Invoke.docOpenDialog, async (event, payload): Promise<DocumentOpenResult[]> => {
    const win = senderWindow(event)
    if (!win) return []
    const options = (payload ?? {}) as DocOpenDialogOptions
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: openDialogProperties(options),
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

  // File > Open from a folder window: pick files, then open them in a fresh
  // document window so the folder window stays dedicated to its folder
  // (upstream's File > Open always spawns a standalone window).
  ipcMain.handle(Invoke.docOpenDialogNewWindow, async (event, payload): Promise<void> => {
    const win = senderWindow(event)
    if (!win) return
    const options = (payload ?? {}) as DocOpenDialogOptions
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: openDialogProperties(options),
      filters: OPEN_FILTERS,
    })
    if (canceled || filePaths.length === 0) return
    // thread readOnly through the pending handoff so the new window applies
    // Prevent Editing once it opens the chosen files (renderer pulls the flag)
    windowManager.createDocumentWindowWithFiles(filePaths, { readOnly: options.readOnly })
  })

  ipcMain.handle(Invoke.docOpenNewWindow, (_event, payload): void => {
    const { paths } = payload as { paths?: unknown }
    const files = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
    if (files.length === 0) return
    windowManager.createDocumentWindowWithFiles(files)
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
    const docId = (payload as { docId: string | null }).docId
    const win = senderWindow(event)
    if (!win) return []
    activeByWindow.set(win.id, docId)
    const released = documentStore.releaseCleanFolderDocuments(win.id, docId)
    for (const id of released) {
      autosaveService.clear(id)
      cliServer.notifyDocClosed(id)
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
