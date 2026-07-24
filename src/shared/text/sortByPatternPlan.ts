/**
 * Bridges the pure pattern-sort engine (`sortLinesByPattern`, lineSort.ts) to
 * an {@link EditPlan}, scoping the sort to the lines touched by `range` exactly
 * like the plain `sortLinesAscending` command does (whole document when the
 * caller passes the full range; the selected lines otherwise). Mirrors the
 * private `sortLines` helper in lineProcessing.ts: the range is expanded to
 * line boundaries, that slice is pattern-sorted, and the plan replaces those
 * lines while re-selecting the sorted block.
 */

import type { EditPlan, TextRange } from './editPlan'
import { lineContentsRangeFor, lineRangeFor } from './lines'
import { sortLinesByPattern, type SortOptions, type SortPattern } from './lineSort'

export function sortByPatternPlan(
  text: string,
  range: TextRange,
  pattern: SortPattern,
  options: SortOptions,
): EditPlan | null {
  const lineRange = lineRangeFor(text, range[0], range[1])
  const source = text.slice(lineRange[0], lineRange[1])
  const sorted = sortLinesByPattern(source, pattern, options)
  if (sorted === source) return null

  const contentsRange = lineContentsRangeFor(sorted, 0, sorted.length)
  const length = contentsRange[1] - contentsRange[0]
  return {
    changes: [{ from: lineRange[0], to: lineRange[1], insert: sorted }],
    selections: [[lineRange[0], lineRange[0] + length]],
  }
}
