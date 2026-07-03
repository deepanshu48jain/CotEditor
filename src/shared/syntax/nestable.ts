/**
 * Nestable token scanning — faithful port of CotEditor `Nestable.swift`.
 *
 * Handles quotes and comments (inline and block) via a single sorted stream of
 * begin/end token positions, honouring nesting depth, escape characters and the
 * double-delimiter escape style (where the escape character equals the end).
 */

import type { SyntaxTermType } from './model'
import type { Span } from './keywordConsolidation'
import { escapeRegex } from './keywordConsolidation'
import { lineContentsEndIndex } from './extractors'

/** A nestable token: an inline delimiter, or a begin/end pair. */
export type NestableToken =
  | { readonly kind: 'inline'; readonly delimiter: string; readonly leadingOnly: boolean }
  | {
      readonly kind: 'pair'
      readonly begin: string
      readonly end: string
      /** Pre-sorted by descending length for longest-match-first. */
      readonly prefixes: string[]
      readonly isMultiline: boolean
      readonly isNestable: boolean
      readonly escapeCharacter?: string
    }

/** A nestable token paired with the term type it highlights as. */
export interface NestableEntry {
  readonly token: NestableToken
  readonly type: SyntaxTermType
}

const ROLE_BEGIN = 1 << 0
const ROLE_END = 1 << 1

interface NestableItem {
  type: SyntaxTermType
  token: NestableToken
  role: number
  range: Span
}

const MAX_ESCAPES_CHECK_LENGTH = 8

/**
 * Checks if the character at `index` is escaped by an odd-length run of
 * `escapeChar` — a port of `NSString.isEscaped(at:by:)`.
 */
export function isEscaped(string: string, index: number, escapeChar: string): boolean {
  const code = escapeChar.charCodeAt(0)
  const lowerBound = Math.max(index - MAX_ESCAPES_CHECK_LENGTH, 0)
  let count = 0
  for (let i = index - 1; i >= lowerBound; i -= 1) {
    if (string.charCodeAt(i) === code) count += 1
    else break
  }
  return count % 2 === 1
}

function isWhitespaceCode(code: number): boolean {
  return /\p{White_Space}/u.test(String.fromCharCode(code))
}

function allowsMultiline(token: NestableToken): boolean {
  return token.kind === 'pair' ? token.isMultiline : false
}

function allowsNesting(token: NestableToken): boolean {
  return token.kind === 'pair' ? token.isNestable : false
}

/** All non-overlapping literal occurrences of `needle` within `[from, to)`. */
function literalRanges(string: string, needle: string, from: number, to: number): Span[] {
  const ranges: Span[] = []
  if (needle.length === 0) return ranges

  const length = needle.length
  const last = to - length
  let location = from
  while (location <= last) {
    const index = string.indexOf(needle, location)
    if (index < 0 || index > last) break
    ranges.push([index, index + length])
    location = index + length // non-overlapping, matching NSString.ranges(of:)
  }
  return ranges
}

/** Length of a matching prefix immediately before `location`, or `null`. */
function matchingPrefixLength(
  string: string,
  location: number,
  prefixes: string[],
  parseFrom: number,
): number | null {
  for (const prefix of prefixes) {
    const length = prefix.length
    const start = location - length
    if (start < parseFrom) continue
    if (string.slice(start, location) === prefix) return length
  }
  return null
}

/** Collects the begin/end positions for a single token within `[from, to)`. */
function tokenPositions(
  token: NestableToken,
  type: SyntaxTermType,
  string: string,
  from: number,
  to: number,
): NestableItem[] {
  if (token.kind === 'inline') {
    let occurrences: Span[]
    if (token.leadingOnly) {
      occurrences = []
      const regex = new RegExp(`^ *(${escapeRegex(token.delimiter)})`, 'gm')
      const delimiterLength = token.delimiter.length
      let match: RegExpExecArray | null
      while ((match = regex.exec(string)) !== null) {
        const groupStart = match.index + match[0].length - delimiterLength
        const groupEnd = groupStart + delimiterLength
        if (groupStart >= from && groupEnd <= to) {
          occurrences.push([groupStart, groupEnd])
        }
        if (match[0].length === 0) {
          regex.lastIndex = match.index + 1
          if (regex.lastIndex > string.length) break
        }
      }
    } else {
      occurrences = literalRanges(string, token.delimiter, from, to)
    }

    const items: NestableItem[] = []
    for (const range of occurrences) {
      // ignore a single-character delimiter right after a non-whitespace character
      const length = range[1] - range[0]
      if (length > 1 || range[0] === 0 || isWhitespaceCode(string.charCodeAt(range[0] - 1))) {
        items.push({ type, token, role: ROLE_BEGIN, range })
      }
    }
    return items
  }

  // pair token
  if (token.begin === token.end) {
    const occurrences = literalRanges(string, token.begin, from, to)
    if (token.prefixes.length === 0) {
      return occurrences.map((range) => ({ type, token, role: ROLE_BEGIN | ROLE_END, range }))
    }
    return occurrences.map((range) => {
      const prefixLength = matchingPrefixLength(string, range[0], token.prefixes, from)
      if (prefixLength !== null) {
        return { type, token, role: ROLE_BEGIN, range: [range[0] - prefixLength, range[1]] as Span }
      }
      return { type, token, role: ROLE_END, range }
    })
  }

  let beginItems: NestableItem[]
  const beginOccurrences = literalRanges(string, token.begin, from, to)
  if (token.prefixes.length === 0) {
    beginItems = beginOccurrences.map((range) => ({ type, token, role: ROLE_BEGIN, range }))
  } else {
    beginItems = []
    for (const range of beginOccurrences) {
      const prefixLength = matchingPrefixLength(string, range[0], token.prefixes, from)
      if (prefixLength === null) continue
      beginItems.push({
        type,
        token,
        role: ROLE_BEGIN,
        range: [range[0] - prefixLength, range[1]] as Span,
      })
    }
  }
  const endItems: NestableItem[] = literalRanges(string, token.end, from, to).map((range) => ({
    type,
    token,
    role: ROLE_END,
    range,
  }))
  return beginItems.concat(endItems)
}

/**
 * Returns the index of the first end token that matches the begin token within
 * `searchUpperBound`, honouring nesting and the double-delimiter escape style.
 */
function matchingEndIndex(
  token: NestableToken,
  positions: NestableItem[],
  startIndex: number,
  searchUpperBound: number,
): number | null {
  const isDoubleEscape =
    token.kind === 'pair' && token.escapeCharacter != null && token.escapeCharacter === token.end

  let nestDepth = 0
  let skipCount = 0

  for (let offset = 0; startIndex + offset < positions.length; offset += 1) {
    const position = positions[startIndex + offset]!
    if (position.token !== token) continue
    if (position.range[0] > searchUpperBound) return null

    if (skipCount !== 0) {
      skipCount -= 1
      continue
    }

    if ((position.role & ROLE_END) !== 0) {
      // single-character pairs cannot nest
      if (isDoubleEscape && startIndex < positions.length) {
        // -> skipCount is 0 here, so the target location is fixed at +1
        const target = position.range[0] + 1
        let count = 0
        for (let j = startIndex + offset + 1; j < positions.length; j += 1) {
          const next = positions[j]!
          if (
            next.token === token &&
            (next.role & ROLE_END) !== 0 &&
            next.range[0] <= searchUpperBound &&
            next.range[0] === target
          ) {
            count += 1
          } else {
            break
          }
        }
        skipCount = count
        if (skipCount % 2 === 0) return startIndex + offset + skipCount
        continue
      }
      if (nestDepth === 0) return startIndex + offset
      nestDepth -= 1
    } else if (allowsNesting(token)) {
      nestDepth += 1
    }
  }

  return null
}

/**
 * Extracts ranges of nestable items (comments and quotes) in the parse range.
 *
 * @returns A dictionary of highlight spans keyed by term type.
 */
export function parseNestables(
  entries: readonly NestableEntry[],
  string: string,
  from: number,
  to: number,
): Partial<Record<SyntaxTermType, Span[]>> {
  let positions: NestableItem[] = []
  for (const { token, type } of entries) {
    positions = positions.concat(tokenPositions(token, type, string, from, to))
  }

  positions = positions.filter((item) => {
    const token = item.token
    if (token.kind === 'pair' && token.escapeCharacter != null && token.escapeCharacter !== token.end) {
      // -> Double-delimiter style needs no positional escape check.
      return !isEscaped(string, item.range[0], token.escapeCharacter)
    }
    return true
  })

  positions.sort(
    (a, b) => a.range[0] - b.range[0] || (b.range[1] - b.range[0]) - (a.range[1] - a.range[0]),
  )

  const highlights: Partial<Record<SyntaxTermType, Span[]>> = {}
  if (positions.length === 0) return highlights

  let seekLocation = from
  let index = 0
  let lastLineEnd: number | null = null
  const failedUpperBounds = new Map<NestableToken, number>()

  const append = (type: SyntaxTermType, range: Span): void => {
    ;(highlights[type] ??= []).push(range)
  }

  while (index < positions.length) {
    const beginPosition = positions[index]!
    index += 1

    if ((beginPosition.role & ROLE_BEGIN) === 0 || beginPosition.range[0] < seekLocation) continue

    // stop searching at the end of the current line when multiline is disabled
    let searchUpperBound: number
    if (allowsMultiline(beginPosition.token)) {
      searchUpperBound = to
    } else if (lastLineEnd !== null && beginPosition.range[1] <= lastLineEnd) {
      searchUpperBound = lastLineEnd
    } else {
      searchUpperBound = lineContentsEndIndex(string, beginPosition.range[1])
      lastLineEnd = searchUpperBound
    }

    if (failedUpperBounds.get(beginPosition.token) === searchUpperBound) continue

    if (beginPosition.token.kind === 'inline') {
      const range: Span = [beginPosition.range[0], searchUpperBound]
      append(beginPosition.type, range)

      seekLocation = range[1]
      let consumed = 0
      while (
        index + consumed < positions.length &&
        positions[index + consumed]!.range[0] < searchUpperBound
      ) {
        consumed += 1
      }
      index += consumed
      continue
    }

    const endIndex = matchingEndIndex(beginPosition.token, positions, index, searchUpperBound)
    if (endIndex === null) {
      if (!allowsMultiline(beginPosition.token)) {
        failedUpperBounds.set(beginPosition.token, searchUpperBound)
      }
      continue
    }

    const endPosition = positions[endIndex]!
    const range: Span = [beginPosition.range[0], endPosition.range[1]]
    append(beginPosition.type, range)

    seekLocation = range[1]
    index = endIndex
  }

  return highlights
}
