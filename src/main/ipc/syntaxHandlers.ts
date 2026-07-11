import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resourcesRoot } from '../resources'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  SyntaxFilesPayload,
  SyntaxListItem,
  ThemeListItem,
  UserDataCreateResult,
  UserDataWriteResult,
} from '@shared/ipc/channels'
import type { Syntax } from '@shared/syntax/model'
import { syntaxManager, SyntaxManagerError } from '../userdata/SyntaxManager'
import { themeManager, ThemeError } from '../userdata/ThemeManager'

/**
 * IPC surface for the syntax/theme libraries: the catalog for menus, the
 * normalized {@link Syntax} per document, raw theme JSON, and the user-data
 * CRUD backing the settings editors. Every mutation broadcasts a change push
 * so all windows refresh their lists and re-resolve open documents.
 */

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

function broadcast(channel: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel)
  }
}

/** run a mutation, mapping manager errors to a UserDataWriteResult */
function writeResult(fn: () => void, channel: string): UserDataWriteResult {
  try {
    fn()
    broadcast(channel)
    return { ok: true }
  } catch (error) {
    if (error instanceof SyntaxManagerError || error instanceof ThemeError) {
      return { ok: false, error: error.message }
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function createResult(fn: () => string, channel: string): UserDataCreateResult {
  try {
    const name = fn()
    broadcast(channel)
    return { ok: true, name }
  } catch (error) {
    if (error instanceof SyntaxManagerError || error instanceof ThemeError) {
      return { ok: false, error: error.message }
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export function registerSyntaxHandlers(): void {
  ipcMain.handle(Invoke.syntaxList, (): string[] => syntaxManager.list())

  ipcMain.handle(Invoke.syntaxGet, (_event, payload): Syntax | null => {
    const { name } = payload as { name: string }
    return syntaxManager.get(name)
  })

  ipcMain.handle(Invoke.syntaxResolve, (_event, payload): string | null => {
    const { filename, firstLine } = payload as {
      filename?: string | null
      firstLine?: string
    }
    return syntaxManager.resolveSyntaxName({
      filename: filename ?? undefined,
      firstLine,
    })
  })

  ipcMain.handle(Invoke.syntaxListDetailed, (): SyntaxListItem[] => syntaxManager.listDetailed())

  ipcMain.handle(Invoke.syntaxGetFiles, (_event, payload): SyntaxFilesPayload | null => {
    const { name } = payload as { name: string }
    return syntaxManager.getFiles(name)
  })

  ipcMain.handle(Invoke.syntaxSave, (_event, payload): UserDataWriteResult => {
    const { name, files } = payload as { name: string; files: SyntaxFilesPayload }
    return writeResult(() => syntaxManager.save(name, files), Push.syntaxesChanged)
  })

  ipcMain.handle(Invoke.syntaxDelete, (_event, payload): UserDataWriteResult => {
    const { name } = payload as { name: string }
    return writeResult(() => syntaxManager.delete(name), Push.syntaxesChanged)
  })

  ipcMain.handle(Invoke.syntaxRename, (_event, payload): UserDataWriteResult => {
    const { name, newName } = payload as { name: string; newName: string }
    return writeResult(() => syntaxManager.rename(name, newName), Push.syntaxesChanged)
  })

  ipcMain.handle(Invoke.syntaxCreate, (): UserDataCreateResult => {
    return createResult(() => syntaxManager.create(), Push.syntaxesChanged)
  })

  ipcMain.handle(Invoke.syntaxDuplicate, (_event, payload): UserDataCreateResult => {
    const { name } = payload as { name: string }
    return createResult(() => syntaxManager.duplicate(name), Push.syntaxesChanged)
  })

  ipcMain.handle(Invoke.syntaxExportDialog, async (event, payload): Promise<UserDataWriteResult> => {
    const win = senderWindow(event)
    const { name } = payload as { name: string }
    if (!win) return { ok: false, error: 'No window.' }
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: `${name}.cotsyntax`,
    })
    if (canceled || !filePath) return { ok: false, error: 'canceled' }
    try {
      // a package is a directory; copy it as one
      const source = syntaxManager.getFiles(name)
      if (!source) return { ok: false, error: 'The syntax could not be read.' }
      mkdirSync(join(filePath, 'Regex'), { recursive: true })
      writeFileSync(join(filePath, 'Info.json'), source.info, 'utf8')
      if (source.edit) writeFileSync(join(filePath, 'Edit.json'), source.edit, 'utf8')
      if (source.completion) writeFileSync(join(filePath, 'Completion.json'), source.completion, 'utf8')
      if (source.highlights) writeFileSync(join(filePath, 'Regex', 'Highlights.json'), source.highlights, 'utf8')
      if (source.outlines) writeFileSync(join(filePath, 'Regex', 'Outlines.json'), source.outlines, 'utf8')
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(Invoke.syntaxImportDialog, async (event): Promise<UserDataCreateResult> => {
    const win = senderWindow(event)
    if (!win) return { ok: false, error: 'No window.' }
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: 'Import Syntax Package',
    })
    const path = filePaths[0]
    if (canceled || path === undefined) return { ok: false, error: 'canceled' }
    return createResult(() => syntaxManager.importPackage(path), Push.syntaxesChanged)
  })

  // tree-sitter WASM bytes for the highlight worker ('core' = the engine itself)
  ipcMain.handle(Invoke.treeSitterGrammar, (_event, payload): Uint8Array | null => {
    const { module } = payload as { module: string }
    if (!/^[a-z_0-9]+$|^core$/.test(module)) return null
    const file =
      module === 'core' ? 'tree-sitter.wasm' : `tree-sitter-${module}.wasm`
    const path = join(resourcesRoot(), 'tree-sitter', file)
    try {
      return existsSync(path) ? new Uint8Array(readFileSync(path)) : null
    } catch {
      return null
    }
  })

  // a grammar's outline.scm query source for the jump-bar outline
  ipcMain.handle(Invoke.treeSitterOutlineQuery, (_event, payload): string | null => {
    const { module } = payload as { module: string }
    if (!/^[a-z_0-9]+$/.test(module)) return null
    const path = join(resourcesRoot(), 'tree-sitter', 'queries', `${module}.scm`)
    try {
      return existsSync(path) ? readFileSync(path, 'utf8') : null
    } catch {
      return null
    }
  })

  // ---- themes -----------------------------------------------------------------

  ipcMain.handle(Invoke.themeList, (): string[] => themeManager.list())

  ipcMain.handle(Invoke.themeGet, (_event, payload): string | null => {
    const { name } = payload as { name: string }
    return themeManager.getRaw(name)
  })

  ipcMain.handle(Invoke.themeListDetailed, (): ThemeListItem[] => themeManager.listDetailed())

  ipcMain.handle(Invoke.themeSave, (_event, payload): UserDataWriteResult => {
    const { name, json } = payload as { name: string; json: string }
    return writeResult(() => themeManager.save(name, json), Push.themesChanged)
  })

  ipcMain.handle(Invoke.themeDelete, (_event, payload): UserDataWriteResult => {
    const { name } = payload as { name: string }
    return writeResult(() => themeManager.delete(name), Push.themesChanged)
  })

  ipcMain.handle(Invoke.themeRename, (_event, payload): UserDataWriteResult => {
    const { name, newName } = payload as { name: string; newName: string }
    return writeResult(() => themeManager.rename(name, newName), Push.themesChanged)
  })

  ipcMain.handle(Invoke.themeDuplicate, (_event, payload): UserDataCreateResult => {
    const { name } = payload as { name: string }
    return createResult(() => themeManager.duplicate(name), Push.themesChanged)
  })

  ipcMain.handle(Invoke.themeExportDialog, async (event, payload): Promise<UserDataWriteResult> => {
    const win = senderWindow(event)
    const { name } = payload as { name: string }
    if (!win) return { ok: false, error: 'No window.' }
    const raw = themeManager.getRaw(name)
    if (raw === null) return { ok: false, error: 'The theme could not be read.' }
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: `${name}.cottheme`,
      filters: [{ name: 'CotEditor Theme', extensions: ['cottheme'] }],
    })
    if (canceled || !filePath) return { ok: false, error: 'canceled' }
    try {
      writeFileSync(filePath, raw, 'utf8')
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(Invoke.themeImportDialog, async (event): Promise<UserDataCreateResult> => {
    const win = senderWindow(event)
    if (!win) return { ok: false, error: 'No window.' }
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'CotEditor Theme', extensions: ['cottheme'] }],
      title: 'Import Theme',
    })
    const path = filePaths[0]
    if (canceled || path === undefined) return { ok: false, error: 'canceled' }
    return createResult(() => themeManager.importFile(path), Push.themesChanged)
  })
}
