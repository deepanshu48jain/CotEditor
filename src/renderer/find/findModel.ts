import type { FindMatch } from '@shared/find/types'

/**
 * Pure, store-free pieces of the find feature: search-history bookkeeping,
 * the match → result-table-row mapping used by Find All, and the Go to Line
 * input parser. Kept free of zustand/CodeMirror imports so they can be
 * unit-tested headlessly (tests/find-controller.test.ts).
 */

/** CotEditor's `maximumRecents` for the find/replace history menus. */
export const MAX_FIND_HISTORY = 20

/**
 * Adds `value` to a history list: most-recent-first, deduplicated, capped at
 * `max` entries. Empty strings are not recorded (as in CotEditor's
 * `appendHistory`).
 */
export function appendHistory(
  history: readonly string[],
  value: string,
  max = MAX_FIND_HISTORY,
): string[] {
  if (value.length === 0) return [...history]
  return [value, ...history.filter((item) => item !== value)].slice(0, max)
}

/** One colored run of a result row's matched-line text. */
export interface ResultSegment {
  text: string
  /** capture-group index owning the run (0 = whole match), or null for plain text */
  group: number | null
}

/** One row of the Find All result table. */
export interface FindResultItem {
  id: number
  lineNumber: number
  /** the match range in the document (for jumping) */
  from: number
  to: number
  /** the (clamped) line content split into per-group colored runs */
  segments: ResultSegment[]
}

/** Number of rotating highlight hues for capture groups (group index mod count). */
export const RESULT_HUE_COUNT = 5

/**
 * Maps matches to result-table rows: 1-based line number of the match start
 * plus the line's text split into segments colored by capture group. Long
 * lines are clamped to `maxLineLength` characters around the match (CotEditor
 * clamps to 1024 to avoid out-of-memory rows). When capture groups overlap,
 * the highest-numbered group wins (CotEditor paints group colors in order, so
 * the last write wins).
 */
export function matchesToResultItems(
  text: string,
  matches: readonly FindMatch[],
  maxLineLength = 1024,
): FindResultItem[] {
  // line-start offsets, ascending; lineStarts[i] begins line i + 1
  const lineStarts: number[] = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    lineStarts.push(i + 1)
  }

  /** index into lineStarts of the line containing `offset` */
  const lineIndexAt = (offset: number): number => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if ((lineStarts[mid] ?? 0) <= offset) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  return matches.map((match, index) => {
    const lineIndex = lineIndexAt(match.from)
    const lineFrom = lineStarts[lineIndex] ?? 0
    const nextStart = lineStarts[lineIndex + 1]
    let lineTo = nextStart !== undefined ? nextStart - 1 : text.length
    // CRLF documents: exclude the carriage return from the displayed line
    if (lineTo > lineFrom && text.charCodeAt(lineTo - 1) === 0x0d) lineTo -= 1

    // clamp the window around the match on very long lines
    let windowFrom = lineFrom
    let windowTo = Math.min(lineTo, windowFrom + maxLineLength)
    if (match.from > windowTo) {
      windowFrom = Math.max(lineFrom, Math.min(match.from - 16, lineTo - maxLineLength))
      windowTo = Math.min(lineTo, windowFrom + maxLineLength)
    }

    // participating, non-empty groups clipped to the window
    const groups = match.groups
      .map((range, group) => (range === null ? null : { ...range, group }))
      .filter((range): range is { from: number; to: number; group: number } => {
        return range !== null && range.from < range.to
      })

    const cuts = new Set<number>([windowFrom, windowTo])
    for (const range of groups) {
      const a = Math.max(windowFrom, Math.min(range.from, windowTo))
      const b = Math.max(windowFrom, Math.min(range.to, windowTo))
      if (a < b) {
        cuts.add(a)
        cuts.add(b)
      }
    }
    const points = [...cuts].sort((a, b) => a - b)

    const segments: ResultSegment[] = []
    for (let p = 0; p < points.length - 1; p += 1) {
      const a = points[p] ?? 0
      const b = points[p + 1] ?? 0
      if (a >= b) continue
      let group: number | null = null
      for (let g = groups.length - 1; g >= 0; g -= 1) {
        const range = groups[g]
        if (range !== undefined && range.from <= a && range.to >= b) {
          group = range.group
          break
        }
      }
      segments.push({ text: text.slice(a, b), group })
    }

    return { id: index, lineNumber: lineIndex + 1, from: match.from, to: match.to, segments }
  })
}

/** A parsed Go to Line input. */
export interface GoToLineTarget {
  /** 1-based line number; a signed offset from the current line when relative */
  line: number
  /** 1-based column, or null when omitted */
  column: number | null
  /** true when the input had an explicit `+`/`-` sign */
  relative: boolean
}

/**
 * Parses the Go to Line field: `line`, `line:column`, or a relative jump
 * `+n` / `-n` (like CotEditor's location string). Returns null for anything
 * else.
 */
export function parseGoToLine(input: string): GoToLineTarget | null {
  const m = /^\s*([+-]?)(\d+)(?::(\d+))?\s*$/.exec(input)
  if (m === null) return null
  const sign = m[1] ?? ''
  const magnitude = Number.parseInt(m[2] ?? '0', 10)
  const column = m[3] !== undefined ? Number.parseInt(m[3], 10) : null
  return {
    line: sign === '-' ? -magnitude : magnitude,
    column,
    relative: sign !== '',
  }
}
