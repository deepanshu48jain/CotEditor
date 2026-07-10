import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  FolderFileOpRequest,
  FolderOpenResult,
  FolderReadResult,
  FolderSearchRequest,
} from '@shared/ipc/channels'
import { folderSessions, performFileOp } from '../documents/FolderService'
import { cancelFolderSearch, runFolderSearch } from '../find/folderSearch'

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
  const session = await folderSessions.open(win.id, path, (payload) => {
    if (!win.isDestroyed()) win.webContents.send(Push.folderDirChanged, payload)
  })
  const result: FolderOpenResult = { root: session.root, name: basename(session.root) }
  if (!win.isDestroyed()) win.webContents.send(Push.folderOpened, result)
  return result
}

export function registerFolderHandlers(): void {
  // sessions hold chokidar watches; drop them with their window
  app.on('browser-window-created', (_event, win) => {
    win.on('closed', () => void folderSessions.close(win.id))
  })

  ipcMain.handle(Invoke.folderOpenDialog, async (event): Promise<FolderOpenResult | null> => {
    const win = senderWindow(event)
    if (!win) return null
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
    })
    const folder = filePaths[0]
    if (canceled || folder === undefined) return null
    return openFolderForWindow(win, folder)
  })

  ipcMain.handle(Invoke.folderOpenPath, async (event, payload): Promise<FolderOpenResult | null> => {
    const win = senderWindow(event)
    if (!win) return null
    const { path } = payload as { path: string }
    return openFolderForWindow(win, path)
  })

  ipcMain.handle(Invoke.folderClose, async (event) => {
    const win = senderWindow(event)
    if (win) await folderSessions.close(win.id)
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

  ipcMain.handle(Invoke.folderFileOp, (_event, payload) =>
    performFileOp(payload as FolderFileOpRequest),
  )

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
