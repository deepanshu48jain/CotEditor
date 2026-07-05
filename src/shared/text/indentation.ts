/**
 * Indentation operations, a faithful port of CotEditor's
 * `String+Indenting.swift` (Packages/EditorCore/Sources/TextEditing).
 */

import { rangeIsEmpty, rangesIntersect, type EditPlan, type TextRange } from './editPlan'
import { lineContentsRangesIn, lineRangeFor, lineRangesFor } from './lines'

export type IndentStyle = 'tab' | 'space'

const DETECTION_LINES_MIN = 3
const DETECTION_LINES_MAX = 100

/** `IndentStyle.string(width:)` */
function indentString(style: IndentStyle, width: number): string {
  return style === 'tab' ? '\t' : ' '.repeat(width)
}

/**
 * `String.indent(style:indentWidth:in:)` — shifts every line intersecting the
 * selections one level right.
 */
export function indent(
  text: string,
  style: IndentStyle,
  indentWidth: number,
  selectedRanges: readonly TextRange[],
): EditPlan {
  const indentation = indentString(style, indentWidth)
  const indentLength = indentation.length

  const lineRanges = lineRangesFor(text, selectedRanges, true)
  const changes = lineRanges.map(([from, to]) => ({
    from,
    to,
    insert: indentation + text.slice(from, to),
  }))

  const selections: TextRange[] = selectedRanges.map(([from, to]) => {
    let shift = 0
    for (const lineRange of lineRanges) {
      if (lineRange[0] > from) break
      shift += 1
    }
    let lineCount = 0
    for (const lineRange of lineRanges) {
      if (!rangesIntersect([from, to], lineRange)) break
      lineCount += 1
    }
    const lengthDiff = Math.max(lineCount - 1, 0) * indentLength
    return [from + shift * indentLength, to + shift * indentLength + lengthDiff]
  })

  return { changes, selections }
}

/**
 * `String.outdent(style:indentWidth:in:)` — shifts every line intersecting
 * the selections one level left, or `null` when there is nothing to shift.
 */
export function outdent(
  text: string,
  style: IndentStyle,
  indentWidth: number,
  selectedRanges: readonly TextRange[],
): EditPlan | null {
  const lineRanges = lineRangesFor(text, selectedRanges)
  const lines = lineRanges.map(([from, to]) => text.slice(from, to))
  const dropCounts = lines.map((line) => {
    if (line.startsWith('\t')) return 1
    let count = 0
    while (count < Math.min(indentWidth, line.length) && line[count] === ' ') count += 1
    return count
  })

  // cancel if nothing to shift
  if (!dropCounts.some((count) => count > 0)) return null

  const changes = lineRanges.map(([from, to], index) => ({
    from,
    to,
    insert: lines[index]!.slice(dropCounts[index]!),
  }))

  const droppedRanges: TextRange[] = []
  lineRanges.forEach(([from], index) => {
    const count = dropCounts[index]!
    if (count > 0) droppedRanges.push([from, from + count])
  })

  const selections: TextRange[] = selectedRanges.map(([from, to]) => {
    let offset = 0
    for (const dropped of droppedRanges) {
      if (dropped[0] >= from) break
      const intersection = rangeIntersectionLength(dropped, [from, to])
      offset += intersection > 0 ? intersection : dropped[1] - dropped[0]
    }
    let lengthDiff = 0
    for (const dropped of droppedRanges) {
      lengthDiff += rangeIntersectionLength(dropped, [from, to])
    }
    return [from - offset, to - offset - lengthDiff]
  })

  return { changes, selections }
}

/** The strictly-overlapping length of two ranges (0 when touching only). */
function rangeIntersectionLength(a: TextRange, b: TextRange): number {
  return Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]))
}

/**
 * `String.convertIndentation(to:indentWidth:in:)` — standardizes leading
 * indentation in the selections (whole document when nothing is selected).
 */
export function convertIndentation(
  text: string,
  style: IndentStyle,
  indentWidth: number,
  selectedRanges: readonly TextRange[],
): EditPlan | null {
  if (text.length === 0) return null

  const ranges: readonly TextRange[] = selectedRanges.some((range) => !rangeIsEmpty(range))
    ? selectedRanges
    : [[0, text.length]]

  const changes: EditPlan['changes'] = []
  for (const [from, to] of ranges) {
    const selectedString = text.slice(from, to)
    const convertedString = standardizingIndent(selectedString, style, indentWidth)
    if (convertedString === selectedString) continue // no need to convert
    changes.push({ from, to, insert: convertedString })
  }

  return { changes }
}

/**
 * `String.standardizingIndent(to:tabWidth:)` — converts the leading
 * indentation of every line to the given style.
 */
export function standardizingIndent(text: string, style: IndentStyle, tabWidth: number): string {
  const spaces = ' '.repeat(tabWidth)
  const before = style === 'space' ? '\t' : spaces
  const after = style === 'space' ? spaces : '\t'

  let result = ''
  let position = 0
  for (const [from, to] of lineContentsRangesIn(text, 0, text.length)) {
    result += text.slice(position, from)
    let cursor = from
    let count = 0
    while (cursor + before.length <= to && text.startsWith(before, cursor)) {
      count += 1
      cursor += before.length
    }
    result += after.repeat(count) + text.slice(cursor, to)
    position = to
  }
  result += text.slice(position)
  return result
}

/** `String.detectedIndentStyle` — the predominant style, or `null`. */
export function detectIndentStyle(text: string): IndentStyle | null {
  if (text.length === 0) return null

  let tabCount = 0
  let spaceCount = 0
  let lineCount = 0
  for (const [from, to] of lineContentsRangesIn(text, 0, text.length)) {
    if (text[from] === '\t') {
      tabCount += 1
    } else if (text.startsWith('  ', from) && from + 2 <= to) {
      spaceCount += 1
    }
    lineCount += 1
    if (lineCount >= DETECTION_LINES_MAX) break
  }

  // not enough lines to detect
  if (Math.max(tabCount, spaceCount) < DETECTION_LINES_MIN) return null

  if (tabCount > spaceCount * 2) return 'tab'
  if (spaceCount > tabCount * 2) return 'space'
  return null
}

/**
 * `String.rangeOfIndent(at:)` — the leading whitespace run of the line
 * containing `location`, or `null` when the line has none.
 */
export function rangeOfIndent(text: string, location: number): TextRange | null {
  const lineRange = lineRangeFor(text, location)
  let cursor = lineRange[0]
  while (cursor < lineRange[1] && (text[cursor] === ' ' || text[cursor] === '\t')) cursor += 1
  return cursor > lineRange[0] ? [lineRange[0], cursor] : null
}
