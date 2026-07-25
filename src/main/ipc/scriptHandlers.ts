import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { Invoke, Push } from '@shared/ipc/channels'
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

  // Upstream's ScriptManager watches the scripts folder and rebuilds its menu
  // on change, which is why it offers no "Reload Scripts" command. Same here:
  // one watcher for the whole app, broadcasting to every window.
  const stopWatching = scriptService.watchDir(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(Push.scriptsChanged)
    }
  })
  app.once('will-quit', stopWatching)
}
