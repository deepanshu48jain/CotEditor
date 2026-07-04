/**
 * Pure inconsistent-line-ending scan (ports LineEndingScanner.swift semantics).
 *
 * The editor buffer is LF-normalized, which erases the original per-line line
 * endings, so this must run on the ORIGINAL decoded file text (in the main
 * process, at open/save time). The majority line ending is treated as the base;
 * every occurrence of a DIFFERENT line ending is reported with its 1-based line
 * number and its character index within the scanned text.
 */

import { LINE_ENDING_CHARS, type LineEnding } from '@shared/documents/types'

/** the six line endings (LF, CR, CRLF, NEL, LS, PS); CRLF before the lone CR */
const LINE_ENDING_PATTERN = '\\r\\n|[\\n\\r\\u0085\\u2028\\u2029]'

/** maps a matched line-ending string back to its LineEnding kind */
const CHAR_TO_LINE_ENDING = new Map<string, LineEnding>(
  (Object.entries(LINE_ENDING_CHARS) as [LineEnding, string][]).map(([le, chars]) => [chars, le]),
)

/** a single line-ending occurrence in the scanned text */
export interface InconsistentLineEndingItem {
  /** 1-based line number the ending terminates */
  line: number
  lineEnding: LineEnding
  /** UTF-16 character index of the line ending within the scanned text */
  index: number
}

export interface InconsistentLineEndingsResult {
  /** the majority (base) line ending; 'lf' when the text has no line breaks */
  baseLineEnding: LineEnding
  /** every occurrence whose kind differs from the base, in document order */
  items: InconsistentLineEndingItem[]
}

/** every line-ending occurrence in the text, in document order */
function collectLineEndings(text: string): InconsistentLineEndingItem[] {
  const items: InconsistentLineEndingItem[] = []
  const regex = new RegExp(LINE_ENDING_PATTERN, 'g')
  let line = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    const lineEnding = CHAR_TO_LINE_ENDING.get(match[0])
    if (!lineEnding) continue
    line += 1
    items.push({ line, lineEnding, index: match.index })
  }
  return items
}

/** counts of each line-ending kind found in the text */
export function countLineEndings(text: string): Record<LineEnding, number> {
  const counts: Record<LineEnding, number> = { lf: 0, cr: 0, crlf: 0, nel: 0, ls: 0, ps: 0 }
  for (const item of collectLineEndings(text)) counts[item.lineEnding] += 1
  return counts
}

/** the most frequent line ending; ties break toward the earliest occurrence */
function majorityLineEnding(occurrences: readonly InconsistentLineEndingItem[]): LineEnding {
  const first = occurrences[0]
  if (!first) return 'lf'

  const counts = new Map<LineEnding, number>()
  const firstSeen = new Map<LineEnding, number>()
  occurrences.forEach((occurrence, order) => {
    counts.set(occurrence.lineEnding, (counts.get(occurrence.lineEnding) ?? 0) + 1)
    if (!firstSeen.has(occurrence.lineEnding)) firstSeen.set(occurrence.lineEnding, order)
  })

  let best = first.lineEnding
  for (const [lineEnding, count] of counts) {
    const bestCount = counts.get(best) ?? 0
    const earlier = (firstSeen.get(lineEnding) ?? 0) < (firstSeen.get(best) ?? 0)
    if (count > bestCount || (count === bestCount && earlier)) best = lineEnding
  }
  return best
}

/**
 * Scans the text for line endings inconsistent with the majority (base) one.
 *
 * @param text The ORIGINAL (non-normalized) decoded document text.
 */
export function scanInconsistentLineEndings(text: string): InconsistentLineEndingsResult {
  const occurrences = collectLineEndings(text)
  const baseLineEnding = majorityLineEnding(occurrences)
  const items = occurrences.filter((occurrence) => occurrence.lineEnding !== baseLineEnding)
  return { baseLineEnding, items }
}
