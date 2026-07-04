/**
 * Pure parser that turns the raw JSON files of a `.cotsyntax` package into a
 * normalized {@link Syntax}. It takes JSON *strings* (not file paths) so it can
 * be unit-tested without touching the filesystem; the main process reads the
 * folders and hands the strings here.
 *
 * Ports `Syntax+FileWrapper.swift` and `Syntax+Codable.swift` field-for-field.
 */

import {
  parseOutlineKind,
  TERM_TYPES,
  type CommentDelimiters,
  type HighlightRule,
  type IndentDelimiter,
  type Indentation,
  type OutlineRule,
  type PairDelimiter,
  type Syntax,
  type SyntaxTermType,
} from './model'

/** The raw JSON text of each file in a syntax package. Missing files are `undefined`. */
export interface SyntaxPackageFiles {
  info: string
  edit?: string
  completion?: string
  highlights?: string
  outlines?: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function asStringArray(value: unknown): string[] {
  return asArray(value).filter((v): v is string => typeof v === 'string')
}

function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined
  return JSON.parse(text)
}

function normalizeHighlight(raw: unknown): HighlightRule | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const rule: HighlightRule = { begin: asString(record.begin) ?? '' }
  const end = asString(record.end)
  if (end !== undefined) rule.end = end
  if (record.regularExpression === true) rule.regularExpression = true
  if (record.ignoreCase === true) rule.ignoreCase = true
  if (record.isMultiline === true) rule.isMultiline = true
  return rule
}

function normalizeHighlights(raw: unknown): Partial<Record<SyntaxTermType, HighlightRule[]>> {
  const record = asRecord(raw)
  if (record === undefined) return {}

  const highlights: Partial<Record<SyntaxTermType, HighlightRule[]>> = {}
  for (const type of TERM_TYPES) {
    if (!(type in record)) continue
    const rules = asArray(record[type])
      .map(normalizeHighlight)
      .filter((rule): rule is HighlightRule => rule !== undefined)
    highlights[type] = rules
  }
  return highlights
}

function normalizeOutline(raw: unknown): OutlineRule | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const rule: OutlineRule = {
    pattern: asString(record.pattern) ?? '',
    template: asString(record.template) ?? '',
  }
  if (record.ignoreCase === true) rule.ignoreCase = true
  const { kind, headingLevel } = parseOutlineKind(asString(record.kind))
  if (kind !== undefined) rule.kind = kind
  if (headingLevel !== undefined) rule.headingLevel = headingLevel
  return rule
}

function normalizePairDelimiter(raw: unknown): PairDelimiter | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const delimiter: PairDelimiter = {
    begin: asString(record.begin) ?? '',
    end: asString(record.end) ?? '',
  }
  const prefixes = asStringArray(record.prefixes)
  if (prefixes.length > 0) delimiter.prefixes = prefixes
  if (record.isMultiline === true) delimiter.isMultiline = true
  const escapeCharacter = asString(record.escapeCharacter)
  // CotEditor only accepts a single UTF-16 code-unit escape character.
  if (escapeCharacter !== undefined && escapeCharacter.length === 1) {
    delimiter.escapeCharacter = escapeCharacter
  }
  return delimiter
}

function normalizePairDelimiters(raw: unknown): PairDelimiter[] {
  return asArray(raw)
    .map(normalizePairDelimiter)
    .filter((d): d is PairDelimiter => d !== undefined)
}

function normalizeComment(raw: unknown): CommentDelimiters {
  const record = asRecord(raw)
  const inlines: CommentDelimiters['inlines'] = []
  const blocks: CommentDelimiters['blocks'] = []
  if (record === undefined) return { inlines, blocks }

  for (const item of asArray(record.inlines)) {
    const inline = asRecord(item)
    if (inline === undefined) continue
    const entry: CommentDelimiters['inlines'][number] = { begin: asString(inline.begin) ?? '' }
    if (inline.leadingOnly === true) entry.leadingOnly = true
    inlines.push(entry)
  }
  for (const item of asArray(record.blocks)) {
    const block = asRecord(item)
    if (block === undefined) continue
    const entry: CommentDelimiters['blocks'][number] = {
      begin: asString(block.begin) ?? '',
      end: asString(block.end) ?? '',
    }
    if (block.isNestable === true) entry.isNestable = true
    blocks.push(entry)
  }
  return { inlines, blocks }
}

/**
 * Parses the `indentation` block of `Edit.json` into an {@link Indentation}, or
 * `undefined` when the block is absent. Malformed or begin-less delimiters are
 * skipped; the delimiter list defaults to empty when present but unparseable.
 */
function normalizeIndentation(raw: unknown): Indentation | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const blockDelimiters: IndentDelimiter[] = []
  for (const item of asArray(record.blockDelimiters)) {
    const entry = asRecord(item)
    if (entry === undefined) continue
    const begin = asString(entry.begin)
    if (begin === undefined || begin.length === 0) continue
    const delimiter: IndentDelimiter = { begin }
    const end = asString(entry.end)
    if (end !== undefined && end.length > 0) delimiter.end = end
    if (entry.ignoreCase === true) delimiter.ignoreCase = true
    blockDelimiters.push(delimiter)
  }
  return { blockDelimiters }
}

function normalizeCompletions(raw: unknown): string[] {
  // Completion.json is either ["word", ...] or [{ text, type? }, ...].
  return asArray(raw)
    .map((item) => {
      if (typeof item === 'string') return item
      const record = asRecord(item)
      return record ? asString(record.text) : undefined
    })
    .filter((word): word is string => word !== undefined)
}

/**
 * Parses the raw JSON strings of a `.cotsyntax` package into a normalized
 * {@link Syntax}.
 *
 * Defaults follow the Swift loader: `kind` is `general`, every list is empty,
 * and comment delimiters are empty when `Edit.json` is absent. When
 * `Completion.json` is absent, completions stay empty — the highlighting engine
 * derives completion words from the highlight definitions itself.
 *
 * @throws SyntaxError if any provided JSON string is malformed.
 */
export function parseSyntaxPackage(name: string, files: SyntaxPackageFiles): Syntax {
  const info = asRecord(parseJson(files.info)) ?? {}
  const fileMap = asRecord(info.fileMap) ?? {}
  const edit = asRecord(parseJson(files.edit)) ?? {}

  const syntax: Syntax = {
    name,
    kind: info.kind === 'code' ? 'code' : 'general',
    extensions: asStringArray(fileMap.extensions),
    filenames: asStringArray(fileMap.filenames),
    interpreters: asStringArray(fileMap.interpreters),
    highlights: normalizeHighlights(parseJson(files.highlights)),
    outlines: asArray(parseJson(files.outlines))
      .map(normalizeOutline)
      .filter((rule): rule is OutlineRule => rule !== undefined),
    comment: normalizeComment(edit.comment),
    stringDelimiters: normalizePairDelimiters(edit.stringDelimiters),
    characterDelimiters: normalizePairDelimiters(edit.characterDelimiters),
    completions: normalizeCompletions(parseJson(files.completion)),
  }

  // Only attach `indentation` when Edit.json declares it, so packages without it
  // keep their historical normalized shape (kept optional in the model).
  const indentation = normalizeIndentation(edit.indentation)
  if (indentation !== undefined) syntax.indentation = indentation

  return syntax
}
