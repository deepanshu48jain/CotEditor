/**
 * Comment-out / uncomment operations, a faithful port of CotEditor's
 * `String+Commenting.swift` (Packages/EditorCore/Sources/TextEditing) plus
 * the toggle decision from `EditorTextView+Commenting.swift`.
 *
 * The delimiters come straight from the syntax definition
 * (`CommentDelimiters` in `@shared/syntax/model`).
 *
 * Documented deviation: the delimiter regexes run per target range on a
 * substring, so `^` cannot match between the CR and LF of a CRLF pair the
 * way ICU refuses to; the app's buffers are LF-normalized, so this never
 * bites in practice.
 */

import type { CommentDelimiters } from '@shared/syntax/model'
import {
  insertedRange,
  mergedRanges,
  rangeIsEmpty,
  removedRange,
  uniquedRanges,
  type EditPlan,
  type InsertionItem,
  type TextRange,
} from './editPlan'
import {
  isLineBreakCode,
  lineContentsRangeFor,
  lineContentsRangesIn,
  lineContentsRangesOf,
  lineRangeFor,
  lineRangesFor,
} from './lines'

export type BlockCommentDelimiter = CommentDelimiters['blocks'][number]

/** `CommentTypes` option set. */
export type CommentTypes = 'inline' | 'block' | 'both'

/** `CommentOutLocation` — where the delimiters get inserted. */
export type CommentOutLocation =
  | { type: 'selection' }
  | { type: 'line' }
  | { type: 'afterIndent'; tabWidth: number }

function isEmptyDelimiters(delimiters: CommentDelimiters): boolean {
  return delimiters.inlines.length === 0 && delimiters.blocks.length === 0
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// MARK: Public API

/**
 * `String.commentOut(types:delimiters:appendsSpacer:in:at:)` — comments the
 * selections out. With `'both'`, inline delimiters take precedence.
 */
export function commentOut(
  text: string,
  types: CommentTypes,
  delimiters: CommentDelimiters,
  appendsSpacer: boolean,
  selectedRanges: readonly TextRange[],
  location: CommentOutLocation,
): EditPlan | null {
  if (isEmptyDelimiters(delimiters)) return null

  let items: InsertionItem[] = []
  const inline = delimiters.inlines[0]
  const block = delimiters.blocks[0]
  if (types !== 'block' && inline !== undefined) {
    items = inlineCommentOut(text, inline.begin, appendsSpacer, selectedRanges, location)
  } else if (types !== 'inline' && block !== undefined) {
    items = blockCommentOut(text, block, appendsSpacer, selectedRanges, location)
  }

  if (items.length === 0) return null

  return {
    changes: items.map((item) => ({ from: item.location, to: item.location, insert: item.string })),
    selections: selectedRanges.map((range) => insertedRange(range, items)),
  }
}

/**
 * `String.uncomment(delimiters:appendsSpacer:in:)` — removes comment
 * delimiters from the selections. Block delimiters take precedence.
 */
export function uncomment(
  text: string,
  delimiters: CommentDelimiters,
  appendsSpacer: boolean,
  selectedRanges: readonly TextRange[],
): EditPlan | null {
  if (isEmptyDelimiters(delimiters)) return null

  let deletionRanges: TextRange[] | null = null
  for (const block of delimiters.blocks) {
    const targetRanges = uniquedRanges(
      selectedRanges.map((range) =>
        rangeIsEmpty(range) ? lineContentsRangeFor(text, range[0], range[1]) : range,
      ),
    )
    const found = rangesOfBlockDelimiters(text, block, appendsSpacer, targetRanges)
    if (found !== null) {
      deletionRanges = found
      break
    }
  }
  if (deletionRanges === null) {
    for (const inline of delimiters.inlines) {
      const targetRanges = uniquedRanges(
        selectedRanges.map((range) => lineContentsRangeFor(text, range[0], range[1])),
      )
      const found = rangesOfInlineDelimiter(text, inline.begin, appendsSpacer, targetRanges)
      if (found !== null) {
        deletionRanges = found
        break
      }
    }
  }

  if (deletionRanges === null || deletionRanges.length === 0) return null

  return {
    changes: deletionRanges.map(([from, to]) => ({ from, to, insert: '' })),
    selections: selectedRanges.map((range) => removedRange(range, deletionRanges)),
  }
}

/**
 * `String.canUncomment(partly:delimiters:in:)` — whether the selections can
 * be uncommented (entirely, or with `partly` at least somewhere).
 */
export function canUncomment(
  text: string,
  partly: boolean,
  delimiters: CommentDelimiters,
  selectedRanges: readonly TextRange[],
): boolean {
  if (isEmptyDelimiters(delimiters)) return false

  const targetRanges = uniquedRanges(
    selectedRanges
      .map((range) => lineContentsRangeFor(text, range[0], range[1]))
      .filter((range) => !rangeIsEmpty(range)),
  )
  if (targetRanges.length === 0) return false

  for (const block of delimiters.blocks) {
    const ranges = rangesOfBlockDelimiters(text, block, false, targetRanges)
    if (ranges !== null) {
      return partly ? true : ranges.length === 2 * targetRanges.length
    }
  }

  for (const inline of delimiters.inlines) {
    const ranges = rangesOfInlineDelimiter(text, inline.begin, false, targetRanges)
    if (ranges !== null) {
      const lineRanges = lineContentsRangesOf(text, targetRanges)
      return partly ? true : ranges.length === lineRanges.length
    }
  }

  return false
}

export interface ToggleCommentOptions {
  /** `appendsCommentSpacer` — a space between delimiter and content. */
  appendsSpacer: boolean
  /** `insertsCommentDelimitersAfterIndent` — indent-aware placement. */
  afterIndent: boolean
  tabWidth: number
}

/**
 * The toggle decision of `EditorTextView.toggleComment(_:)`: uncomment when
 * every selection is commented out, comment out (inline preferred) otherwise.
 */
export function toggleComment(
  text: string,
  delimiters: CommentDelimiters,
  selectedRanges: readonly TextRange[],
  options: ToggleCommentOptions,
): EditPlan | null {
  if (canUncomment(text, false, delimiters, selectedRanges)) {
    return uncomment(text, delimiters, options.appendsSpacer, selectedRanges)
  }
  const location: CommentOutLocation = options.afterIndent
    ? { type: 'afterIndent', tabWidth: options.tabWidth }
    : { type: 'line' }
  return commentOut(text, 'both', delimiters, options.appendsSpacer, selectedRanges, location)
}

// MARK: Internals (exported for the vitest port of StringCommentingTests)

/** `String.inlineCommentOut(delimiter:appendsSpacer:ranges:at:)` */
export function inlineCommentOut(
  text: string,
  delimiter: string,
  appendsSpacer: boolean,
  ranges: readonly TextRange[],
  location: CommentOutLocation,
): InsertionItem[] {
  let locations: number[]
  switch (location.type) {
    case 'selection':
      locations = ranges
        .flatMap(([from, to]) => lineContentsRangesIn(text, from, to))
        .map((range) => range[0])
      break
    case 'line': {
      const lineLocations = ranges
        .map(([from, to]) => lineRangeFor(text, from, to))
        .flatMap(([from, to]) => lineContentsRangesIn(text, from, to))
        .map((range) => range[0])
      locations = [...new Set(lineLocations)]
      break
    }
    case 'afterIndent':
      locations = minimumCommonIndentationLocations(text, ranges, location.tabWidth)
      break
  }
  const spacer = appendsSpacer ? ' ' : ''

  return locations.map((loc) => ({ string: delimiter + spacer, location: loc, forward: true }))
}

/** `String.blockCommentOut(delimiters:appendsSpacer:ranges:at:)` */
export function blockCommentOut(
  text: string,
  delimiters: { begin: string; end: string },
  appendsSpacer: boolean,
  ranges: readonly TextRange[],
  location: CommentOutLocation,
): InsertionItem[] {
  let targetRanges: TextRange[]
  switch (location.type) {
    case 'selection':
      targetRanges = [...ranges]
      break
    case 'line':
      targetRanges = mergedRanges(
        ranges.map(([from, to]) => lineContentsRangeFor(text, from, to)),
      )
      break
    case 'afterIndent':
      targetRanges = mergedRanges(
        ranges
          .map(([from, to]) => lineContentsRangeFor(text, from, to))
          .map((contentsRange): TextRange => {
            const lowerBound =
              minimumCommonIndentationLocations(text, [contentsRange], location.tabWidth)[0] ??
              contentsRange[0]
            return [lowerBound, contentsRange[1]]
          }),
      )
      break
  }
  const spacer = appendsSpacer ? ' ' : ''

  return targetRanges.flatMap(([from, to]): InsertionItem[] => [
    { string: delimiters.begin + spacer, location: from, forward: true },
    { string: spacer + delimiters.end, location: to, forward: false },
  ])
}

/**
 * `String.rangesOfInlineDelimiter(_:appendsSpacer:ranges:)` — delimiter (and
 * spacer) ranges found at line heads inside the given ranges. Returns `[]`
 * for the guard case (no non-empty range / empty text) and `null` when no
 * delimiter was found.
 */
export function rangesOfInlineDelimiter(
  text: string,
  delimiter: string,
  appendsSpacer: boolean,
  ranges: readonly TextRange[],
): TextRange[] | null {
  const nonEmpty = ranges.filter((range) => !rangeIsEmpty(range))
  if (nonEmpty.length === 0 || text.length === 0) return []

  const spacerPattern = appendsSpacer ? ' ?' : ''
  const pattern = new RegExp(`^[ \\t]*(${escapeRegExp(delimiter)}${spacerPattern})`, 'dgm')

  const found: TextRange[] = []
  for (const [from, to] of nonEmpty) {
    const region = text.slice(from, to)
    for (const match of region.matchAll(pattern)) {
      const group = match.indices?.[1]
      if (group !== undefined) found.push([from + group[0], from + group[1]])
    }
  }

  const unique = uniquedRanges(found)
  return unique.length === 0 ? null : unique
}

/**
 * `String.rangesOfBlockDelimiters(_:appendsSpacer:ranges:)` — begin/end
 * delimiter ranges when one of the given ranges wraps a block exactly.
 * Returns `[]` for the guard case and `null` when nothing matched.
 */
export function rangesOfBlockDelimiters(
  text: string,
  delimiters: BlockCommentDelimiter,
  appendsSpacer: boolean,
  ranges: readonly TextRange[],
): TextRange[] | null {
  const nonEmpty = ranges.filter((range) => !rangeIsEmpty(range))
  if (nonEmpty.length === 0 || text.length === 0) return []

  const spacerPattern = appendsSpacer ? ' ?' : ''
  // `\A…\Z` with dotMatchesLineSeparators; `\Z` tolerates one final terminator
  const pattern = new RegExp(
    `^[ \\t]*(${escapeRegExp(delimiters.begin)}${spacerPattern})[\\s\\S]*?` +
      `(${spacerPattern}${escapeRegExp(delimiters.end)})[ \\t]*` +
      '(?:\\r\\n|[\\n\\r\\u0085\\u2028\\u2029])?$',
    'd',
  )

  let bounds: [TextRange, TextRange][] = []
  for (const [from, to] of nonEmpty) {
    const match = pattern.exec(text.slice(from, to))
    const begin = match?.indices?.[1]
    const end = match?.indices?.[2]
    if (begin !== undefined && end !== undefined) {
      bounds.push([
        [from + begin[0], from + begin[1]],
        [from + end[0], from + end[1]],
      ])
    }
  }

  if (delimiters.isNestable === true && delimiters.begin !== delimiters.end) {
    bounds = bounds.filter((pair) => isValidNestableBlock(text, delimiters, pair))
  }

  return bounds.length === 0 ? null : bounds.flat()
}

/** Non-overlapping literal occurrences of `search` inside `[from, to)`. */
function rangesOfSubstring(text: string, search: string, from: number, to: number): number[] {
  if (search.length === 0) return []
  const locations: number[] = []
  let cursor = from
  for (;;) {
    const index = text.indexOf(search, cursor)
    if (index === -1 || index + search.length > to) break
    locations.push(index)
    cursor = index + search.length
  }
  return locations
}

/** `String.isValidNestableBlock(_:in:)` — balanced nesting inside the pair. */
function isValidNestableBlock(
  text: string,
  delimiters: BlockCommentDelimiter,
  bounds: [TextRange, TextRange],
): boolean {
  const innerFrom = bounds[0][1]
  const innerTo = bounds[1][0]
  if (innerFrom >= innerTo) return true

  const tokens = [
    ...rangesOfSubstring(text, delimiters.begin, innerFrom, innerTo).map((location) => ({
      isBegin: true,
      location,
    })),
    ...rangesOfSubstring(text, delimiters.end, innerFrom, innerTo).map((location) => ({
      isBegin: false,
      location,
    })),
  ].sort((a, b) => a.location - b.location)

  let depth = 0
  for (const token of tokens) {
    if (!token.isBegin && depth <= 0) return false
    depth += token.isBegin ? 1 : -1
  }
  return depth === 0
}

/**
 * `String.minimumCommonIndentationLocations(for:tabWidth:)` — the insertion
 * points at the minimal common visual indentation of the targeted lines.
 */
function minimumCommonIndentationLocations(
  text: string,
  ranges: readonly TextRange[],
  tabWidth: number,
): number[] {
  const lines = lineRangesFor(text, ranges, true).map((range) => ({
    string: text.slice(range[0], range[1]),
    range,
  }))

  // find the minimal visual indentation among non-empty lines
  let minVisualOffset: number | null = null
  for (const line of lines) {
    let visualOffset: number | null = null
    let resolved = false
    for (const character of line.string) {
      if (character === '\t') {
        visualOffset = (visualOffset ?? 0) + tabWidth
      } else if (character === ' ') {
        visualOffset = (visualOffset ?? 0) + 1
      } else if (isLineBreakCode(character.charCodeAt(0))) {
        visualOffset = null
        resolved = true
        break
      } else {
        visualOffset = visualOffset ?? 0
        resolved = true
        break
      }
    }
    // whitespace-only lines (incl. terminator-only) do not participate
    if (!resolved) visualOffset = null
    if (visualOffset !== null) {
      minVisualOffset = minVisualOffset === null ? visualOffset : Math.min(minVisualOffset, visualOffset)
    }
  }
  const minOffset = minVisualOffset ?? 0

  return lines.map((line) => {
    // the character index where the visual width reaches the target indent
    let charOffset = 0
    let visualOffset = 0
    for (const character of line.string) {
      if (character === '\t') visualOffset += tabWidth
      else if (character === ' ') visualOffset += 1
      else break
      if (visualOffset > minOffset) break
      charOffset += 1
    }
    return Math.min(line.range[0] + charOffset, line.range[1])
  })
}
