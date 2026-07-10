import { app, BrowserWindow } from 'electron'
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
import { sessionStore } from './windows/SessionStore'

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-gpu')

// e2e tests point userData at a throwaway dir so they never touch the real profile
if (process.env.COT_TEST_USER_DATA) {
  app.setPath('userData', process.env.COT_TEST_USER_DATA)
}

app.whenReady().then(() => {
  registerWindowHandlers()
  registerSettingsHandlers()
  registerDocumentHandlers()
  registerEncodingHandlers()
  registerSyntaxHandlers()
  registerReplacementHandlers()
  registerFolderHandlers()
  registerUcdHandlers()
  registerPrintHandlers()

  windowManager.createDocumentWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) windowManager.createDocumentWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('before-quit', () => {
  sessionStore.flush()
})
