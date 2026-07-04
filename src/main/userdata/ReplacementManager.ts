import { app } from 'electron'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  emptyMultipleReplaceDefinition,
  serializeMultipleReplace,
} from '@shared/find/multipleReplace'

const FILE_EXTENSION = '.cotrpl'
const UNTITLED_BASE = 'Untitled'

/** thrown for user-facing failures (bad name, duplicate, missing file) */
export class ReplacementError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReplacementError'
  }
}

/** characters Windows forbids in file names (plus path separators) */
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/

/**
 * Validates a definition name the way CotEditor's SettingFileManaging does
 * (no empty names, no leading dot) plus the Windows filename rules.
 * Returns the trimmed name.
 *
 * @throws {ReplacementError}
 */
function validateName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new ReplacementError('Name cannot be empty.')
  if (trimmed.startsWith('.')) throw new ReplacementError('Name cannot begin with a dot.')
  if (ILLEGAL_NAME_CHARS.test(trimmed)) {
    throw new ReplacementError('Name contains characters that are not allowed.')
  }
  return trimmed
}

/**
 * CRUD over the user's multiple-replace definitions — the port of
 * `ReplacementManager.swift`. Definitions live as `<name>.cotrpl` JSON files
 * in `<userData>/Replacements/`; there are no bundled definitions.
 *
 * The manager stores/returns *raw JSON strings*: the shared codec
 * (`@shared/find/multipleReplace`) runs in the renderer, keeping main a thin
 * file layer just like the syntax/theme managers.
 */
class ReplacementManager {
  private get directory(): string {
    return join(app.getPath('userData'), 'Replacements')
  }

  private fileFor(name: string): string {
    return join(this.directory, `${name}${FILE_EXTENSION}`)
  }

  /** The saved definition names, sorted like Finder (localized standard). */
  list(): string[] {
    let entries: string[] = []
    try {
      entries = readdirSync(this.directory)
    } catch {
      return [] // no directory yet: no user definitions
    }
    return entries
      .filter((entry) => entry.endsWith(FILE_EXTENSION))
      .map((entry) => entry.slice(0, -FILE_EXTENSION.length))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  }

  /** The raw `.cotrpl` JSON for `name`, or `null` when missing/unreadable. */
  read(name: string): string | null {
    try {
      return readFileSync(this.fileFor(validateName(name)), 'utf8')
    } catch {
      return null
    }
  }

  /**
   * Writes the raw `.cotrpl` JSON under `name` (creating or updating).
   *
   * @throws {ReplacementError} on an invalid name.
   */
  save(name: string, json: string): void {
    const valid = validateName(name)
    mkdirSync(this.directory, { recursive: true })
    writeFileSync(this.fileFor(valid), json, 'utf8')
  }

  /**
   * Renames a definition.
   *
   * @throws {ReplacementError} when the source is missing, the new name is
   *   invalid, or the new name is already taken.
   */
  rename(name: string, newName: string): void {
    const from = validateName(name)
    const to = validateName(newName)
    if (from === to) return
    const fromPath = this.fileFor(from)
    const toPath = this.fileFor(to)
    if (!existsSync(fromPath)) throw new ReplacementError(`“${from}” does not exist.`)
    // case-only renames are fine on the case-insensitive file system
    if (existsSync(toPath) && from.toLowerCase() !== to.toLowerCase()) {
      throw new ReplacementError(`The name “${to}” is already taken.`)
    }
    renameSync(fromPath, toPath)
  }

  /**
   * Deletes a definition.
   *
   * @throws {ReplacementError} when the definition does not exist.
   */
  delete(name: string): void {
    const valid = validateName(name)
    const path = this.fileFor(valid)
    if (!existsSync(path)) throw new ReplacementError(`“${valid}” does not exist.`)
    rmSync(path)
  }

  /**
   * Creates a new empty definition under a unique untitled name
   * ("Untitled", "Untitled 2", …) and returns that name.
   */
  createUntitled(): string {
    const used = new Set(this.list())
    let name = UNTITLED_BASE
    for (let n = 2; used.has(name); n += 1) name = `${UNTITLED_BASE} ${n}`
    this.save(name, serializeMultipleReplace(emptyMultipleReplaceDefinition()))
    return name
  }
}

export const replacementManager = new ReplacementManager()
