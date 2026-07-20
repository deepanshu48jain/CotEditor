import { app, BrowserWindow } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { Push } from '@shared/ipc/channels'
import { windowManager } from './windows/WindowManager'
import { registerWindowHandlers } from './ipc/windowHandlers'
import { registerSettingsHandlers } from './ipc/settingsHandlers'
import { registerDocumentHandlers } from './ipc/documentHandlers'
import { registerEncodingHandlers } from './ipc/encodingHandlers'
import { registerSyntaxHandlers } from './ipc/syntaxHandlers'
import { registerReplacementHandlers } from './ipc/replacementHandlers'
import { registerFolderHandlers } from './ipc/folderHandlers'
import { registerUcdHandlers } from './ipc/ucdHandlers'
import { registerPrintHandlers } from './ipc/printHandlers'
import { registerScriptHandlers } from './ipc/scriptHandlers'
import { sessionStore } from './windows/SessionStore'
import { settingsService } from './userdata/SettingsService'
import { DocumentAlreadyOpenError, documentStore } from './documents/DocumentStore'
import { cliServer } from './cli/CliServer'

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-gpu')

// e2e tests point userData at a throwaway dir so they never touch the real profile
if (process.env.COT_TEST_USER_DATA) {
  app.setPath('userData', process.env.COT_TEST_USER_DATA)
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** file paths from a command line (cold start or second instance) */
function filePathsFromArgv(argv: string[], workingDirectory: string): string[] {
  return argv
    .slice(1) // drop the executable
    .filter((arg) => !arg.startsWith('-') && !arg.endsWith('.js'))
    .map((arg) => resolve(workingDirectory, arg))
    .filter((path) => {
      try {
        return existsSync(path) && statSync(path).isFile()
      } catch {
        return false
      }
    })
}

/** open files into a window, pushing them to the renderer as they decode */
async function openFilesInWindow(win: BrowserWindow, paths: string[]): Promise<void> {
  for (const path of paths) {
    try {
      const result = await documentStore.openPath(win.id, path, { force: true })
      if (!win.isDestroyed()) win.webContents.send(Push.docOpenInWindow, result)
    } catch (error) {
      if (error instanceof DocumentAlreadyOpenError) {
        documentStore.focus(error.docId)
      }
      // unreadable files are skipped silently; already-open files are focused
    }
  }
}

// single instance: a second launch forwards its argv here and exits
// (the e2e runner launches many instances in parallel; the lock only applies
// to real user launches, where userData is the default profile)
if (!process.env.COT_TEST_USER_DATA && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    const win = windowManager.lastFocusedDocumentWindow ?? windowManager.createDocumentWindow()
    if (win.isMinimized()) win.restore()
    win.focus()
    void openFilesInWindow(win, filePathsFromArgv(argv, workingDirectory))
  })

  app.whenReady().then(() => {
    registerWindowHandlers()
    registerSettingsHandlers()
    // files double-clicked in Explorer arrive on our own argv at cold start;
    // they join the session-restore list so the requested file — not the
    // restored session's last tab — ends up frontmost
    registerDocumentHandlers(filePathsFromArgv(process.argv, process.cwd()))
    registerEncodingHandlers()
    registerSyntaxHandlers()
    registerReplacementHandlers()
    registerFolderHandlers()
    registerUcdHandlers()
    registerPrintHandlers()
    registerScriptHandlers()
    cliServer.start()

    // Restore the last session's folder as its own window (upstream opens each
    // folder as a DirectoryDocument window). Session-document restore is
    // once-only, so the first window to boot receives the restored tabs — the
    // folder window when there is one, otherwise a plain document window.
    const keepsWindows = settingsService.get('quitAlwaysKeepsWindows')
    const savedRoot = keepsWindows ? sessionStore.load().folderRoot : null
    const folderRoot = savedRoot !== null && isDirectory(savedRoot) ? savedRoot : null
    if (folderRoot) windowManager.createFolderWindow(folderRoot)
    else windowManager.createDocumentWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) windowManager.createDocumentWindow()
    })
  })
}

app.on('window-all-closed', () => {
  app.quit()
})

app.on('before-quit', () => {
  // mark quitting first so folder windows still open at quit keep their saved
  // root (their 'closed' handler must not treat the quit as a user close)
  windowManager.markQuitting()
  sessionStore.flush()
})
