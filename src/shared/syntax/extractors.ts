/**
 * Highlight extractors — faithful port of CotEditor `HighlightExtractors.swift`.
 *
 * Three kinds operate over a JS string across a half-open `[from, to)` range and
 * return `[from, to]` spans:
 *   - regexExtractor           (RegularExpressionExtractor)
 *   - beginEndRegexExtractor   (BeginEndRegularExpressionExtractor)
 *   - beginEndStringExtractor  (BeginEndStringExtractor)
 *
 * Because JS strings are UTF-16 like NSString, all indices are directly
 * compatible with CotEditor's NSRange offsets — no conversion needed. Patterns
 * are compiled through `compileICURegex` (the ICU → JS translator).
 */

import type { Span } from './keywordConsolidation'
import { compileICURegex } from './regexTranslate'

/** An extractor closure: collects highlight spans in `[from, to)`. */
export type Extractor = (string: string, from: number, to: number) => Span[]

// The Unicode code units NSString treats as line terminators.
const NEWLINE_CODES = new Set([0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029])

/**
 * Returns the index of the last character before the line ending for the line
 * touched by `index` — a port of `NSString.lineContentsEndIndex(at:)`.
 */
export function lineContentsEndIndex(string: string, index: number): number {
  const length = string.length
  let i = Math.max(0, index)
  while (i < length) {
    if (NEWLINE_CODES.has(string.charCodeAt(i))) return i
    i += 1
  }
  return length
}

/**
 * Returns the leftmost match of `regex` fully contained in `[start, end)`, or
 * `null`. This emulates `NSRegularExpression.rangeOfFirstMatch(in:range:)` with
 * transparent bounds: the engine sees the whole string (so look-arounds and
 * `^`/`$`/`\b` resolve against real context) but the match must fit the region.
 *
 * `regex` must be global.
 */
function firstMatchWithin(
  regex: RegExp,
  string: string,
  start: number,
  end: number,
): { index: number; end: number } | null {
  regex.lastIndex = start
  let match: RegExpExecArray | null
  while ((match = regex.exec(string)) !== null) {
    if (match.index >= end) return null
    const matchEnd = match.index + match[0].length
    if (matchEnd <= end) return { index: match.index, end: matchEnd }
    // does not fit — look for a later match that does
    regex.lastIndex = match.index + 1
    if (regex.lastIndex > end) return null
  }
  return null
}

/** Case-aware literal search: leftmost index of `needle` fully inside `[start, end)`, else -1. */
function indexOfWithin(
  string: string,
  needle: string,
  start: number,
  end: number,
  ignoreCase: boolean,
): number {
  const length = needle.length
  if (length === 0) return -1
  const last = end - length
  if (start > last) return -1

  if (!ignoreCase) {
    const index = string.indexOf(needle, start)
    return index >= 0 && index <= last ? index : -1
  }

  const lowered = needle.toLowerCase()
  for (let i = start; i <= last; i += 1) {
    if (string.slice(i, i + length).toLowerCase() === lowered) return i
  }
  return -1
}

/**
 * RegularExpressionExtractor — a single global regex whose matches whose start
 * lies within `[from, to)` are collected. Compiled with `anchorsMatchLines`
 * (`m`) and, when multiline, `dotMatchesLineSeparators` (`s`).
 */
export function regexExtractor(
  pattern: string,
  options: { ignoreCase?: boolean; isMultiline?: boolean } = {},
): Extractor {
  const regex = compileICURegex(pattern, {
    anchorsMatchLines: true,
    dotAll: options.isMultiline === true,
    ignoreCase: options.ignoreCase === true,
    global: true,
  })

  return (string, from, to) => {
    const ranges: Span[] = []
    regex.lastIndex = from
    let match: RegExpExecArray | null
    while ((match = regex.exec(string)) !== null) {
      if (match.index >= to) break
      const length = match[0].length
      ranges.push([match.index, match.index + length])
      if (length === 0) {
        regex.lastIndex = match.index + 1
        if (regex.lastIndex > string.length) break
      }
    }
    return ranges
  }
}

/**
 * BeginEndRegularExpressionExtractor — finds a begin match then the first end
 * match after it, bounded to the same line unless `isMultiline`. begin/end are
 * compiled with `anchorsMatchLines` (never `dotMatchesLineSeparators`).
 */
export function beginEndRegexExtractor(
  beginPattern: string,
  endPattern: string,
  options: { ignoreCase?: boolean; isMultiline?: boolean } = {},
): Extractor {
  const beginRegex = compileICURegex(beginPattern, {
    anchorsMatchLines: true,
    ignoreCase: options.ignoreCase === true,
    global: true,
  })
  const endRegex = compileICURegex(endPattern, {
    anchorsMatchLines: true,
    ignoreCase: options.ignoreCase === true,
    global: true,
  })
  const isMultiline = options.isMultiline === true

  return (string, from, to) => {
    const ranges: Span[] = []
    let location = from

    while (location < to) {
      const begin = firstMatchWithin(beginRegex, string, location, to)
      if (!begin) break

      // forwarding guarantee in case begin matched zero characters
      const searchStart = Math.max(begin.end, begin.index + 1)
      const upperBound = isMultiline ? to : Math.min(to, lineContentsEndIndex(string, begin.end))

      if (searchStart > upperBound) {
        location = searchStart
        continue
      }

      const end = firstMatchWithin(endRegex, string, searchStart, upperBound)
      if (!end) {
        location = searchStart
        continue
      }

      location = Math.max(end.end, end.index + 1)
      ranges.push([begin.index, end.end])
    }

    return ranges
  }
}

/**
 * BeginEndStringExtractor — literal begin/end search, bounded to the same line
 * unless `isMultiline`.
 */
export function beginEndStringExtractor(
  begin: string,
  end: string,
  options: { ignoreCase?: boolean; isMultiline?: boolean } = {},
): Extractor {
  const isMultiline = options.isMultiline === true
  const ignoreCase = options.ignoreCase === true

  return (string, from, to) => {
    const ranges: Span[] = []
    if (begin.length === 0) return ranges

    let location = from
    while (location < to) {
      const beginStart = indexOfWithin(string, begin, location, to, ignoreCase)
      if (beginStart < 0) break
      const beginEnd = beginStart + begin.length
      location = beginEnd

      const upperBound = isMultiline ? to : Math.min(to, lineContentsEndIndex(string, beginEnd))
      const endStart = indexOfWithin(string, end, location, upperBound, ignoreCase)
      if (endStart < 0) {
        location = upperBound
        continue
      }
      const endEnd = endStart + end.length
      location = endEnd

      ranges.push([beginStart, endEnd])
    }

    return ranges
  }
}
