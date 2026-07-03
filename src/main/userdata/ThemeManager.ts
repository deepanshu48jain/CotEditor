import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseTheme, type Theme } from '@shared/theme/model'
import { resourcesRoot } from '../resources'

const THEME_SUFFIX = '.cottheme'

/**
 * Reads the bundled `.cottheme` files from `resources/themes/` and exposes the
 * theme list, the raw JSON of each theme (the renderer parses it with the shared
 * {@link parseTheme}), and a convenience `parsed()` for main-side callers.
 */
class ThemeManager {
  private names: string[] | null = null
  private readonly rawCache = new Map<string, string | null>()

  private get themesDir(): string {
    return join(resourcesRoot(), 'themes')
  }

  private loadNames(): string[] {
    if (this.names !== null) return this.names
    let entries: string[] = []
    try {
      entries = readdirSync(this.themesDir).filter((n) => n.endsWith(THEME_SUFFIX))
    } catch (error) {
      console.error('[theme] failed to read themes directory:', error)
    }
    this.names = entries
      .map((entry) => entry.slice(0, -THEME_SUFFIX.length))
      .sort((a, b) => a.localeCompare(b))
    return this.names
  }

  /** The bundled theme names, sorted for menus. */
  list(): string[] {
    return [...this.loadNames()]
  }

  /** The raw `.cottheme` JSON string for `name` (cached), or `null` if missing/unreadable. */
  getRaw(name: string): string | null {
    if (this.rawCache.has(name)) return this.rawCache.get(name) ?? null

    let raw: string | null = null
    const path = join(this.themesDir, `${name}${THEME_SUFFIX}`)
    try {
      if (existsSync(path)) raw = readFileSync(path, 'utf8')
    } catch (error) {
      console.error(`[theme] failed to read "${name}":`, error)
    }
    this.rawCache.set(name, raw)
    return raw
  }

  /** The parsed theme for `name`, or `null` when the file is missing. */
  parsed(name: string): Theme | null {
    const raw = this.getRaw(name)
    return raw === null ? null : parseTheme(name, raw)
  }
}

export const themeManager = new ThemeManager()
