import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseTheme, type Theme } from '@shared/theme/model'
import type { ThemeListItem, UserDataOrigin } from '@shared/ipc/channels'
import { resourcesRoot } from '../resources'

const THEME_SUFFIX = '.cottheme'

/** thrown for user-facing failures (bad name, duplicate, missing file) */
export class ThemeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ThemeError'
  }
}

/** characters Windows forbids in file names (plus path separators) */
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/

function validateName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new ThemeError('Name cannot be empty.')
  if (trimmed.startsWith('.')) throw new ThemeError('Name cannot begin with a dot.')
  if (ILLEGAL_NAME_CHARS.test(trimmed)) {
    throw new ThemeError('Name contains characters that are not allowed.')
  }
  return trimmed
}

/**
 * Theme library (Swift: ThemeManager, a SettingFileManaging conformer).
 * Bundled `.cottheme` files in `resources/themes/` are read-only ground truth;
 * user themes live in `<userData>/Themes/` and shadow a bundled theme of the
 * same name ("customized"). Deleting a customized theme restores the bundled
 * original; genuine user themes delete outright.
 */
class ThemeManager {
  private readonly cache = new Map<string, string | null>()

  private get bundledDir(): string {
    return join(resourcesRoot(), 'themes')
  }

  private get userDir(): string {
    return join(app.getPath('userData'), 'Themes')
  }

  private bundledFile(name: string): string {
    return join(this.bundledDir, `${name}${THEME_SUFFIX}`)
  }

  private userFile(name: string): string {
    return join(this.userDir, `${name}${THEME_SUFFIX}`)
  }

  private namesIn(dir: string): string[] {
    try {
      return readdirSync(dir)
        .filter((entry) => entry.endsWith(THEME_SUFFIX))
        .map((entry) => entry.slice(0, -THEME_SUFFIX.length))
    } catch {
      return []
    }
  }

  /** All theme names (bundled + user), sorted for menus. */
  list(): string[] {
    return this.listDetailed().map((item) => item.name)
  }

  /** Theme names with their origin, for the settings UI. */
  listDetailed(): ThemeListItem[] {
    const bundled = new Set(this.namesIn(this.bundledDir))
    const user = new Set(this.namesIn(this.userDir))
    const names = [...new Set([...bundled, ...user])].sort((a, b) => a.localeCompare(b))
    return names.map((name) => {
      const origin: UserDataOrigin = user.has(name)
        ? bundled.has(name)
          ? 'customized'
          : 'user'
        : 'bundled'
      return { name, origin }
    })
  }

  /** The raw `.cottheme` JSON for `name` (user copy wins), or `null` when missing. */
  getRaw(name: string): string | null {
    if (this.cache.has(name)) return this.cache.get(name) ?? null
    let raw: string | null = null
    for (const path of [this.userFile(name), this.bundledFile(name)]) {
      try {
        if (existsSync(path)) {
          raw = readFileSync(path, 'utf8')
          break
        }
      } catch (error) {
        console.error(`[theme] failed to read "${name}":`, error)
      }
    }
    this.cache.set(name, raw)
    return raw
  }

  /** The parsed theme for `name`, or `null` when the file is missing. */
  parsed(name: string): Theme | null {
    const raw = this.getRaw(name)
    return raw === null ? null : parseTheme(name, raw)
  }

  /**
   * Write a user theme. Validates the JSON parses before persisting.
   * @throws {ThemeError}
   */
  save(name: string, json: string): void {
    const valid = validateName(name)
    try {
      JSON.parse(json)
    } catch {
      throw new ThemeError('The theme data is not valid JSON.')
    }
    mkdirSync(this.userDir, { recursive: true })
    writeFileSync(this.userFile(valid), json, 'utf8')
    this.cache.delete(valid)
  }

  /**
   * Delete the user copy of `name`. For a customized bundled theme this
   * restores the original; a bundled-only theme cannot be deleted.
   * @throws {ThemeError}
   */
  delete(name: string): void {
    const path = this.userFile(name)
    if (!existsSync(path)) throw new ThemeError('This theme cannot be deleted.')
    rmSync(path)
    this.cache.delete(name)
  }

  /**
   * Rename a user-created theme (customized/bundled names are fixed).
   * @throws {ThemeError}
   */
  rename(name: string, newName: string): void {
    const valid = validateName(newName)
    const item = this.listDetailed().find((entry) => entry.name === name)
    if (!item || item.origin !== 'user') throw new ThemeError('This theme cannot be renamed.')
    if (valid === name) return
    if (this.getRaw(valid) !== null) throw new ThemeError(`“${valid}” already exists.`)
    const raw = this.getRaw(name)
    if (raw === null) throw new ThemeError('The theme could not be read.')
    this.save(valid, raw)
    rmSync(this.userFile(name))
    this.cache.delete(name)
  }

  /**
   * Duplicate any theme into a user copy named "<name> copy [n]".
   * @returns the new theme name
   * @throws {ThemeError}
   */
  duplicate(name: string): string {
    const raw = this.getRaw(name)
    if (raw === null) throw new ThemeError('The theme could not be read.')
    const existing = new Set(this.list())
    let candidate = `${name} copy`
    for (let n = 2; existing.has(candidate); n++) candidate = `${name} copy ${n}`
    this.save(candidate, raw)
    return candidate
  }

  /**
   * Import a `.cottheme` file as a user theme (named after the file).
   * @returns the imported theme name
   * @throws {ThemeError}
   */
  importFile(path: string): string {
    let raw: string
    try {
      raw = readFileSync(path, 'utf8')
    } catch {
      throw new ThemeError('The file could not be read.')
    }
    const base = path.split(/[\\/]/).pop() ?? 'Imported'
    const name = base.endsWith(THEME_SUFFIX) ? base.slice(0, -THEME_SUFFIX.length) : base
    this.save(name, raw)
    return name
  }

  /** Drop caches (tests). */
  invalidate(): void {
    this.cache.clear()
  }
}

export const themeManager = new ThemeManager()
