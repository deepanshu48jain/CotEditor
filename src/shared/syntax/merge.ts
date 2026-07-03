/**
 * Highlight merge — faithful port of CotEditor `Highlight+Sorting.highlights`.
 *
 * Walks the term types in REVERSE declaration order (so `comments` wins over
 * `strings` wins over ... wins over `keywords`), clipping each type's ranges
 * against the union of everything already claimed. Uses a compact sorted
 * disjoint-interval representation (never a per-character array) so large
 * documents stay cheap.
 */

import { TERM_TYPES } from './model'
import type { SyntaxTermType } from './model'
import type { Span } from './keywordConsolidation'

export interface MergedHighlight {
  from: number
  to: number
  type: SyntaxTermType
}

/**
 * Normalises spans into sorted, disjoint intervals, merging touching ones
 * (integer sets treat `[0,3)` and `[3,5)` as contiguous → `[0,5)`) and dropping
 * empty spans.
 */
function normalize(ranges: readonly Span[]): Span[] {
  const filtered = ranges
    .filter((range) => range[1] > range[0])
    .map((range): Span => [range[0], range[1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])

  const result: Span[] = []
  for (const range of filtered) {
    const last = result[result.length - 1]
    if (last && range[0] <= last[1]) {
      if (range[1] > last[1]) last[1] = range[1]
    } else {
      result.push([range[0], range[1]])
    }
  }
  return result
}

/** Union of two normalised interval sets. */
function union(a: readonly Span[], b: readonly Span[]): Span[] {
  if (a.length === 0) return b.map((r): Span => [r[0], r[1]])
  if (b.length === 0) return a.map((r): Span => [r[0], r[1]])
  return normalize([...a, ...b])
}

/** `a` minus `b`, where both are normalised interval sets. */
function subtract(a: readonly Span[], b: readonly Span[]): Span[] {
  if (b.length === 0) return a.map((r): Span => [r[0], r[1]])

  const result: Span[] = []
  let j = 0
  for (const [start, end] of a) {
    let cursor = start
    // skip subtrahend intervals entirely left of the current cursor
    while (j < b.length && b[j]![1] <= cursor) j += 1
    let k = j
    while (k < b.length) {
      const bStart = b[k]![0]
      const bEnd = b[k]![1]
      if (bStart >= end) break
      if (bStart > cursor) result.push([cursor, Math.min(bStart, end)])
      if (bEnd > cursor) cursor = bEnd
      if (cursor >= end) break
      k += 1
    }
    if (cursor < end) result.push([cursor, end])
  }
  return result
}

/**
 * Converts a highlight dictionary into non-overlapping, prioritised spans.
 *
 * @returns Flattened `{ from, to, type }` spans sorted by `from`.
 */
export function mergeHighlights(
  dictionary: Partial<Record<SyntaxTermType, Span[]>>,
): MergedHighlight[] {
  let occupied: Span[] = []
  const result: Partial<Record<SyntaxTermType, Span[]>> = {}

  for (let i = TERM_TYPES.length - 1; i >= 0; i -= 1) {
    const type = TERM_TYPES[i]!
    const ranges = dictionary[type]
    if (!ranges) continue

    const indexes = subtract(normalize(ranges), occupied)
    result[type] = indexes
    occupied = union(occupied, indexes)
  }

  const merged: MergedHighlight[] = []
  for (const type of TERM_TYPES) {
    const ranges = result[type]
    if (!ranges) continue
    for (const [from, to] of ranges) {
      merged.push({ from, to, type })
    }
  }

  merged.sort((a, b) => a.from - b.from)
  return merged
}
