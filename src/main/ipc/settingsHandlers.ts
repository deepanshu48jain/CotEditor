import { ipcMain } from 'electron'
import { Invoke, type SettingsChangedPayload } from '@shared/ipc/channels'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import type { Settings, SettingsKey } from '@shared/settings/types'
import { settingsService } from '../userdata/SettingsService'

export function registerSettingsHandlers(): void {
  ipcMain.handle(Invoke.settingsGetAll, (): Settings => settingsService.getAll())

  ipcMain.handle(Invoke.settingsSet, (_event, payload: unknown): void => {
    const { key, value } = payload as SettingsChangedPayload
    if (!(key in DEFAULT_SETTINGS)) throw new Error(`unknown settings key: ${key}`)
    settingsService.set(key as SettingsKey, value as never)
  })
}
