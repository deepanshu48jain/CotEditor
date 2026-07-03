import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSyntaxPackage, type SyntaxPackageFiles } from '@shared/syntax/load'
import type { Syntax } from '@shared/syntax/model'
import { resolveSyntaxName, type ResolveOptions, type SyntaxMap } from '@shared/syntax/resolver'
import { resourcesRoot } from '../resources'

const PACKAGE_SUFFIX = '.cotsyntax'

/**
 * Reads the bundled `.cotsyntax` packages and `SyntaxMap.json` from `resources/`,
 * parses them via the pure {@link parseSyntaxPackage}, and exposes the syntax
 * list, per-name lookup (cached), and the file -> syntax resolver.
 *
 * Packaging note for the integrator: electron-builder must copy `resources/`
 * into the app bundle (e.g. an `extraResources` mapping from `resources` to
 * `resources`). In development the folder is read from the project root via
 * `app.getAppPath()`; when packaged it is read from `process.resourcesPath`.
 */
class SyntaxManager {
  private names: string[] | null = null
  private readonly cache = new Map<string, Syntax | null>()
  private syntaxMap: SyntaxMap | null = null

  private get syntaxesDir(): string {
    return join(resourcesRoot(), 'syntaxes')
  }

  private loadNames(): string[] {
    if (this.names !== null) return this.names
    let entries: string[] = []
    try {
      entries = readdirSync(this.syntaxesDir).filter((n) => n.endsWith(PACKAGE_SUFFIX))
    } catch (error) {
      console.error('[syntax] failed to read syntaxes directory:', error)
    }
    this.names = entries
      .map((entry) => entry.slice(0, -PACKAGE_SUFFIX.length))
      .sort((a, b) => a.localeCompare(b))
    return this.names
  }

  /** The bundled syntax display names, sorted for menus. */
  list(): string[] {
    return [...this.loadNames()]
  }

  /** Returns the parsed (and cached) syntax for `name`, or `null` if missing/invalid. */
  get(name: string): Syntax | null {
    if (this.cache.has(name)) return this.cache.get(name) ?? null

    const dir = join(this.syntaxesDir, `${name}${PACKAGE_SUFFIX}`)
    let syntax: Syntax | null = null
    try {
      const infoPath = join(dir, 'Info.json')
      if (existsSync(infoPath)) {
        const files: SyntaxPackageFiles = {
          info: readFileSync(infoPath, 'utf8'),
          edit: readOptional(join(dir, 'Edit.json')),
          completion: readOptional(join(dir, 'Completion.json')),
          highlights: readOptional(join(dir, 'Regex', 'Highlights.json')),
          outlines: readOptional(join(dir, 'Regex', 'Outlines.json')),
        }
        syntax = parseSyntaxPackage(name, files)
      }
    } catch (error) {
      console.error(`[syntax] failed to load "${name}":`, error)
      syntax = null
    }
    this.cache.set(name, syntax)
    return syntax
  }

  /** The reverse file map loaded from `SyntaxMap.json`. */
  private getSyntaxMap(): SyntaxMap {
    if (this.syntaxMap !== null) return this.syntaxMap
    let map: SyntaxMap = {}
    try {
      const raw = readFileSync(join(resourcesRoot(), "SyntaxMap.json"), "utf8")
      const parsed: unknown = JSON.parse(raw)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = parsed as SyntaxMap
      }
    } catch (error) {
      console.error('[syntax] failed to read SyntaxMap.json:', error)
    }
    this.syntaxMap = map
    return map
  }

  /**
   * Resolves the syntax name for a file from its name and/or leading content,
   * or `null` when nothing matches. Bundled syntaxes are the whole priority
   * order for now (all `localeCompare`-sorted); user syntaxes would prepend here.
   */
  resolveSyntaxName(opts: ResolveOptions): string | null {
    return resolveSyntaxName(this.getSyntaxMap(), opts, this.loadNames())
  }
}

function readOptional(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

export const syntaxManager = new SyntaxManager()
