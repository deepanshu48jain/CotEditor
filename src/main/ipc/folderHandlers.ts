import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  FolderEntryContentKind,
  FolderEntryInfo,
  FolderFileOpRequest,
  FolderOpenResult,
  FolderReadResult,
  FolderSearchRequest,
} from '@shared/ipc/channels'
import { folderSessions, performFileOp } from '../documents/FolderService'
import { classifyOpenTarget } from '../documents/fileTypeDetection'
import { windowManager } from '../windows/WindowManager'
import { documentStore } from '../documents/DocumentStore'
import { autosaveService } from '../documents/AutosaveService'
import { cliServer } from '../cli/CliServer'
import { cancelFolderSearch, runFolderSearch } from '../find/folderSearch'
import { syncSession } from './documentHandlers'

/** preview images larger than this are refused (data-URL round-trip cost) */
const MAX_PREVIEW_IMAGE_BYTES = 20 * 1024 * 1024

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
}

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

async function openFolderForWindow(win: BrowserWindow, path: string): Promise<FolderOpenResult> {
  if (!statSync(path).isDirectory()) throw new Error('The selected path is not a folder.')
  const session = await folderSessions.open(win.id, path, (payload) => {
    if (!win.isDestroyed()) win.webContents.send(Push.folderDirChanged, payload)
  })
  const result: FolderOpenResult = { root: session.root, name: basename(session.root) }
  // record this window as a folder window so relaunch restores it (upstream reopens
  // each folder window); the root is derived per-window from the live folder sessions
  syncSession()
  if (!win.isDestroyed()) win.webContents.send(Push.folderOpened, result)
  return result
}

export function registerFolderHandlers(): void {
  // A folder is bound to its window (upstream DirectoryDocument): closing the
  // window ends its browsing session and drops the chokidar watches. The session
  // file is updated separately (documentHandlers' window-closed hook), which
  // reflects the folder window's disappearance for relaunch.
  app.on('browser-window-created', (_event, win) => {
    win.on('closed', () => {
      void folderSessions.close(win.id)
    })
  })

  ipcMain.handle(Invoke.folderChooseDialog, async (event): Promise<string | null> => {
    const win = senderWindow(event)
    if (!win) return null
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
    })
    const folder = filePaths[0]
    return canceled || folder === undefined ? null : folder
  })

  // Open a folder in its own new window (upstream DirectoryDocument). The new
  // window pulls its root via folderSessionRoot once its listeners are ready.
  ipcMain.handle(Invoke.folderNewWindow, (_event, payload) => {
    const { path } = payload as { path: string }
    try {
      if (!statSync(path).isDirectory()) return
    } catch {
      return
    }
    windowManager.createFolderWindow(path)
  })

  ipcMain.handle(Invoke.folderOpenPath, async (event, payload): Promise<FolderOpenResult | null> => {
    const win = senderWindow(event)
    if (!win) return null
    const { path } = payload as { path: string }
    try {
      return await openFolderForWindow(win, path)
    } catch {
      return null
    }
  })

  // the folder this window was created to browse (folder windows only), or null
  ipcMain.handle(Invoke.folderSessionRoot, (event): string | null => {
    const win = senderWindow(event)
    return win ? windowManager.takePendingFolderRoot(win.id) : null
  })

  ipcMain.handle(Invoke.folderReadDir, async (event, payload): Promise<FolderReadResult> => {
    const win = senderWindow(event)
    const { path } = payload as { path: string }
    const session = win ? folderSessions.get(win.id) : null
    if (!session) return { ok: false, path, error: 'No folder is open.' }
    return session.readDir(path)
  })

  ipcMain.handle(Invoke.folderUnwatchDir, (event, payload) => {
    const win = senderWindow(event)
    const { path } = payload as { path: string }
    if (win) folderSessions.get(win.id)?.unwatchDir(path)
  })

  ipcMain.handle(Invoke.folderFileOp, async (event, payload) => {
    const win = senderWindow(event)
    const request = payload as FolderFileOpRequest
    const removedDocIds =
      win && request.op === 'trash' ? documentStore.documentIdsAtPath(win.id, request.path) : []
    const result = await performFileOp(request)
    if (!result.ok || !win) return result

    if (request.op === 'rename' && result.path) {
      await documentStore.movePaths(request.path, result.path)
    }
    if (request.op === 'trash') {
      for (const docId of removedDocIds) {
        documentStore.close(docId)
        autosaveService.clear(docId)
        cliServer.notifyDocClosed(docId)
        if (!win.isDestroyed()) win.webContents.send(Push.docClosed, { docId })
      }
    }
    return result
  })

  // does this row belong in the editor or in the preview pane?
  // (upstream DirectoryDocument.shouldOpen picking Document vs PreviewDocument)
  ipcMain.handle(Invoke.folderClassifyEntry, (_event, payload): FolderEntryContentKind => {
    const { path } = payload as { path: string }
    try {
      return classifyOpenTarget(path)
    } catch {
      return 'preview' // never let a classification failure open unreadable bytes
    }
  })

  // the preview pane's metadata card ("Size" / "Modified"), the two facts
  // upstream's PreviewDocument shows for a file it cannot render
  ipcMain.handle(Invoke.folderEntryInfo, (_event, payload): FolderEntryInfo | null => {
    const { path } = payload as { path: string }
    try {
      const stats = statSync(path)
      return { size: stats.size, modifiedAt: stats.mtimeMs }
    } catch {
      return null
    }
  })

  ipcMain.handle(Invoke.folderSearchStart, (event, payload) => {
    const win = senderWindow(event)
    if (!win) return
    void runFolderSearch(win, payload as FolderSearchRequest)
  })

  ipcMain.handle(Invoke.folderSearchCancel, () => {
    cancelFolderSearch()
  })

  ipcMain.handle(Invoke.folderReadImage, async (_event, payload): Promise<string | null> => {
    const { path } = payload as { path: string }
    const mime = IMAGE_MIME[extname(path).toLowerCase()]
    if (!mime) return null
    try {
      const data = await readFile(path)
      if (data.byteLength > MAX_PREVIEW_IMAGE_BYTES) return null
      return `data:${mime};base64,${data.toString('base64')}`
    } catch {
      return null
    }
  })
}
