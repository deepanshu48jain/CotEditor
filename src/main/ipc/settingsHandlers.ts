import { BrowserWindow, dialog, ipcMain } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import type { IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from 'electron'
import {
  Invoke,
  type CliToolStatus,
  type SettingsChangedPayload,
  type SettingsFileDialogResult,
} from '@shared/ipc/channels'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import type { Settings, SettingsKey } from '@shared/settings/types'
import { settingsService } from '../userdata/SettingsService'
import { probeCliTool } from '../cli/cliStatus'

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

export function registerSettingsHandlers(): void {
  ipcMain.handle(Invoke.settingsGetAll, (): Settings => settingsService.getAll())

  // the "Command-line tool" row of Settings ▸ General
  ipcMain.handle(Invoke.cliStatus, (): CliToolStatus => probeCliTool())

  ipcMain.handle(Invoke.settingsSet, (_event, payload: unknown): void => {
    const { key, value } = payload as SettingsChangedPayload
    if (!(key in DEFAULT_SETTINGS)) throw new Error(`unknown settings key: ${key}`)
    settingsService.set(key as SettingsKey, value as never)
  })

  ipcMain.handle(Invoke.settingsExportDialog, async (event): Promise<SettingsFileDialogResult> => {
    const win = senderWindow(event)
    const options: SaveDialogOptions = {
      title: 'Export Settings',
      defaultPath: 'CotEditor Settings.cotsettings.json',
      filters: [
        { name: 'CotEditor Settings', extensions: ['json'] },
        { name: 'JSON', extensions: ['json'] },
      ],
    }
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }

    try {
      writeFileSync(result.filePath, settingsService.exportArchiveJSON(), 'utf8')
      return { ok: true, path: result.filePath }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to export settings.' }
    }
  })

  ipcMain.handle(Invoke.settingsImportDialog, async (event): Promise<SettingsFileDialogResult> => {
    const win = senderWindow(event)
    const options: OpenDialogOptions = {
      title: 'Import Settings',
      properties: ['openFile'],
      filters: [
        { name: 'CotEditor Settings', extensions: ['json'] },
        { name: 'JSON', extensions: ['json'] },
      ],
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true }

    const path = result.filePaths[0]!
    try {
      const imported = settingsService.importArchiveJSON(readFileSync(path, 'utf8'))
      if (!imported.ok) return { ok: false, error: imported.error }
      return {
        ok: true,
        path,
        imported: imported.imported,
        warnings: imported.warnings,
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Failed to import settings.' }
    }
  })
}
