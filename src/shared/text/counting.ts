/**
 * Pure text-counting helpers shared by the counter worker and tests.
 *
 * Port of CotEditor's String+Counting.swift (Packages/EditorCore/StringUtils)
 * as consumed by Scanners/EditorCounter.swift. Swift's `Character`-based
 * counting maps to Intl.Segmenter grapheme clusters, and `.byWords`
 * enumeration maps to Intl.Segmenter word segments with `isWordLike`.
 * All offsets are UTF-16 code-unit indices (CodeMirror positions).
 */

export interface CharRange {
  from: number
  to: number
}

/** lazy singletons; `undefined` locale mirrors Swift's `.localized` enumeration option */
let graphemeSegmenter: Intl.Segmenter | null = null
let wordSegmenter: Intl.Segmenter | null = null

function graphemes(): Intl.Segmenter {
  graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return graphemeSegmenter
}

function words(): Intl.Segmenter {
  wordSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' })
  return wordSegmenter
}

/**
 * Characters recognized as line breaks by Cocoa's `.byLines` enumeration:
 * LF, CR (CRLF counts as one break), NEL, LINE SEPARATOR, PARAGRAPH SEPARATOR.
 */
function isLineBreak(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x85 || code === 0x2028 || code === 0x2029
}

/** length of the line-break sequence starting at `index` (2 for CRLF), or 0 */
function breakLengthAt(text: string, index: number): number {
  const code = text.charCodeAt(index)
  if (code === 0x0d && text.charCodeAt(index + 1) === 0x0a) return 2
  return isLineBreak(code) ? 1 : 0
}

/** true when `offset` falls between the CR and LF of a CRLF pair (NSString.isInsideCRLF) */
function isInsideCRLF(text: string, offset: number): boolean {
  return text.charCodeAt(offset) === 0x0a && text.charCodeAt(offset - 1) === 0x0d
}

/**
 * The number of grapheme clusters in the string (Swift: `String.count`, which
 * counts `Character`s, e.g. an emoji ZWJ family is 1). Iterates the segmenter
 * lazily instead of materializing an array, so large strings stay cheap.
 */
export function countGraphemes(text: string): number {
  if (text.length === 0) return 0
  let count = 0
  // Intl.Segmenter#segment returns a lazy iterable; no array is built
  for (const _ of graphemes().segment(text)) count++
  return count
}

/**
 * The number of words (Swift: `numberOfWords`, i.e. `.byWords` enumeration).
 * Counts word-like segments only, so punctuation and spaces are skipped and
 * "plain-text" counts as 2 — matching Cocoa's word enumeration.
 */
export function countWords(text: string): number {
  if (text.length === 0) return 0
  let count = 0
  for (const segment of words().segment(text)) {
    if (segment.isWordLike) count++
  }
  return count
}

/**
 * Counts lines in `[from, to)` (Swift: `numberOfLines(in:includesLastBreak:)`).
 *
 * Matches Cocoa's `.byLines` enumeration: an empty string or empty range has
 * 0 lines (the empty-doc edge case EditorCounter inherits), a trailing line
 * break does NOT open a new line unless `includesLastBreak` is true, and a
 * range boundary inside a CRLF pair never counts the split break as final
 * (NSString.isInsideCRLF check in the Swift original).
 */
export function countLinesInRange(
  text: string,
  from: number,
  to: number,
  includesLastBreak = false,
): number {
  if (text.length === 0 || from >= to) return 0

  let count = 0
  let endsWithBreak = false
  let i = from
  while (i < to) {
    const breakLength = breakLengthAt(text, i)
    if (breakLength > 0) {
      count++
      endsWithBreak = true
      i += breakLength // may step past `to` when the range splits a CRLF
    } else {
      endsWithBreak = false
      i++
    }
  }

  if (!endsWithBreak) count++
  else if (includesLastBreak && !isInsideCRLF(text, to)) count++

  return count
}

/**
 * The number of lines in the whole string excluding the last blank line
 * (Swift: `numberOfLines`). "" → 0, "a\n" → 1, "a\nb" → 2.
 */
export function countLines(text: string): number {
  return countLinesInRange(text, 0, text.length)
}

/**
 * The start offset of the line containing `offset`. An offset between the CR
 * and LF of a CRLF pair belongs to the previous line, mirroring
 * `LineRangeCalculating` / `NSString.lineRange` behavior.
 */
export function lineStartOffset(text: string, offset: number): number {
  let i = Math.min(Math.max(offset, 0), text.length)
  if (i > 0 && isInsideCRLF(text, i)) i-- // step back onto the CR
  while (i > 0 && !isLineBreak(text.charCodeAt(i - 1))) i--
  return i
}

/**
 * 1-based line number at `offset` (Swift: `lineNumber(at:)`): 1 for an empty
 * doc or offset 0, else the line count of `[0, offset)` including a trailing
 * break — so the caret right after "\n" is already on the next line, while
 * the LF-side index of a CRLF pair still belongs to the previous line.
 */
export function lineNumberAt(text: string, offset: number): number {
  if (text.length === 0 || offset <= 0) return 1
  return countLinesInRange(text, 0, Math.min(offset, text.length), true)
}

/**
 * 1-based grapheme column of `offset` within its line. Swift's
 * `columnNumber(at:)` returns the 0-based grapheme distance from the line
 * start; the status bar spec here wants 1-based, hence the +1.
 */
export function columnAt(text: string, offset: number): number {
  const clamped = Math.min(Math.max(offset, 0), text.length)
  return countGraphemes(text.slice(lineStartOffset(text, clamped), clamped)) + 1
}

/**
 * Grapheme offset of `offset` from the document start (Swift:
 * `string.distance(from: startIndex, to: location)` in EditorCounter).
 */
export function graphemeLocation(text: string, offset: number): number {
  return countGraphemes(text.slice(0, Math.min(Math.max(offset, 0), text.length)))
}

/**
 * Total grapheme count of the selected ranges (Swift:
 * `selectedStrings.map(\.count).reduce(0, +)` in EditorCounter).
 */
export function countSelectedGraphemes(text: string, ranges: readonly CharRange[]): number {
  return ranges.reduce((sum, range) => sum + countGraphemes(text.slice(range.from, range.to)), 0)
}

/**
 * Total word count of the selected ranges (Swift:
 * `selectedStrings.map(\.numberOfWords).reduce(0, +)` in EditorCounter).
 */
export function countSelectedWords(text: string, ranges: readonly CharRange[]): number {
  return ranges.reduce((sum, range) => sum + countWords(text.slice(range.from, range.to)), 0)
}

/**
 * The number of lines the selection touches (Swift:
 * `numberOfLines(in: ranges)` without `includesLastBreak`).
 *
 * Single range: lines intersecting the range, where a selection ending right
 * after a line break does not touch the next line; a lone caret counts 0
 * (Swift's empty-range check). Multiple ranges: Swift extends each range to
 * whole lines and dedupes them in a Set, so carets DO count their line and
 * lines holding several ranges are counted once — replicated here by
 * collecting distinct line-start offsets.
 */
export function countSelectedLines(text: string, ranges: readonly CharRange[]): number {
  if (text.length === 0 || ranges.length === 0) return 0

  const first = ranges[0]
  if (ranges.length === 1 && first) {
    return countLinesInRange(text, first.from, first.to)
  }

  const lineStarts = new Set<number>()
  for (const range of ranges) {
    lineStarts.add(lineStartOffset(text, range.from))
    let i = range.from
    while (i < range.to) {
      const breakLength = breakLengthAt(text, i)
      if (breakLength > 0) {
        const nextLineStart = i + breakLength
        // a range ending exactly at (or inside) a break does not touch the next line
        if (nextLineStart < range.to) lineStarts.add(nextLineStart)
        i = nextLineStart
      } else {
        i++
      }
    }
  }
  return lineStarts.size
}
