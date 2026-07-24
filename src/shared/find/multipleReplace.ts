/**
 * Multiple Replace — the port of CotEditor's `MultipleReplace.swift` and
 * `MultipleReplace+Codable.swift` (Packages/EditorCore/Sources/TextFind).
 *
 * A definition (`.cotrpl` file) is an ordered list of replacement rules plus
 * shared settings. Rules are applied sequentially: each enabled rule searches
 * the *output* of the previous one. Invalid rules (empty find string, regex
 * that does not compile) are silently skipped, exactly like the original.
 *
 * The JSON codec reproduces the upstream `Codable` conformance byte-for-key:
 * `usesRegularExpression` / `ignoresCase` are only written when `true`,
 * `isEnabled` only when `false`, `description` only when present; the settings
 * carry the raw `String.CompareOptions` / `NSRegularExpression.Options`
 * bitmasks and always write all four keys.
 */

import { RegexCompileError } from '@shared/syntax/regexTranslate'
import { TextFind } from './textFind'
import type { FindOptions } from './types'

// MARK: Model

/** One replacement rule (port of `MultipleReplace.Replacement`). */
export interface Replacement {
  findString: string
  replacementString: string
  /** default `false` */
  usesRegularExpression?: boolean
  /** default `false` */
  ignoresCase?: boolean
  /** default `true` */
  isEnabled?: boolean
  description?: string
}

/**
 * Shared options (port of `MultipleReplace.Settings`). The two option fields
 * are the raw Cocoa bitmasks, passed through the codec untouched so files
 * round-trip with macOS CotEditor.
 */
export interface MultipleReplaceSettings {
  /** raw `String.CompareOptions` bitmask; default `0` */
  textualOptions?: number
  /** raw `NSRegularExpression.Options` bitmask; default `.anchorsMatchLines` (16) */
  regexOptions?: number
  /** default `false` */
  matchesFullWord?: boolean
  /** default `true` (upstream initializer default) */
  unescapesReplacementString?: boolean
}

export interface MultipleReplaceDefinition {
  replacements: Replacement[]
  settings: MultipleReplaceSettings
}

/** `String.CompareOptions` raw values used by the textual mode. */
export const TextualOption = {
  caseInsensitive: 1,
  literal: 2,
  diacriticInsensitive: 128,
  widthInsensitive: 256,
} as const

/** `NSRegularExpression.Options` raw values used by the regex mode. */
export const RegexOption = {
  caseInsensitive: 1,
  dotMatchesLineSeparators: 8,
  anchorsMatchLines: 16,
  useUnicodeWordBoundaries: 64,
} as const

/** The settings a fresh definition starts with (upstream `Settings.init()`). */
export function defaultMultipleReplaceSettings(): MultipleReplaceSettings {
  return {
    textualOptions: 0,
    regexOptions: RegexOption.anchorsMatchLines,
    matchesFullWord: false,
    unescapesReplacementString: true,
  }
}

/** A fresh empty definition (what Create New writes to disk). */
export function emptyMultipleReplaceDefinition(): MultipleReplaceDefinition {
  return { replacements: [], settings: defaultMultipleReplaceSettings() }
}

/** A fresh empty rule (what the + button appends). */
export function emptyReplacement(): Replacement {
  return { findString: '', replacementString: '', isEnabled: true }
}

// MARK: Codec

/** Thrown by {@link parseMultipleReplace} on structurally invalid JSON. */
export class MultipleReplaceParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MultipleReplaceParseError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function decodeString(obj: Record<string, unknown>, key: string, where: string): string {
  const value = obj[key]
  if (typeof value !== 'string') {
    throw new MultipleReplaceParseError(`${where}: "${key}" must be a string`)
  }
  return value
}

function decodeOptionalBool(
  obj: Record<string, unknown>,
  key: string,
  fallback: boolean,
  where: string,
): boolean {
  const value = obj[key]
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new MultipleReplaceParseError(`${where}: "${key}" must be a boolean`)
  }
  return value
}

function decodeNumber(obj: Record<string, unknown>, key: string, where: string): number {
  const value = obj[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new MultipleReplaceParseError(`${where}: "${key}" must be a number`)
  }
  return value
}

/**
 * Decodes a `.cotrpl` JSON document. Mirrors the upstream decoder exactly:
 * `findString` / `replacementString` and the two settings bitmasks are
 * required; `usesRegularExpression` / `ignoresCase` / `matchesFullWord`
 * default to `false`, `isEnabled` to `true`, and — matching the Swift
 * `decodeIfPresent ?? false` — `unescapesReplacementString` to `false`.
 *
 * @throws {MultipleReplaceParseError}
 */
export function parseMultipleReplace(json: string): MultipleReplaceDefinition {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    throw new MultipleReplaceParseError(
      `not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!isRecord(parsed)) throw new MultipleReplaceParseError('root must be an object')

  const rawReplacements = parsed.replacements
  if (!Array.isArray(rawReplacements)) {
    throw new MultipleReplaceParseError('"replacements" must be an array')
  }
  const replacements = rawReplacements.map((raw, index): Replacement => {
    const where = `replacements[${index}]`
    if (!isRecord(raw)) throw new MultipleReplaceParseError(`${where} must be an object`)
    const description = raw.description
    if (description !== undefined && typeof description !== 'string') {
      throw new MultipleReplaceParseError(`${where}: "description" must be a string`)
    }
    const replacement: Replacement = {
      findString: decodeString(raw, 'findString', where),
      replacementString: decodeString(raw, 'replacementString', where),
      usesRegularExpression: decodeOptionalBool(raw, 'usesRegularExpression', false, where),
      ignoresCase: decodeOptionalBool(raw, 'ignoresCase', false, where),
      isEnabled: decodeOptionalBool(raw, 'isEnabled', true, where),
    }
    if (description !== undefined) replacement.description = description
    return replacement
  })

  const rawSettings = parsed.settings
  if (!isRecord(rawSettings)) throw new MultipleReplaceParseError('"settings" must be an object')
  const settings: MultipleReplaceSettings = {
    textualOptions: decodeNumber(rawSettings, 'textualOptions', 'settings'),
    regexOptions: decodeNumber(rawSettings, 'regexOptions', 'settings'),
    matchesFullWord: decodeOptionalBool(rawSettings, 'matchesFullWord', false, 'settings'),
    unescapesReplacementString: decodeOptionalBool(
      rawSettings,
      'unescapesReplacementString',
      false,
      'settings',
    ),
  }

  return { replacements, settings }
}

/**
 * Encodes a definition to `.cotrpl` JSON, omitting rule flags at their
 * defaults exactly like the upstream encoder (`usesRegularExpression` /
 * `ignoresCase` only when `true`, `isEnabled` only when `false`,
 * `description` only when present; settings always write all four keys).
 */
export function serializeMultipleReplace(definition: MultipleReplaceDefinition): string {
  const replacements = definition.replacements.map((rule) => {
    const encoded: Record<string, unknown> = {
      findString: rule.findString,
      replacementString: rule.replacementString,
    }
    if (rule.usesRegularExpression === true) encoded.usesRegularExpression = true
    if (rule.ignoresCase === true) encoded.ignoresCase = true
    if (rule.isEnabled === false) encoded.isEnabled = false
    if (rule.description !== undefined) encoded.description = rule.description
    return encoded
  })
  const settings = definition.settings
  const encoded = {
    replacements,
    settings: {
      textualOptions: settings.textualOptions ?? 0,
      regexOptions: settings.regexOptions ?? RegexOption.anchorsMatchLines,
      matchesFullWord: settings.matchesFullWord ?? false,
      unescapesReplacementString: settings.unescapesReplacementString ?? true,
    },
  }
  return JSON.stringify(encoded, null, 2)
}

// MARK: Import

/** The representation recognized by {@link parseMultipleReplaceImport}. */
export type MultipleReplaceImportFormat = 'definition' | 'rules-json' | 'tsv'

/** A parsed definition import, suitable for the Multiple Replace editor. */
export interface MultipleReplaceImport {
  format: MultipleReplaceImportFormat
  /**
   * A complete definition for `.cotrpl` JSON; a default-settings definition
   * containing only the imported rules for JSON arrays and TSV.
   */
  definition: MultipleReplaceDefinition
}

function parseReplacementArray(raw: unknown): Replacement[] {
  // Reuse the file decoder so clipboard JSON obeys exactly the same rule
  // validation/defaults as a saved `.cotrpl` document.
  return parseMultipleReplace(
    JSON.stringify({ replacements: raw, settings: defaultMultipleReplaceSettings() }),
  ).replacements
}

function isTsvHeader(columns: string[]): boolean {
  if (columns.length !== 2) return false
  const normalized = columns.map((column) => column.trim().toLocaleLowerCase())
  return (
    (normalized[0] === 'find' || normalized[0] === 'find string') &&
    (normalized[1] === 'replace' ||
      normalized[1] === 'replacement' ||
      normalized[1] === 'replacement string')
  )
}

/**
 * Decodes rule data pasted into the definition editor.
 *
 * - Complete `.cotrpl` JSON (an object with `settings`) remains a complete
 *   definition.
 * - A JSON array is a concise list of replacement objects.
 * - TSV is two columns: find string, then replacement string. It tolerates a
 *   UTF-8 BOM, LF or CRLF, one conventional header row, and trailing blank
 *   lines. Every nonblank data row must have exactly two columns so a literal
 *   tab is never silently discarded.
 *
 * @throws {MultipleReplaceParseError} when the input is not a supported import.
 */
export function parseMultipleReplaceImport(text: string): MultipleReplaceImport {
  const source = text.replace(/^\uFEFF/, '')
  const trimmed = source.trim()
  if (trimmed.length === 0) throw new MultipleReplaceParseError('No replacement rules to import.')

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (error) {
      throw new MultipleReplaceParseError(
        `not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (Array.isArray(parsed)) {
      return {
        format: 'rules-json',
        definition: {
          replacements: parseReplacementArray(parsed),
          settings: defaultMultipleReplaceSettings(),
        },
      }
    }
    if (!isRecord(parsed)) throw new MultipleReplaceParseError('JSON import must be an object or array.')
    if (parsed.settings !== undefined) {
      return { format: 'definition', definition: parseMultipleReplace(trimmed) }
    }
    if (!Array.isArray(parsed.replacements)) {
      throw new MultipleReplaceParseError('JSON import must contain a "replacements" array.')
    }
    return {
      format: 'rules-json',
      definition: {
        replacements: parseReplacementArray(parsed.replacements),
        settings: defaultMultipleReplaceSettings(),
      },
    }
  }

  const replacements: Replacement[] = []
  const rows = source.split(/\r\n?|\n/)
  while (rows.at(-1) === '') rows.pop()
  let seenDataRow = false
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? ''
    if (row.length === 0) continue
    const columns = row.split('\t')
    // the header is the first NON-BLANK row, not necessarily row 0: a
    // spreadsheet copy can lead with blank lines
    if (!seenDataRow && isTsvHeader(columns)) {
      seenDataRow = true
      continue
    }
    seenDataRow = true
    if (columns.length !== 2) {
      throw new MultipleReplaceParseError(
        `TSV row ${index + 1} must contain exactly two tab-separated columns.`,
      )
    }
    replacements.push({
      findString: columns[0] ?? '',
      replacementString: columns[1] ?? '',
      isEnabled: true,
    })
  }
  if (replacements.length === 0) throw new MultipleReplaceParseError('No replacement rules to import.')
  return {
    format: 'tsv',
    definition: { replacements, settings: defaultMultipleReplaceSettings() },
  }
}

// MARK: Export

/** Result of {@link serializeMultipleReplaceTsv}. */
export interface MultipleReplaceTsvExport {
  /** `findString \t replacementString` rows, `\n`-joined, with NO header row */
  tsv: string
  /** number of rules written to the TSV */
  exported: number
  /** rules dropped because a string held a tab/newline the importer cannot restore */
  skipped: number
}

/**
 * Serializes a definition's rules to the two-column TSV that
 * {@link parseMultipleReplaceImport} reads back — `findString \t
 * replacementString`, one rule per `\n`-joined row, with no header. The
 * importer never unescapes, so a rule whose find or replacement string contains
 * a tab or a newline cannot round-trip; those rows are skipped and counted
 * rather than corrupting the column/row structure. Disabled/regex/description
 * metadata is intentionally lost, matching the lossy two-column format.
 */
export function serializeMultipleReplaceTsv(
  definition: MultipleReplaceDefinition,
): MultipleReplaceTsvExport {
  const rows: string[] = []
  let skipped = 0
  for (const rule of definition.replacements) {
    if (/[\t\r\n]/.test(rule.findString) || /[\t\r\n]/.test(rule.replacementString)) {
      skipped += 1
      continue
    }
    rows.push(`${rule.findString}\t${rule.replacementString}`)
  }
  return { tsv: rows.join('\n'), exported: rows.length, skipped }
}

// MARK: Apply

/**
 * The {@link FindOptions} for one rule — port of `Replacement.mode(settings:)`:
 * regex/case flags come from the rule, everything else from the settings'
 * bitmasks (a `caseInsensitive` bit in either bitmask also wins, as the
 * upstream `union` implies). Wrap and in-selection are always off.
 */
export function findOptionsForRule(
  rule: Replacement,
  settings: MultipleReplaceSettings,
): FindOptions {
  const textual = settings.textualOptions ?? 0
  const regex = settings.regexOptions ?? RegexOption.anchorsMatchLines
  const usesRegex = rule.usesRegularExpression === true
  const optionCase = usesRegex
    ? (regex & RegexOption.caseInsensitive) !== 0
    : (textual & TextualOption.caseInsensitive) !== 0
  return {
    usesRegex,
    ignoresCase: rule.ignoresCase === true || optionCase,
    inSelection: false,
    wraps: false,
    matchesFullWord: settings.matchesFullWord === true,
    literal: (textual & TextualOption.literal) !== 0,
    ignoresDiacritics: (textual & TextualOption.diacriticInsensitive) !== 0,
    ignoresWidth: (textual & TextualOption.widthInsensitive) !== 0,
    dotMatchesLineSeparators: (regex & RegexOption.dotMatchesLineSeparators) !== 0,
    anchorsMatchLines: (regex & RegexOption.anchorsMatchLines) !== 0,
    usesUnicodeBoundaries: (regex & RegexOption.useUnicodeWordBoundaries) !== 0,
    unescapesReplacement: settings.unescapesReplacementString ?? true,
  }
}

export interface MultipleReplaceResult {
  text: string
  /** total number of replaced matches across all rules */
  count: number
  /** replacements per rule, indexed like `definition.replacements` (disabled/invalid = 0) */
  perRule: number[]
}

function applyChanges(
  text: string,
  changes: { from: number; to: number; insert: string }[],
): string {
  let out = ''
  let last = 0
  for (const change of changes) {
    out += text.slice(last, change.from) + change.insert
    last = change.to
  }
  return out + text.slice(last)
}

/**
 * Batch-replaces `text` — port of `MultipleReplace.replace(string:...)`.
 * Enabled rules run in order, each over the output of the previous one;
 * rules with an empty find string or an uncompilable regex are skipped
 * silently (their `perRule` entry is 0).
 */
export function applyMultipleReplace(
  text: string,
  definition: MultipleReplaceDefinition,
): MultipleReplaceResult {
  let current = text
  let total = 0
  const perRule: number[] = []
  for (const rule of definition.replacements) {
    if (rule.isEnabled === false || rule.findString.length === 0) {
      perRule.push(0)
      continue
    }
    let textFind: TextFind
    try {
      textFind = new TextFind(current, rule.findString, findOptionsForRule(rule, definition.settings))
    } catch {
      perRule.push(0) // invalid rules are just ignored
      continue
    }
    const { changes, count } = textFind.replaceAll(rule.replacementString)
    if (count > 0) current = applyChanges(current, changes)
    perRule.push(count)
    total += count
  }
  return { text: current, count: total, perRule }
}

export interface MultipleFindResult {
  /** all match ranges over the *original* text, in rule order */
  ranges: { from: number; to: number }[]
  /** matches per rule, indexed like `definition.replacements` (disabled/invalid = 0) */
  perRule: number[]
}

/**
 * Batch-finds without replacing — port of `MultipleReplace.find(string:...)`.
 * Every enabled rule searches the same (original) text.
 */
export function findAllMultipleReplace(
  text: string,
  definition: MultipleReplaceDefinition,
): MultipleFindResult {
  const ranges: { from: number; to: number }[] = []
  const perRule: number[] = []
  for (const rule of definition.replacements) {
    if (rule.isEnabled === false || rule.findString.length === 0) {
      perRule.push(0)
      continue
    }
    let textFind: TextFind
    try {
      textFind = new TextFind(text, rule.findString, findOptionsForRule(rule, definition.settings))
    } catch {
      perRule.push(0)
      continue
    }
    const matches = textFind.findAll()
    for (const match of matches) ranges.push({ from: match.from, to: match.to })
    perRule.push(matches.length)
  }
  return { ranges, perRule }
}

// MARK: Validation

/**
 * Validates every rule (port of `Replacement.validate(regexOptions:)`):
 * returns one entry per rule — `null` when valid, else a human-readable
 * error ("Empty find string" or the regex compile failure).
 */
export function validateMultipleReplace(definition: MultipleReplaceDefinition): (string | null)[] {
  return definition.replacements.map((rule) => {
    if (rule.findString.length === 0) return 'Empty find string'
    if (rule.usesRegularExpression === true) {
      try {
        new TextFind('', rule.findString, findOptionsForRule(rule, definition.settings))
      } catch (error) {
        if (error instanceof RegexCompileError) {
          const cause = error.cause instanceof Error ? `: ${error.cause.message}` : ''
          return `Invalid regular expression${cause}`
        }
        return 'Invalid regular expression'
      }
    }
    return null
  })
}
