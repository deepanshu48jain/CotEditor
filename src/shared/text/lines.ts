/**
 * NSString-semantics line-range helpers over plain JS strings, ported from
 * StringUtils (NSString.swift, String+LineRange.swift, LogicalLine.swift).
 *
 * Line terminators are the Cocoa set: LF, CR, CRLF (one terminator), NEL
 * (U+0085), LINE SEPARATOR (U+2028), PARAGRAPH SEPARATOR (U+2029). The app's
 * buffers are always LF-normalized, but the helpers stay faithful so the
 * vitest ports of the Swift CRLF cases hold too.
 *
 * All offsets are UTF-16 code units.
 */

import { mergedRanges, uniquedRanges, type TextRange } from './editPlan'

export function isLineBreakCode(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x85 || code === 0x2028 || code === 0x2029
}

/** Length of the line terminator starting at `index` (2 for CRLF), or 0. */
function terminatorLength(text: string, index: number): number {
  const code = text.charCodeAt(index)
  if (code === 0x0d && text.charCodeAt(index + 1) === 0x0a) return 2
  return isLineBreakCode(code) ? 1 : 0
}

/** Moves an index that falls between CR and LF back onto the CR. */
function outsideCRLF(text: string, index: number): number {
  if (
    index > 0 &&
    index < text.length &&
    text.charCodeAt(index) === 0x0a &&
    text.charCodeAt(index - 1) === 0x0d
  ) {
    return index - 1
  }
  return index
}

/** The start index of the line containing `index` (NSString.lineStartIndex). */
export function lineStartIndex(text: string, index: number): number {
  let i = outsideCRLF(text, Math.min(index, text.length))
  while (i > 0 && !isLineBreakCode(text.charCodeAt(i - 1))) i -= 1
  return i
}

/**
 * `NSString.lineRange(for:)` — the full range (terminator included) of the
 * line(s) containing `[from, to)`. An empty range at the very end of a
 * terminator-final text yields the empty last line, as Foundation does.
 */
export function lineRangeFor(text: string, from: number, to: number = from): TextRange {
  const start = lineStartIndex(text, from)
  // the end anchor is the last included character for non-empty ranges
  let anchor = outsideCRLF(text, to > from ? to - 1 : to)
  while (anchor < text.length) {
    const skip = terminatorLength(text, anchor)
    if (skip > 0) return [start, anchor + skip]
    anchor += 1
  }
  return [start, text.length]
}

/** `NSString.lineContentsRange(for:)` — like lineRangeFor, terminator excluded. */
export function lineContentsRangeFor(text: string, from: number, to: number = from): TextRange {
  const start = lineStartIndex(text, from)
  let anchor = outsideCRLF(text, to > from ? to - 1 : to)
  while (anchor < text.length && !isLineBreakCode(text.charCodeAt(anchor))) anchor += 1
  return [start, anchor]
}

/**
 * `String.lineContentsRanges(for:)` — splits `[from, to)` into per-line
 * content ranges (the ICU `^.*` scan with anchoring bounds): the first
 * segment starts at `from` even mid-line, and no empty segment is produced
 * after a terminator that sits at the range end (ICU/Java `^`-at-end
 * semantics, unlike a JS multiline dot-star scan).
 */
export function lineContentsRangesIn(text: string, from: number, to: number): TextRange[] {
  const result: TextRange[] = []
  let segStart = from
  for (;;) {
    let i = segStart
    while (i < to && !isLineBreakCode(text.charCodeAt(i))) i += 1
    result.push([segStart, i])
    if (i >= to) break
    segStart = i + terminatorLength(text, i)
    if (segStart >= to) break
  }
  return result
}

/**
 * `NSString.lineRanges(for:includingLastEmptyLine:)` — the individual full
 * line ranges intersecting any of `ranges`.
 */
export function lineRangesFor(
  text: string,
  ranges: readonly TextRange[],
  includingLastEmptyLine = false,
): TextRange[] {
  if (ranges.length === 0) return []

  if (
    includingLastEmptyLine &&
    ranges.length === 1 &&
    ranges[0]![0] === text.length &&
    ranges[0]![1] === text.length &&
    (text.length === 0 || isLineBreakCode(text.charCodeAt(text.length - 1)))
  ) {
    return [[text.length, text.length]]
  }

  const scopes = mergedRanges(ranges.map(([from, to]) => lineRangeFor(text, from, to)))
  const lineRanges: TextRange[] = []
  for (const [scopeFrom, scopeTo] of scopes) {
    // scopes align to line boundaries, so a simple forward walk enumerates lines
    let pos = scopeFrom
    while (pos < scopeTo) {
      let i = pos
      while (i < scopeTo && !isLineBreakCode(text.charCodeAt(i))) i += 1
      const end = i < scopeTo ? i + terminatorLength(text, i) : scopeTo
      lineRanges.push([pos, end])
      pos = end
    }
  }
  return lineRanges
}

// MARK: Logical lines (LogicalLine.swift)

export interface LogicalLine {
  /** The line contents excluding line-ending characters. */
  contents: string
  /** The line ending immediately following the contents, or `null`. */
  lineEnding: string | null
}

/** `String.logicalLines(in:)` — lines with their own trailing endings. */
export function logicalLines(text: string, from: number, to: number): LogicalLine[] {
  const ranges = lineContentsRangesIn(text, from, to)
  return ranges.map((range, index) => {
    const upperBound = index + 1 < ranges.length ? ranges[index + 1]![0] : to
    const lineEnding = range[1] < upperBound ? text.slice(range[1], upperBound) : null
    return { contents: text.slice(range[0], range[1]), lineEnding }
  })
}

/** `Collection<LogicalLine>.joined(baseLineEnding:includingTrailingLineEnding:)` */
export function joinedLogicalLines(
  lines: readonly LogicalLine[],
  baseLineEnding: string,
  includingTrailingLineEnding = false,
): string {
  return lines
    .map((line, offset) => {
      const isLast = offset === lines.length - 1
      const lineEnding =
        isLast && !includingTrailingLineEnding ? '' : (line.lineEnding ?? baseLineEnding)
      return line.contents + lineEnding
    })
    .join('')
}

/** Line contents ranges of several ranges, deduplicated (used by commenting). */
export function lineContentsRangesOf(text: string, ranges: readonly TextRange[]): TextRange[] {
  return uniquedRanges(ranges.flatMap(([from, to]) => lineContentsRangesIn(text, from, to)))
}
