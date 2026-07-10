import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSyntaxPackage, type SyntaxPackageFiles } from '@shared/syntax/load'
import type { Syntax } from '@shared/syntax/model'
import { resolveSyntaxName, type ResolveOptions, type SyntaxMap } from '@shared/syntax/resolver'
import type { SyntaxFilesPayload, SyntaxListItem, UserDataOrigin } from '@shared/ipc/channels'
import { resourcesRoot } from '../resources'

const PACKAGE_SUFFIX = '.cotsyntax'

/** thrown for user-facing failures (bad name, duplicate, missing package) */
export class SyntaxManagerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyntaxManagerError'
  }
}

/** characters Windows forbids in file names (plus path separators) */
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/

function validateName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new SyntaxManagerError('Name cannot be empty.')
  if (trimmed.startsWith('.')) throw new SyntaxManagerError('Name cannot begin with a dot.')
  if (ILLEGAL_NAME_CHARS.test(trimmed)) {
    throw new SyntaxManagerError('Name contains characters that are not allowed.')
  }
  return trimmed
}

/**
 * Syntax library (Swift: SyntaxManager, a SettingFileManaging conformer).
 * Bundled `.cotsyntax` packages in `resources/syntaxes/` are read-only ground
 * truth; user packages live in `<userData>/Syntaxes/` and shadow a bundled
 * package of the same name ("customized"). Deleting a customized syntax
 * restores the bundled original; genuine user syntaxes delete outright.
 *
 * A package is a directory `<name>.cotsyntax/` holding `Info.json`,
 * `Edit.json`, `Completion.json`, `Regex/Highlights.json`, and
 * `Regex/Outlines.json` (all but Info optional).
 *
 * Packaging note for the integrator: electron-builder must copy `resources/`
 * into the app bundle (e.g. an `extraResources` mapping from `resources` to
 * `resources`).
 */
class SyntaxManager {
  private readonly cache = new Map<string, Syntax | null>()
  private syntaxMap: SyntaxMap | null = null

  private get bundledDir(): string {
    return join(resourcesRoot(), 'syntaxes')
  }

  private get userDir(): string {
    return join(app.getPath('userData'), 'Syntaxes')
  }

  private packageDir(name: string): string | null {
    const user = join(this.userDir, `${name}${PACKAGE_SUFFIX}`)
    if (existsSync(join(user, 'Info.json'))) return user
    const bundled = join(this.bundledDir, `${name}${PACKAGE_SUFFIX}`)
    if (existsSync(join(bundled, 'Info.json'))) return bundled
    return null
  }

  private namesIn(dir: string): string[] {
    try {
      return readdirSync(dir)
        .filter((entry) => entry.endsWith(PACKAGE_SUFFIX))
        .map((entry) => entry.slice(0, -PACKAGE_SUFFIX.length))
    } catch {
      return []
    }
  }

  /** All syntax display names (bundled + user), sorted for menus. */
  list(): string[] {
    const names = new Set([...this.namesIn(this.bundledDir), ...this.namesIn(this.userDir)])
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  /** Syntax names with origin + kind, for the settings UI. */
  listDetailed(): SyntaxListItem[] {
    const bundled = new Set(this.namesIn(this.bundledDir))
    const user = new Set(this.namesIn(this.userDir))
    return this.list().map((name) => {
      const origin: UserDataOrigin = user.has(name)
        ? bundled.has(name)
          ? 'customized'
          : 'user'
        : 'bundled'
      return { name, kind: this.get(name)?.kind ?? 'general', origin }
    })
  }

  /** Returns the parsed (and cached) syntax for `name` (user copy wins), or `null`. */
  get(name: string): Syntax | null {
    if (this.cache.has(name)) return this.cache.get(name) ?? null

    let syntax: Syntax | null = null
    const dir = this.packageDir(name)
    if (dir !== null) {
      try {
        syntax = parseSyntaxPackage(name, this.readPackage(dir))
      } catch (error) {
        console.error(`[syntax] failed to load "${name}":`, error)
        syntax = null
      }
    }
    this.cache.set(name, syntax)
    return syntax
  }

  /** Raw package JSON documents for the syntax editor, or `null` when missing. */
  getFiles(name: string): SyntaxFilesPayload | null {
    const dir = this.packageDir(name)
    if (dir === null) return null
    try {
      return this.readPackage(dir)
    } catch {
      return null
    }
  }

  /**
   * Write a user syntax package. Validates that every provided document parses
   * as JSON and that the package as a whole parses into a Syntax.
   * @throws {SyntaxManagerError}
   */
  save(name: string, files: SyntaxFilesPayload): void {
    const valid = validateName(name)
    try {
      parseSyntaxPackage(valid, files)
    } catch (error) {
      throw new SyntaxManagerError(
        `The syntax definition is not valid: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const dir = join(this.userDir, `${valid}${PACKAGE_SUFFIX}`)
    mkdirSync(join(dir, 'Regex'), { recursive: true })
    writeFileSync(join(dir, 'Info.json'), files.info, 'utf8')
    writeOrRemove(join(dir, 'Edit.json'), files.edit)
    writeOrRemove(join(dir, 'Completion.json'), files.completion)
    writeOrRemove(join(dir, 'Regex', 'Highlights.json'), files.highlights)
    writeOrRemove(join(dir, 'Regex', 'Outlines.json'), files.outlines)
    this.invalidate(valid)
  }

  /**
   * Delete the user copy of `name`. For a customized bundled syntax this
   * restores the original; a bundled-only syntax cannot be deleted.
   * @throws {SyntaxManagerError}
   */
  delete(name: string): void {
    const dir = join(this.userDir, `${name}${PACKAGE_SUFFIX}`)
    if (!existsSync(dir)) throw new SyntaxManagerError('This syntax cannot be deleted.')
    rmSync(dir, { recursive: true })
    this.invalidate(name)
  }

  /**
   * Rename a user-created syntax (customized/bundled names are fixed).
   * @throws {SyntaxManagerError}
   */
  rename(name: string, newName: string): void {
    const valid = validateName(newName)
    const item = this.listDetailed().find((entry) => entry.name === name)
    if (!item || item.origin !== 'user') throw new SyntaxManagerError('This syntax cannot be renamed.')
    if (valid === name) return
    if (this.packageDir(valid) !== null) throw new SyntaxManagerError(`“${valid}” already exists.`)
    const files = this.getFiles(name)
    if (files === null) throw new SyntaxManagerError('The syntax could not be read.')
    this.save(valid, files)
    rmSync(join(this.userDir, `${name}${PACKAGE_SUFFIX}`), { recursive: true })
    this.invalidate(name)
  }

  /**
   * Create a new empty user syntax named "Untitled [n]".
   * @returns the new syntax name
   */
  create(): string {
    const existing = new Set(this.list())
    let candidate = 'Untitled'
    for (let n = 2; existing.has(candidate); n++) candidate = `Untitled ${n}`
    this.save(candidate, {
      info: JSON.stringify({ kind: 'general', fileMap: {} }, null, 2),
    })
    return candidate
  }

  /**
   * Duplicate any syntax into a user copy named "<name> copy [n]".
   * @returns the new syntax name
   * @throws {SyntaxManagerError}
   */
  duplicate(name: string): string {
    const files = this.getFiles(name)
    if (files === null) throw new SyntaxManagerError('The syntax could not be read.')
    const existing = new Set(this.list())
    let candidate = `${name} copy`
    for (let n = 2; existing.has(candidate); n++) candidate = `${name} copy ${n}`
    this.save(candidate, files)
    return candidate
  }

  /**
   * Import a `.cotsyntax` package directory as a user syntax.
   * @returns the imported syntax name
   * @throws {SyntaxManagerError}
   */
  importPackage(path: string): string {
    const base = path.split(/[\\/]/).pop() ?? 'Imported'
    const name = base.endsWith(PACKAGE_SUFFIX) ? base.slice(0, -PACKAGE_SUFFIX.length) : base
    if (!existsSync(join(path, 'Info.json'))) {
      throw new SyntaxManagerError('The selected item is not a syntax package.')
    }
    let files: SyntaxFilesPayload
    try {
      files = this.readPackage(path)
    } catch {
      throw new SyntaxManagerError('The package could not be read.')
    }
    this.save(name, files)
    return name
  }

  /** The reverse file map loaded from `SyntaxMap.json`. */
  private getSyntaxMap(): SyntaxMap {
    if (this.syntaxMap !== null) return this.syntaxMap
    let map: SyntaxMap = {}
    try {
      const raw = readFileSync(join(resourcesRoot(), 'SyntaxMap.json'), 'utf8')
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
   * or `null` when nothing matches. User syntaxes participate through their
   * own file maps, which win over the bundled SyntaxMap entries.
   */
  resolveSyntaxName(opts: ResolveOptions): string | null {
    // user/customized file maps take priority over the bundled reverse map
    const userNames = this.namesIn(this.userDir)
    if (opts.filename !== undefined && userNames.length > 0) {
      const lower = opts.filename.toLowerCase()
      const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : null
      for (const name of userNames) {
        const syntax = this.get(name)
        if (!syntax) continue
        if (syntax.filenames.some((fn) => fn.toLowerCase() === lower)) return name
        if (ext !== null && syntax.extensions.some((e) => e.toLowerCase() === ext)) return name
      }
    }
    return resolveSyntaxName(this.getSyntaxMap(), opts, this.list())
  }

  private readPackage(dir: string): SyntaxFilesPayload {
    return {
      info: readFileSync(join(dir, 'Info.json'), 'utf8'),
      edit: readOptional(join(dir, 'Edit.json')),
      completion: readOptional(join(dir, 'Completion.json')),
      highlights: readOptional(join(dir, 'Regex', 'Highlights.json')),
      outlines: readOptional(join(dir, 'Regex', 'Outlines.json')),
    }
  }

  /** Drop caches for one name (or all). */
  invalidate(name?: string): void {
    if (name === undefined) this.cache.clear()
    else this.cache.delete(name)
  }
}

function readOptional(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

function writeOrRemove(path: string, content: string | undefined): void {
  if (content === undefined || content.trim().length === 0) {
    if (existsSync(path)) rmSync(path)
  } else {
    writeFileSync(path, content, 'utf8')
  }
}

export const syntaxManager = new SyntaxManager()
