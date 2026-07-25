import { DEFAULT_SETTINGS } from './defaults'
import { migrateStoredSettings } from './migrate'
import type { Settings, SettingsKey } from './types'

export const SETTINGS_ARCHIVE_FORMAT = 'coteditor-windows-settings-v1'

export interface SettingsArchive {
  format: typeof SETTINGS_ARCHIVE_FORMAT
  exportedAt: string
  settings: Settings
}

export type SettingsArchiveParseResult =
  | { ok: true; settings: Partial<Settings>; resetMissingToDefault: boolean; warnings: string[] }
  | { ok: false; error: string }

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingsKey[]

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (typeof a !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const aObj = a as Record<string, unknown>
  const bObj = b as Record<string, unknown>
  const aKeys = Object.keys(aObj)
  const bKeys = Object.keys(bObj)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every((key) => deepEqual(aObj[key], bObj[key]))
}

function matchesDefaultShape(value: unknown, defaultValue: unknown): boolean {
  if (defaultValue === null) {
    return (
      value === null ||
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean'
    )
  }
  if (Array.isArray(defaultValue)) return Array.isArray(value)
  if (typeof defaultValue === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (typeof defaultValue === 'object') return isPlainObject(value)
  return typeof value === typeof defaultValue
}

function sanitizeSettings(input: Record<string, unknown>): {
  settings: Partial<Settings>
  warnings: string[]
} {
  const settings: Partial<Settings> = {}
  const warnings: string[] = []
  const known = new Set<string>(SETTING_KEYS)

  for (const key of Object.keys(input)) {
    if (!known.has(key)) warnings.push(`Ignored unknown setting: ${key}`)
  }

  for (const key of SETTING_KEYS) {
    if (!(key in input)) continue
    const value = input[key]
    if (!matchesDefaultShape(value, DEFAULT_SETTINGS[key])) {
      warnings.push(`Ignored invalid value for setting: ${key}`)
      continue
    }
    settings[key] = structuredClone(value) as never
  }

  return { settings, warnings }
}

export function createSettingsArchive(settings: Settings, exportedAt = new Date()): SettingsArchive {
  return {
    format: SETTINGS_ARCHIVE_FORMAT,
    exportedAt: exportedAt.toISOString(),
    settings: structuredClone(settings),
  }
}

export function serializeSettingsArchive(settings: Settings, exportedAt = new Date()): string {
  return `${JSON.stringify(createSettingsArchive(settings, exportedAt), null, 2)}\n`
}

export function parseSettingsArchive(json: string): SettingsArchiveParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return { ok: false, error: 'The selected file is not valid JSON.' }
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'The selected file does not contain a settings object.' }
  }

  const archivedSettings =
    parsed.format === SETTINGS_ARCHIVE_FORMAT && isPlainObject(parsed.settings)
      ? parsed.settings
      : parsed

  const resetMissingToDefault = parsed.format === SETTINGS_ARCHIVE_FORMAT
  // archives exported by older builds carry the pre-migration key shapes
  const { settings, warnings } = sanitizeSettings(migrateStoredSettings(archivedSettings))
  if (Object.keys(settings).length === 0) {
    return { ok: false, error: 'The selected file does not contain any supported settings.' }
  }

  return { ok: true, settings, resetMissingToDefault, warnings }
}

export function settingsDifferingFromDefaults(settings: Settings): Partial<Settings> {
  const overrides: Partial<Settings> = {}
  for (const key of SETTING_KEYS) {
    if (!deepEqual(settings[key], DEFAULT_SETTINGS[key])) {
      overrides[key] = structuredClone(settings[key]) as never
    }
  }
  return overrides
}
