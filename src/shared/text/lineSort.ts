/**
 * The pattern-sort engine, a port of CotEditor's LineSort package
 * (SortPattern.swift, EntireLineSortPattern.swift, CSVSortPattern.swift,
 * RegularExpressionSortPattern.swift, SortOptions.swift).
 *
 * Documented deviations from the original:
 * - String comparison uses `Intl.Collator` instead of
 *   `String.compare(options:locale:)`. `forcedOrdering` is emulated with a
 *   literal code-unit tie-break when the collator reports equivalence.
 * - When `isLocalized` is `false` the Swift original compares with a `nil`
 *   locale (root collation); here the `en` collator approximates it.
 * - Numeric parsing (`FloatingPointFormatStyle.parseStrategy`, lenient ICU
 *   parse) is re-implemented: an optional sign, digits, optional grouping
 *   separators (the locale's own plus space-like ones, each followed by
 *   exactly three digits) and an optional locale decimal part are read from
 *   the start of the trimmed key; trailing garbage is ignored.
 */

import { compileICURegex } from '@shared/syntax/regexTranslate'
import type { TextRange } from './editPlan'
import { joinedLogicalLines, logicalLines } from './lines'

// MARK: Options

export interface SortOptions {
  ignoresCase: boolean
  numeric: boolean
  isLocalized: boolean
  keepsFirstLine: boolean
  descending: boolean
  /** BCP-47 locale tag; `undefined` = the runtime locale (Swift: `.current`). */
  locale?: string
}

/** The defaults of `SortOptions.init()`. */
export function defaultSortOptions(): SortOptions {
  return {
    ignoresCase: true,
    numeric: true,
    isLocalized: true,
    keepsFirstLine: false,
    descending: false,
  }
}

// MARK: Patterns

export type SortPattern =
  | { type: 'entireLine' }
  | { type: 'csv'; delimiter: string; column: number }
  | {
      type: 'regularExpression'
      searchPattern: string
      ignoresCase: boolean
      usesCaptureGroup: boolean
      group: number
    }

export type SortPatternError = 'emptyPattern' | 'invalidRegularExpressionPattern'

/** `String.unescaped` (String+Escaping.swift) — resolves backslash escapes. */
export function unescaped(text: string): string {
  return text.replace(/\\([0tnr"'\\])/g, (_, escaped: string) => {
    switch (escaped) {
      case '0':
        return '\0'
      case 't':
        return '\t'
      case 'n':
        return '\n'
      case 'r':
        return '\r'
      default:
        return escaped // " ' \
    }
  })
}

/** `Character.isWhitespace`-ish trim counters (space, tab, Zs). */
const WHITESPACE = /[\t\p{Zs}]/u

function leadingWhitespaceCount(text: string): number {
  let count = 0
  while (count < text.length && WHITESPACE.test(text[count]!)) count += 1
  return count
}

function trailingWhitespaceCount(text: string): number {
  let count = 0
  while (count < text.length && WHITESPACE.test(text[text.length - 1 - count]!)) count += 1
  return count
}

function csvComponents(line: string, rawDelimiter: string): { texts: string[]; delimiter: string } {
  const delimiter = rawDelimiter === '' ? ',' : unescaped(rawDelimiter)
  return { texts: line.split(delimiter), delimiter }
}

function compileSortRegex(pattern: {
  searchPattern: string
  ignoresCase: boolean
}): RegExp | null {
  try {
    return compileICURegex(pattern.searchPattern, {
      ignoreCase: pattern.ignoresCase,
      global: true,
    })
  } catch {
    return null
  }
}

/** The number of capture groups in the pattern, or `null` when invalid. */
export function numberOfCaptureGroups(pattern: {
  searchPattern: string
  ignoresCase: boolean
}): number | null {
  const regex = compileSortRegex(pattern)
  if (regex === null) return null
  // counting trick: an added empty alternative always matches with all groups unmatched
  const probe = new RegExp(`(?:)|${regex.source}`, regex.flags.replace('g', ''))
  const match = probe.exec('')
  return match === null ? null : match.length - 1
}

/**
 * The range of the sort key inside a single `line` — `SortPattern.range(for:)`.
 * This is what the pattern-sort dialog uses to live-highlight the sample line.
 */
export function sortKeyRange(pattern: SortPattern, line: string): TextRange | null {
  switch (pattern.type) {
    case 'entireLine':
      return [0, line.length]

    case 'csv': {
      const index = pattern.column - 1
      if (index < 0) return null
      const { texts, delimiter } = csvComponents(line, pattern.delimiter)
      const component = texts[index]
      if (component === undefined) return null
      let start = 0
      for (let i = 0; i < index; i++) start += texts[i]!.length + delimiter.length
      const end = start + component.length

      const trimmedStart = start + leadingWhitespaceCount(component)
      const trimmedEnd = end - trailingWhitespaceCount(component)
      // order can be opposite when the component contains only whitespace
      if (trimmedStart > trimmedEnd) return null
      return [trimmedStart, trimmedEnd]
    }

    case 'regularExpression': {
      const regex = compileSortRegex(pattern)
      if (regex === null) return null
      regex.lastIndex = 0
      const match = regex.exec(line)
      if (match === null) return null
      const indices = match.indices
      if (indices === undefined) return null
      if (pattern.usesCaptureGroup) {
        if (pattern.group < 0 || pattern.group >= match.length) return null
        const groupRange = indices[pattern.group]
        return groupRange === undefined ? null : [groupRange[0], groupRange[1]]
      }
      const whole = indices[0]
      return whole === undefined ? null : [whole[0], whole[1]]
    }
  }
}

/** `SortPattern.sortKey(for:)` — the string used for comparing a line. */
export function sortKey(pattern: SortPattern, line: string): string | null {
  switch (pattern.type) {
    case 'csv': {
      // unlike `sortKeyRange`, a whitespace-only column yields "" (not null)
      const index = pattern.column - 1
      if (index < 0) return null
      const { texts } = csvComponents(line, pattern.delimiter)
      const component = texts[index]
      if (component === undefined) return null
      return component.slice(
        leadingWhitespaceCount(component),
        component.length - trailingWhitespaceCount(component),
      )
    }
    default: {
      const range = sortKeyRange(pattern, line)
      return range === null ? null : line.slice(range[0], range[1])
    }
  }
}

/** `SortPattern.validate()` — `null` when the pattern is usable. */
export function validateSortPattern(pattern: SortPattern): SortPatternError | null {
  if (pattern.type !== 'regularExpression') return null
  if (pattern.searchPattern === '') return 'emptyPattern'
  const groupCount = numberOfCaptureGroups(pattern)
  if (groupCount === null) return 'invalidRegularExpressionPattern'
  if (pattern.usesCaptureGroup && (pattern.group < 0 || pattern.group > groupCount)) {
    return 'invalidRegularExpressionPattern'
  }
  return null
}

// MARK: Numeric parsing

interface LocaleSeparators {
  group: string
  decimal: string
}

const separatorsCache = new Map<string, LocaleSeparators>()

function localeSeparators(locale: string | undefined): LocaleSeparators {
  const key = locale ?? ''
  const cached = separatorsCache.get(key)
  if (cached !== undefined) return cached
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.89)
  const separators: LocaleSeparators = {
    group: parts.find((part) => part.type === 'group')?.value ?? ',',
    decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
  }
  separatorsCache.set(key, separators)
  return separators
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * `SortOptions.parse(_:)` — leniently reads a leading number from the value
 * using the sort locale. Returns `null` when `numeric` is off or no number
 * leads the value.
 */
export function parseSortableNumber(value: string, options: SortOptions): number | null {
  if (!options.numeric) return null

  const locale = options.isLocalized ? options.locale : 'en'
  const { group, decimal } = localeSeparators(locale)
  // space-like grouping is always tolerated by the lenient ICU parser
  const groupClass = `[${escapeRegExp(group)}\\u0020\\u00a0\\u2009\\u202f]`
  const pattern = new RegExp(
    `^[+-]?\\d+(?:${groupClass}\\d{3})*(?:${escapeRegExp(decimal)}\\d+)?`,
  )
  const match = pattern.exec(value.replace(/^\s+/, ''))
  if (match === null) return null

  let normalized = match[0].replace(new RegExp(`${groupClass}(?=\\d{3})`, 'g'), '')
  if (decimal !== '.') normalized = normalized.replace(decimal, '.')
  return Number.parseFloat(normalized)
}

// MARK: Sorting

function makeCollator(options: SortOptions): Intl.Collator {
  return new Intl.Collator(options.isLocalized ? options.locale : 'en', {
    numeric: options.numeric,
    sensitivity: options.ignoresCase ? 'accent' : 'variant',
  })
}

/**
 * `SortPattern.sort(_:options:baseLineEnding:)` — sorts the lines of the
 * (already line-aligned) string and returns the new string. The input is
 * returned unchanged when there is nothing to sort.
 */
export function sortLinesByPattern(
  text: string,
  pattern: SortPattern,
  options: SortOptions = defaultSortOptions(),
  baseLineEnding: string | null = null,
): string {
  let lines = logicalLines(text, 0, text.length)
  const includesTrailingLineEnding = lines.length > 0 && lines[lines.length - 1]!.lineEnding !== null

  const base = baseLineEnding ?? lines.find((line) => line.lineEnding !== null)?.lineEnding ?? null
  if (lines.length <= 1 || base === null) return text

  const firstLine = options.keepsFirstLine ? lines.shift()! : null

  const collator = makeCollator(options)
  lines = lines
    .map((line) => ({ line, key: sortKey(pattern, line.contents) }))
    .sort((lhs, rhs) => {
      if (lhs.key !== null && rhs.key !== null) {
        // sort items by evaluating values as numbers
        // -> This still ignores numbers in the middle of keys.
        const number0 = parseSortableNumber(lhs.key, options)
        const number1 = parseSortableNumber(rhs.key, options)
        if (number0 !== null && number1 !== null && number0 !== number1) {
          return number0 < number1 ? -1 : 1
        }
        const result = collator.compare(lhs.key, rhs.key)
        if (result !== 0) return result
        // .forcedOrdering: equivalent but unequal strings get a stable order
        return lhs.key < rhs.key ? -1 : lhs.key > rhs.key ? 1 : 0
      }
      if (lhs.key === null && rhs.key !== null) return 1
      if (lhs.key !== null && rhs.key === null) return -1
      return 0
    })
    .map((keyed) => keyed.line)

  if (options.descending) lines.reverse()
  if (firstLine !== null) lines.unshift(firstLine)

  return joinedLogicalLines(lines, base, includesTrailingLineEnding)
}
