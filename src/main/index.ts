import { app, BrowserWindow, dialog } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { windowManager } from './windows/WindowManager'
import { registerWindowHandlers } from './ipc/windowHandlers'
import { registerSettingsHandlers } from './ipc/settingsHandlers'
import {
  registerDocumentHandlers,
  openPathsPerPreference,
  planSessionRestore,
  registerWindowRestore,
  takeColdStartFiles,
  OPEN_FILTERS,
} from './ipc/documentHandlers'
import { registerEncodingHandlers } from './ipc/encodingHandlers'
import { registerSyntaxHandlers } from './ipc/syntaxHandlers'
import { registerReplacementHandlers } from './ipc/replacementHandlers'
import { registerFolderHandlers } from './ipc/folderHandlers'
import { registerUcdHandlers } from './ipc/ucdHandlers'
import { registerPrintHandlers } from './ipc/printHandlers'
import { registerScriptHandlers } from './ipc/scriptHandlers'
import { registerVersionHandlers } from './ipc/versionHandlers'
import { registerFindPanelHandlers } from './ipc/findPanelHandlers'
import { sessionStore } from './windows/SessionStore'
import { versionStore } from './documents/VersionStore'
import { settingsService } from './userdata/SettingsService'
import { cliServer } from './cli/CliServer'

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-gpu')

// e2e tests point userData at a throwaway dir so they never touch the real profile
if (process.env.COT_TEST_USER_DATA) {
  app.setPath('userData', process.env.COT_TEST_USER_DATA)
}

/**
 * Existing paths from a command line (cold start or second instance), split
 * into files and directories: a folder argument opens as its own folder window
 * (upstream `DirectoryDocument`), a file joins the open pipeline.
 */
function pathsFromArgv(
  argv: string[],
  workingDirectory: string,
): { files: string[]; directories: string[] } {
  const files: string[] = []
  const directories: string[] = []
  for (const arg of argv.slice(1)) {
    // drop the executable, the switches, and electron's own script argument
    if (arg.startsWith('-') || arg.endsWith('.js')) continue
    const path = resolve(workingDirectory, arg)
    try {
      if (!existsSync(path)) continue
      if (statSync(path).isDirectory()) directories.push(path)
      else files.push(path)
    } catch {
      // an unreadable argument is simply not opened
    }
  }
  return { files, directories }
}

/**
 * What launching with nothing to restore does (`noDocumentOnLaunchOption`,
 * upstream's General setting): a fresh untitled document, the open panel, or
 * an empty window. The untitled document is created by the renderer and flagged
 * transient, so the first real open replaces it instead of piling up beside it.
 */
async function performOnLaunchAction(): Promise<void> {
  switch (settingsService.get('noDocumentOnLaunchOption')) {
    case 'none':
      windowManager.createDocumentWindow({ suppressUntitled: true })
      return
    case 'openPanel': {
      // app-modal (no parent window): there is no window yet to attach it to
      const { canceled, filePaths } = await dialog.showOpenDialog({
        properties: ['openFile', 'multiSelections'],
        filters: OPEN_FILTERS,
      })
      if (canceled || filePaths.length === 0) {
        // cancelling the panel still leaves the user with somewhere to type
        windowManager.createDocumentWindow()
        return
      }
      windowManager.createDocumentWindowWithFiles(filePaths)
      return
    }
    default:
      windowManager.createDocumentWindow()
  }
}

// single instance: a second launch forwards its argv here and exits
// (the e2e runner launches many instances in parallel; the lock only applies
// to real user launches, where userData is the default profile)
if (!process.env.COT_TEST_USER_DATA && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    const { files, directories } = pathsFromArgv(argv, workingDirectory)
    for (const root of directories) windowManager.createFolderWindow(root)
    if (files.length > 0) {
      // the open pipeline decides the destination (transient / window / tab)
      void openPathsPerPreference(null, files)
    } else if (directories.length === 0) {
      const win = windowManager.lastFocusedDocumentWindow ?? windowManager.createDocumentWindow()
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    const launchArgs = pathsFromArgv(process.argv, process.cwd())
    registerWindowHandlers()
    registerSettingsHandlers()
    // files double-clicked in Explorer arrive on our own argv at cold start.
    // With a session to restore they join its restore list, so the requested
    // file — not the restored session's last tab — ends up frontmost; with
    // nothing to restore they fall through to the open pipeline below.
    registerDocumentHandlers(launchArgs.files)
    registerEncodingHandlers()
    registerSyntaxHandlers()
    registerReplacementHandlers()
    registerFolderHandlers()
    registerUcdHandlers()
    registerPrintHandlers()
    registerScriptHandlers()
    registerVersionHandlers()
    registerFindPanelHandlers()
    cliServer.start()
    // drop saved revisions whose file is gone (best-effort, never throws)
    versionStore.pruneOrphans()

    // a folder on the command line opens as its own window, like a folder drop
    for (const root of launchArgs.directories) windowManager.createFolderWindow(root)

    // Restore each window from the last session (upstream reopens every window):
    // folder windows and plain document windows alike, each pulling its own docs
    // via sessionPending once its listeners are ready.
    const specs = planSessionRestore()
    if (specs.length === 0) {
      // Nothing to restore. Command-line files then take the SAME route a
      // second instance's argv takes — the shared open pipeline — so they
      // consult `windowTabbing` and claim the transient untitled instead of
      // being folded into a synthetic restore window.
      const coldStart = takeColdStartFiles()
      if (coldStart.length > 0) void openPathsPerPreference(null, coldStart)
      // nothing to restore and nothing asked for: honor the launch setting
      else if (launchArgs.directories.length === 0) void performOnLaunchAction()
    } else {
      for (const spec of specs) {
        const options = { ...(spec.bounds ? { bounds: spec.bounds } : {}) }
        const win = spec.folderRoot
          ? windowManager.createFolderWindow(spec.folderRoot, options)
          : windowManager.createDocumentWindow(options)
        // restore the window's own chrome alongside its documents
        if (spec.alwaysOnTop) windowManager.setAlwaysOnTop(win, true)
        if (spec.opacity < 1) windowManager.setOpacity(win, spec.opacity)
        registerWindowRestore(win.id, spec)
      }
    }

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
