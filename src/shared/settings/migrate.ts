/**
 * Forward migrations for settings written by older builds.
 *
 * Pure functions over the raw stored object (settings.json, or the settings
 * payload of an exported archive), applied before the values are matched
 * against the current schema. Unknown/malformed input is dropped rather than
 * throwing: a broken key must never cost the user every other setting.
 */

import type { FileScope } from '../find/fileScope'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** a stored value shaped like a FileScope (name + conditions); tolerates missing matchAll */
function parseFileScope(value: unknown): FileScope | null {
  if (!isPlainObject(value)) return null
  if (typeof value.name !== 'string' || value.name === '') return null
  return {
    name: value.name,
    matchAll: value.matchAll !== false,
    conditions: Array.isArray(value.conditions) ? (value.conditions as FileScope['conditions']) : [],
  }
}

/** `name`, then `name 2`, `name 3`, … until free (mirrors the scope editor's naming) */
function uniqueName(taken: Set<string>, base: string): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`
    if (!taken.has(candidate)) return candidate
  }
}

/**
 * v1.18 stored Folder Find scopes as an ordered `fileScopes` array; upstream
 * keys them by name (`folderFindSavedScopes`). Duplicate names get a numeric
 * suffix so no scope is silently lost.
 */
export function fileScopesToSavedScopes(value: unknown): Record<string, FileScope> {
  if (!Array.isArray(value)) return {}
  const saved: Record<string, FileScope> = {}
  const taken = new Set<string>()
  for (const entry of value) {
    const scope = parseFileScope(entry)
    if (!scope) continue
    const name = uniqueName(taken, scope.name)
    taken.add(name)
    saved[name] = { ...scope, name }
  }
  return saved
}

/**
 * Rewrite a raw stored settings object into the current schema. Returns a new
 * object; the input is left untouched. Safe to run on already-migrated data.
 */
export function migrateStoredSettings(stored: Record<string, unknown>): Record<string, unknown> {
  const migrated: Record<string, unknown> = { ...stored }

  // fileScopes: FileScope[] -> folderFindSavedScopes: Record<name, FileScope>
  if ('fileScopes' in migrated) {
    if (!isPlainObject(migrated.folderFindSavedScopes)) {
      const saved = fileScopesToSavedScopes(migrated.fileScopes)
      if (Object.keys(saved).length > 0) migrated.folderFindSavedScopes = saved
    }
    delete migrated.fileScopes
  }

  return migrated
}
