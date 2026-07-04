import { ipcMain } from 'electron'
import {
  Invoke,
  type ReplacementsCreateResult,
  type ReplacementsWriteResult,
} from '@shared/ipc/channels'
import { ReplacementError, replacementManager } from '../userdata/ReplacementManager'

function errorMessage(error: unknown): string {
  if (error instanceof ReplacementError) return error.message
  return error instanceof Error ? error.message : 'The operation failed.'
}

function writeResult(action: () => void): ReplacementsWriteResult {
  try {
    action()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

/**
 * IPC surface for the multiple-replace definition manager. The renderer edits
 * definitions as raw `.cotrpl` JSON strings (encoded/decoded with the shared
 * codec in `@shared/find/multipleReplace`); main stays a thin file-CRUD layer
 * over `<userData>/Replacements/`, mirroring the syntax/theme managers.
 */
export function registerReplacementHandlers(): void {
  ipcMain.handle(Invoke.replacementsList, (): string[] => replacementManager.list())

  ipcMain.handle(Invoke.replacementsGet, (_event, payload): string | null => {
    const { name } = payload as { name: string }
    return replacementManager.read(name)
  })

  ipcMain.handle(Invoke.replacementsSave, (_event, payload): ReplacementsWriteResult => {
    const { name, json } = payload as { name: string; json: string }
    return writeResult(() => replacementManager.save(name, json))
  })

  ipcMain.handle(Invoke.replacementsDelete, (_event, payload): ReplacementsWriteResult => {
    const { name } = payload as { name: string }
    return writeResult(() => replacementManager.delete(name))
  })

  ipcMain.handle(Invoke.replacementsRename, (_event, payload): ReplacementsWriteResult => {
    const { name, newName } = payload as { name: string; newName: string }
    return writeResult(() => replacementManager.rename(name, newName))
  })

  ipcMain.handle(Invoke.replacementsCreate, (): ReplacementsCreateResult => {
    try {
      return { ok: true, name: replacementManager.createUntitled() }
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
  })
}
