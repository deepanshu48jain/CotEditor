import type { OutlineItem } from '../highlightParser'
import {
  normalizeLevels,
  outlinePolicyFor,
  primaryCapture,
  type OutlineQueryMatch,
  type RawOutlineEntry,
} from './outlineCore'
import { defaultTitle, OUTLINE_FORMATTERS } from './outlineFormatters'

/**
 * Turns the matches of a grammar's `outline.scm` query into jump-bar items
 * (Swift: TreeSitterClient.parseOutline + TreeSitterOutlineFormatting.item).
 * The worker runs the query over its parsed tree and hands the matches here;
 * per-language policies pick the raw nesting depth and formatters build the
 * displayed titles, then depths collapse to compact 0-based levels.
 */
export function extractOutline(
  matches: OutlineQueryMatch[],
  source: string,
  module: string,
): OutlineItem[] {
  const policy = outlinePolicyFor(module)
  const formatter = OUTLINE_FORMATTERS[module] ?? {}

  // document order; a stable sort keeps same-position matches in pattern order
  // (e.g. Swift's "MARK: -" line emitting a separator and a mark)
  const ordered = matches
    .map((match) => ({ match, capture: primaryCapture(match, policy) }))
    .filter((entry) => entry.capture !== null)
    .sort((a, b) => a.capture!.range[0] - b.capture!.range[0])

  const entries: RawOutlineEntry[] = []
  for (const { match, capture } of ordered) {
    if (capture!.kind === 'separator') {
      entries.push({ title: '', range: capture!.range, kind: 'separator', depth: capture!.depth })
      continue
    }
    const titled = formatter.title
      ? formatter.title(match, capture!, source)
      : defaultTitle(capture!, source)
    if (titled === null) continue
    const displayTitle = formatter.formatTitle
      ? formatter.formatTitle(titled.title, capture!.kind)
      : titled.title
    if (displayTitle === null || displayTitle.length === 0) continue
    const entry: RawOutlineEntry = {
      title: displayTitle,
      range: titled.range,
      kind: capture!.kind,
      depth: capture!.depth,
    }
    if (capture!.headingLevel !== undefined) entry.headingLevel = capture!.headingLevel
    entries.push(entry)
  }

  normalizeLevels(entries, policy.normalization)

  return entries.map((entry) => {
    const item: OutlineItem = {
      title: entry.title,
      range: entry.range,
      kind: entry.kind,
      indent: entry.depth,
    }
    if (entry.headingLevel !== undefined) item.headingLevel = entry.headingLevel
    return item
  })
}
