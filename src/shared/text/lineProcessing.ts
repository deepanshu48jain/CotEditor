/**
 * Line-level text operations, a faithful port of CotEditor's
 * `String+LineProcessing.swift` (Packages/EditorCore/Sources/TextEditing).
 *
 * Every function takes the whole document text plus the current selections
 * and returns an {@link EditPlan} (or `null` where the Swift original returns
 * `nil`, meaning "nothing to do / not possible — beep").
 */

import {
  rangeIntersection,
  rangeIsEmpty,
  rangeLength,
  rangesIntersect,
  rangeShifted,
  rangesTouch,
  rangeTouchesIndex,
  rangeUnion,
  removedRange,
  uniquedRanges,
  type EditPlan,
  type TextRange,
} from './editPlan'
import {
  isLineBreakCode,
  joinedLogicalLines,
  lineContentsRangeFor,
  lineContentsRangesIn,
  lineRangeFor,
  lineRangesFor,
  logicalLines,
  type LogicalLine,
} from './lines'

/** `\s*\R\s*` — a line break with the surrounding whitespace. */
const LINE_JOIN_PATTERN = new RegExp('\\s*(?:\\r\\n|[\\n\\r\\u0085\\u2028\\u2029])\\s*', 'g')

function endsWithLineBreak(text: string): boolean {
  return text.length > 0 && isLineBreakCode(text.charCodeAt(text.length - 1))
}

/** Splits a trailing line ending off (CRLF is one `Character` in Swift). */
function popLineEnding(text: string): { rest: string; ending: string } | null {
  if (text.length === 0) return null
  const count =
    text.endsWith('\r\n') && text.length >= 2 ? 2 : endsWithLineBreak(text) ? 1 : 0
  if (count === 0) return null
  return { rest: text.slice(0, -count), ending: text.slice(-count) }
}

function sortRangesByLocation(ranges: TextRange[]): TextRange[] {
  return ranges.sort((a, b) => a[0] - b[0])
}

// MARK: Move

/** `String.moveLineUp(in:)` — moves the lines intersecting the selections up. */
export function moveLineUp(text: string, selectedRanges: readonly TextRange[]): EditPlan | null {
  const lineRanges = lineRangesFor(text, selectedRanges, true)

  // cannot move up if one of the selections is already in the first line
  if (lineRanges.length === 0 || lineRanges[0]![0] === 0) return null

  let string = text
  // the replacement range unions from NSRange() and therefore grows from 0
  let replacementRange: TextRange = [0, 0]
  const moved: (TextRange | null)[] = selectedRanges.map(() => null)

  for (const lineRange of lineRanges) {
    const upperLineRange = lineRangeFor(string, lineRange[0] - 1)
    let lineString = string.slice(lineRange[0], lineRange[1])
    let upperLineString = string.slice(upperLineRange[0], upperLineRange[1])

    // last line: steal the upper line's ending so the text keeps one per line
    if (!endsWithLineBreak(lineString)) {
      const popped = popLineEnding(upperLineString)
      if (popped !== null) {
        upperLineString = popped.rest
        lineString += popped.ending
      }
    }

    const editRange = rangeUnion(lineRange, upperLineRange)
    string =
      string.slice(0, editRange[0]) + lineString + upperLineString + string.slice(editRange[1])
    replacementRange = rangeUnion(replacementRange, editRange)

    const offset = -rangeLength(upperLineRange)
    selectedRanges.forEach((selectedRange, index) => {
      const intersection = rangeIntersection(selectedRange, editRange)
      const shifted =
        intersection !== null
          ? rangeShifted(intersection, offset)
          : rangeTouchesIndex(editRange, selectedRange[0])
            ? rangeShifted(selectedRange, offset)
            : null
      if (shifted !== null) {
        const existing = moved[index]
        moved[index] = existing !== null && existing !== undefined ? rangeUnion(existing, shifted) : shifted
      }
    })
  }

  const selections = sortRangesByLocation(
    uniquedRanges(moved.filter((range): range is TextRange => range !== null)),
  )
  const insert = string.slice(replacementRange[0], replacementRange[1])
  return {
    changes: [{ from: replacementRange[0], to: replacementRange[1], insert }],
    selections,
  }
}

/** `String.moveLineDown(in:)` — moves the lines intersecting the selections down. */
export function moveLineDown(text: string, selectedRanges: readonly TextRange[]): EditPlan | null {
  const lineRanges = lineRangesFor(text, selectedRanges)

  // cannot move down if one of the selections is already in the last line
  if (
    lineRanges.length === 0 ||
    (lineRanges[lineRanges.length - 1]![1] === text.length && !endsWithLineBreak(text))
  ) {
    return null
  }

  let string = text
  let replacementRange: TextRange = [0, 0]
  const moved: (TextRange | null)[] = selectedRanges.map(() => null)

  for (const lineRange of [...lineRanges].reverse()) {
    const lowerLineRange = lineRangeFor(string, lineRange[1])
    let lineString = string.slice(lineRange[0], lineRange[1])
    let lowerLineString = string.slice(lowerLineRange[0], lowerLineRange[1])

    // last line: hand the moving line's ending down to the swapped-up line
    if (!endsWithLineBreak(lowerLineString)) {
      const popped = popLineEnding(lineString)
      if (popped !== null) {
        lineString = popped.rest
        lowerLineString += popped.ending
      }
    }

    const editRange = rangeUnion(lineRange, lowerLineRange)
    string =
      string.slice(0, editRange[0]) + lowerLineString + lineString + string.slice(editRange[1])
    replacementRange = rangeUnion(replacementRange, editRange)

    const lowerLength = rangeLength(lowerLineRange)
    const popped = popLineEnding(lowerLineString)
    const offset = endsWithLineBreak(lineString)
      ? lowerLength
      : lowerLength + (popped !== null ? popped.ending.length : 0)

    selectedRanges.forEach((selectedRange, index) => {
      const intersection = rangeIntersection(selectedRange, editRange)
      const shifted =
        intersection !== null
          ? rangeShifted(intersection, offset)
          : rangeTouchesIndex(editRange, selectedRange[0])
            ? rangeShifted(selectedRange, lowerLength)
            : null
      if (shifted !== null) {
        const existing = moved[index]
        moved[index] = existing !== null && existing !== undefined ? rangeUnion(existing, shifted) : shifted
      }
    })
  }

  const selections = sortRangesByLocation(
    uniquedRanges(moved.filter((range): range is TextRange => range !== null)),
  )
  const insert = string.slice(replacementRange[0], replacementRange[1])
  return {
    changes: [{ from: replacementRange[0], to: replacementRange[1], insert }],
    selections,
  }
}

// MARK: Sort / Reverse / Shuffle

/**
 * `String.sortLinesAscending(in:baseLineEnding:)` — sorts the lines in the
 * range with a localized standard comparison.
 */
export function sortLinesAscending(
  text: string,
  range: TextRange,
  baseLineEnding: string | null = null,
): EditPlan | null {
  const collator = new Intl.Collator()
  return sortLines(text, range, baseLineEnding, (lines) =>
    [...lines].sort((a, b) => collator.compare(a.contents, b.contents)),
  )
}

/** `String.reverseLines(in:baseLineEnding:)` */
export function reverseLines(
  text: string,
  range: TextRange,
  baseLineEnding: string | null = null,
): EditPlan | null {
  return sortLines(text, range, baseLineEnding, (lines) => [...lines].reverse())
}

/** `String.shuffleLines(in:baseLineEnding:)` */
export function shuffleLines(
  text: string,
  range: TextRange,
  baseLineEnding: string | null = null,
): EditPlan | null {
  return sortLines(text, range, baseLineEnding, (lines) => {
    const shuffled = [...lines]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const swap = shuffled[i]!
      shuffled[i] = shuffled[j]!
      shuffled[j] = swap
    }
    return shuffled
  })
}

function sortLines(
  text: string,
  range: TextRange,
  baseLineEnding: string | null,
  predicate: (lines: LogicalLine[]) => LogicalLine[],
): EditPlan | null {
  const lineRange = lineRangeFor(text, range[0], range[1])
  const lines = logicalLines(text, lineRange[0], lineRange[1])
  const includesTrailingLineEnding =
    lines.length > 0 && lines[lines.length - 1]!.lineEnding !== null

  // do nothing with a single line
  const base = baseLineEnding ?? lines.find((line) => line.lineEnding !== null)?.lineEnding ?? null
  if (lines.length <= 1 || base === null) return null

  const newString = joinedLogicalLines(predicate(lines), base, includesTrailingLineEnding)
  const contentsRange = lineContentsRangeFor(newString, 0, newString.length)
  const length = contentsRange[1] - contentsRange[0]

  return {
    changes: [{ from: lineRange[0], to: lineRange[1], insert: newString }],
    selections: [[lineRange[0], lineRange[0] + length]],
  }
}

// MARK: Delete / Duplicate

/** `String.deleteDuplicateLine(in:)` — keeps the first occurrence. */
export function deleteDuplicateLine(
  text: string,
  selectedRanges: readonly TextRange[],
): EditPlan | null {
  const lineContentsRanges = sortRangesByLocation(
    uniquedRanges(
      selectedRanges
        .map(([from, to]) => lineRangeFor(text, from, to))
        .flatMap(([from, to]) => lineContentsRangesIn(text, from, to)),
    ),
  )

  const replacementRanges: TextRange[] = []
  const uniqueLines = new Set<string>()
  for (const contentsRange of lineContentsRanges) {
    const line = text.slice(contentsRange[0], contentsRange[1])
    if (uniqueLines.has(line)) {
      replacementRanges.push(lineRangeFor(text, contentsRange[0], contentsRange[1]))
    } else {
      uniqueLines.add(line)
    }
  }

  if (replacementRanges.length === 0) return null

  return { changes: replacementRanges.map(([from, to]) => ({ from, to, insert: '' })) }
}

/** `String.duplicateLine(in:lineEnding:)` — duplicates selected lines below. */
export function duplicateLine(
  text: string,
  selectedRanges: readonly TextRange[],
  lineEnding: string,
): EditPlan | null {
  if (selectedRanges.length === 0) return null

  // group the ranges sharing the same lines
  const groups: TextRange[][] = []
  for (const range of sortRangesByLocation([...selectedRanges])) {
    const lastGroup = groups[groups.length - 1]
    const last = lastGroup?.[lastGroup.length - 1]
    if (
      last !== undefined &&
      rangesIntersect(lineRangeFor(text, last[0], last[1]), lineRangeFor(text, range[0], range[1]))
    ) {
      lastGroup!.push(range)
    } else {
      groups.push([range])
    }
  }

  const changes: EditPlan['changes'] = []
  const selections: TextRange[] = []
  let offset = 0
  for (const group of groups) {
    const unionRange = group.reduce(rangeUnion, group[0]!)
    const lineRange = lineRangeFor(text, unionRange[0], unionRange[1])
    let lineString = text.slice(lineRange[0], lineRange[1])

    // add a line break if it is the last line
    if (!endsWithLineBreak(lineString)) lineString += lineEnding

    changes.push({ from: lineRange[0], to: lineRange[0], insert: lineString })

    offset += lineString.length
    for (const range of group) {
      selections.push(rangeShifted(range, offset))
    }
  }

  return { changes, selections }
}

/** `String.deleteLine(in:)` — removes the lines intersecting the selections. */
export function deleteLine(text: string, selectedRanges: readonly TextRange[]): EditPlan | null {
  if (selectedRanges.length === 0) return null

  const lineRanges = lineRangesFor(text, selectedRanges)

  const selections: TextRange[] = []
  let offset = 0
  for (const range of lineRanges) {
    selections.push([range[0] + offset, range[0] + offset])
    offset -= rangeLength(range)
  }

  return {
    changes: lineRanges.map(([from, to]) => ({ from, to, insert: '' })),
    selections: sortRangesByLocation(uniquedRanges(selections)),
  }
}

// MARK: Join

/**
 * `String.joinLines(in:)` — collapses line breaks (and their surrounding
 * whitespace) inside each selection to a single space.
 */
export function joinLinesIn(text: string, selectedRanges: readonly TextRange[]): EditPlan {
  const changes: EditPlan['changes'] = []
  const selections: TextRange[] = []
  let offset = 0
  for (const [from, to] of selectedRanges) {
    const insert = text.slice(from, to).replace(LINE_JOIN_PATTERN, ' ')
    changes.push({ from, to, insert })
    selections.push([from + offset, from + offset + insert.length])
    offset += insert.length - (to - from)
  }
  return { changes, selections }
}

/**
 * `String.joinLines(after:)` — joins each selected line with the subsequent
 * line by collapsing the break and surrounding whitespace to a single space.
 */
export function joinLinesAfter(text: string, selectedRanges: readonly TextRange[]): EditPlan {
  const lineRanges = lineRangesFor(text, selectedRanges)
  const changes: EditPlan['changes'] = []
  for (const lineRange of lineRanges) {
    LINE_JOIN_PATTERN.lastIndex = lineRange[0]
    const match = LINE_JOIN_PATTERN.exec(text)
    if (match === null) continue // in the last line
    changes.push({ from: match.index, to: match.index + match[0].length, insert: ' ' })
  }
  return { changes }
}

// MARK: Trim

/** `String.rangesOfTrailingWhitespace(ignoringEmptyLines:)` */
export function rangesOfTrailingWhitespace(
  text: string,
  ignoringEmptyLines: boolean,
): TextRange[] {
  const result: TextRange[] = []
  for (const [from, to] of lineContentsRangesIn(text, 0, text.length)) {
    let start = to
    while (start > from) {
      const code = text.charCodeAt(start - 1)
      if (code !== 0x20 && code !== 0x09) break
      start -= 1
    }
    if (start === to) continue
    // `(?<!^|[ \t])` — skip whitespace-only lines
    if (ignoringEmptyLines && start === from) continue
    result.push([start, to])
  }
  return result
}

/**
 * `String.trimTrailingWhitespace(ignoringEmptyLines:keepingEditingPoint:in:)`
 * — trims trailing spaces/tabs at line ends. With `keepingEditingPoint`,
 * lines touched by any of `editingRanges` are left alone.
 */
export function trimTrailingWhitespace(
  text: string,
  ignoringEmptyLines: boolean,
  editingRanges: readonly TextRange[],
  keepingEditingPoint = false,
): EditPlan | null {
  const whitespaceRanges = rangesOfTrailingWhitespace(text, ignoringEmptyLines)
  if (whitespaceRanges.length === 0) return null

  const trimmingRanges = keepingEditingPoint
    ? whitespaceRanges.filter((range) => {
        const lineRange = lineRangeFor(text, range[0], range[1])
        return editingRanges.every((editingRange) => !rangesTouch(editingRange, lineRange))
      })
    : whitespaceRanges

  if (trimmingRanges.length === 0) return null

  return {
    changes: trimmingRanges.map(([from, to]) => ({ from, to, insert: '' })),
    selections: editingRanges.map((range) => removedRange(range, trimmingRanges)),
  }
}

/** Re-exported for callers deciding between the two join behaviors. */
export function hasSelection(selectedRanges: readonly TextRange[]): boolean {
  return selectedRanges.some((range) => !rangeIsEmpty(range))
}
