/**
 * Incremental tree-sitter parsing support: converts CodeMirror-style changed
 * ranges (`iterChangedRanges` tuples between the previously parsed text and
 * the current one) into the `tree.edit()` records web-tree-sitter expects,
 * including the row/column points. Pure logic — the highlight worker owns the
 * cached tree; this module owns the coordinate math.
 */

export interface TreePoint {
  row: number
  /** UTF-16 code units since the last newline (web-tree-sitter's unit) */
  column: number
}

/** one changed range: [fromA, toA) in the old text became [fromB, toB) in the new */
export interface ChangedRange {
  fromA: number
  toA: number
  fromB: number
  toB: number
}

/** mirrors web-tree-sitter's Edit record */
export interface TreeSitterEdit {
  startIndex: number
  oldEndIndex: number
  newEndIndex: number
  startPosition: TreePoint
  oldEndPosition: TreePoint
  newEndPosition: TreePoint
}

/** the point after walking `text[from, to)` starting at `point` */
function advancePoint(point: TreePoint, text: string, from: number, to: number): TreePoint {
  let { row, column } = point
  let i = from
  for (;;) {
    const nl = text.indexOf('\n', i)
    if (nl === -1 || nl >= to) {
      column += to - i
      break
    }
    row++
    column = 0
    i = nl + 1
  }
  return { row, column }
}

/**
 * Builds the `tree.edit()` records for a batch of changed ranges (ascending,
 * non-overlapping — CodeMirror's `iterChangedRanges` order), to be applied to
 * the old text's tree IN ORDER before re-parsing with the new text.
 *
 * Coordinates: edits apply sequentially, so record k must be expressed in the
 * tree's space after records 1…k-1 — which, for ascending ranges, equals the
 * NEW text up to the range's start and the OLD text after it. Hence
 * `startIndex = fromB` and `oldEndIndex = toA + (fromB - fromA)`, with the
 * old-end point derived by walking the replaced OLD segment from the start
 * point.
 */
export function computeTreeEdits(
  oldText: string,
  newText: string,
  ranges: ChangedRange[],
): TreeSitterEdit[] {
  const edits: TreeSitterEdit[] = []
  let point: TreePoint = { row: 0, column: 0 }
  let scanned = 0 // index in newText that `point` corresponds to
  for (const { fromA, toA, fromB, toB } of ranges) {
    const startPosition = advancePoint(point, newText, scanned, fromB)
    const newEndPosition = advancePoint(startPosition, newText, fromB, toB)
    const oldEndPosition = advancePoint(startPosition, oldText, fromA, toA)
    edits.push({
      startIndex: fromB,
      oldEndIndex: toA + (fromB - fromA),
      newEndIndex: toB,
      startPosition,
      oldEndPosition,
      newEndPosition,
    })
    point = newEndPosition
    scanned = toB
  }
  return edits
}

/** the new-text length implied by applying `ranges` to a text of `oldLength` */
export function appliedLength(oldLength: number, ranges: ChangedRange[]): number {
  let delta = 0
  for (const { fromA, toA, fromB, toB } of ranges) delta += toB - fromB - (toA - fromA)
  return oldLength + delta
}
