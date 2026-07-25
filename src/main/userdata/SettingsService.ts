import { app, BrowserWindow } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Push } from '@shared/ipc/channels'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import {
  deepEqual,
  parseSettingsArchive,
  serializeSettingsArchive,
  settingsDifferingFromDefaults,
} from '@shared/settings/archive'
import { migrateStoredSettings } from '@shared/settings/migrate'
import type { Settings, SettingsKey } from '@shared/settings/types'

const SAVE_DEBOUNCE_MS = 300

type ChangeListener = (key: SettingsKey, value: Settings[SettingsKey]) => void

/**
 * Persists user settings to <userData>/settings.json.
 * Only values differing from DEFAULT_SETTINGS are written to disk.
 */
class SettingsService {
  private overrides: Partial<Settings> = {}
  private loaded = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<ChangeListener>()

  constructor() {
    app.on('will-quit', () => this.flush())
  }

  private get filePath(): string {
    return join(app.getPath('userData'), 'settings.json')
  }

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    if (!existsSync(this.filePath)) return
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new TypeError('settings.json root is not an object')
      }
    } catch (error) {
      // preserve the broken file for inspection and start from defaults
      try {
        copyFileSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
      } catch {
        // the backup is best-effort only
      }
      console.error('[settings] failed to read settings.json; starting fresh:', error)
      return
    }
    const stored = migrateStoredSettings(parsed as Record<string, unknown>)
    for (const key of Object.keys(DEFAULT_SETTINGS) as SettingsKey[]) {
      if (!(key in stored)) continue
      const value = stored[key]
      if (deepEqual(value, DEFAULT_SETTINGS[key])) continue
      this.overrides[key] = value as never
    }
  }

  getAll(): Settings {
    this.ensureLoaded()
    return structuredClone({ ...DEFAULT_SETTINGS, ...this.overrides })
  }

  get<K extends SettingsKey>(key: K): Settings[K] {
    this.ensureLoaded()
    const override = this.overrides[key]
    return structuredClone(override !== undefined ? (override as Settings[K]) : DEFAULT_SETTINGS[key])
  }

  set<K extends SettingsKey>(key: K, value: Settings[K]): void {
    this.ensureLoaded()
    if (deepEqual(value, this.get(key))) return
    if (deepEqual(value, DEFAULT_SETTINGS[key])) {
      delete this.overrides[key]
    } else {
      this.overrides[key] = structuredClone(value)
    }
    this.scheduleSave()
    this.broadcast(key, value)
    for (const listener of this.listeners) listener(key, value)
  }

  exportArchiveJSON(): string {
    return serializeSettingsArchive(this.getAll())
  }

  importArchiveJSON(json: string): { ok: true; imported: number; warnings: string[] } | { ok: false; error: string } {
    const parsed = parseSettingsArchive(json)
    if (!parsed.ok) return parsed

    let imported = 0
    const incoming = parsed.settings
    for (const key of Object.keys(DEFAULT_SETTINGS) as SettingsKey[]) {
      if (!(key in incoming) && !parsed.resetMissingToDefault) continue
      const value = key in incoming ? incoming[key] : DEFAULT_SETTINGS[key]
      if (value === undefined || deepEqual(value, this.get(key))) continue
      this.set(key, value as never)
      imported += 1
    }
    this.flush()
    return { ok: true, imported, warnings: parsed.warnings }
  }

  /** registers a main-process change listener; returns an unsubscribe function */
  onDidChange(listener: ChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** writes any pending changes immediately */
  flush(): void {
    if (this.saveTimer === null) return
    clearTimeout(this.saveTimer)
    this.saveTimer = null
    this.save()
  }

  private broadcast(key: SettingsKey, value: unknown): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(Push.settingsChanged, { key, value })
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.save()
    }, SAVE_DEBOUNCE_MS)
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmpPath = `${this.filePath}.tmp`
      writeFileSync(tmpPath, JSON.stringify(settingsDifferingFromDefaults(this.getAll()), null, 2), 'utf8')
      renameSync(tmpPath, this.filePath)
    } catch (error) {
      console.error('[settings] failed to save settings.json:', error)
    }
  }
}

export const settingsService = new SettingsService()
