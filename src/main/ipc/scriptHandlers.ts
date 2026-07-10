import { ipcMain, shell } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import type { ScriptIO, ScriptMenuItem, ScriptRunResult } from '@shared/scripting/model'
import { scriptService } from '../scripting/ScriptService'

/** IPC surface of the scripting host (menu tree, I/O directives, execution). */
export function registerScriptHandlers(): void {
  ipcMain.handle(Invoke.scriptsList, (): ScriptMenuItem[] => scriptService.list())

  ipcMain.handle(Invoke.scriptsDescribe, (_event, payload): ScriptIO => {
    const { path } = payload as { path: string }
    return scriptService.describe(path)
  })

  ipcMain.handle(Invoke.scriptsRun, (_event, payload): Promise<ScriptRunResult> => {
    const { path, input } = payload as { path: string; input: string }
    return scriptService.run(path, input)
  })

  ipcMain.handle(Invoke.scriptsOpenFolder, () => {
    shell.openPath(scriptService.ensureDir())
  })
}
