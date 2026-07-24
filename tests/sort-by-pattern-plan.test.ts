import { describe, expect, it } from 'vitest'
import { sortByPatternPlan } from '@shared/text/sortByPatternPlan'
import { defaultSortOptions, type SortPattern } from '@shared/text/lineSort'

/** apply an EditPlan's single change to `text` to read back the result */
function applied(text: string, plan: ReturnType<typeof sortByPatternPlan>): string {
  if (plan === null) return text
  let out = text
  for (const change of [...plan.changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, change.from) + change.insert + out.slice(change.to)
  }
  return out
}

const entireLine: SortPattern = { type: 'entireLine' }

describe('sortByPatternPlan', () => {
  it('sorts the whole document when the range spans it', () => {
    const text = 'banana\napple\ncherry\n'
    const plan = sortByPatternPlan(text, [0, text.length], entireLine, defaultSortOptions())
    expect(applied(text, plan)).toBe('apple\nbanana\ncherry\n')
  })

  it('scopes the sort to the lines the range touches', () => {
    const text = 'zeta\nbanana\napple\ncherry\n'
    // range covers only the middle three lines ("banana".."cherry")
    const from = text.indexOf('banana') + 2
    const to = text.indexOf('cherry') + 2
    const plan = sortByPatternPlan(text, [from, to], entireLine, defaultSortOptions())
    expect(applied(text, plan)).toBe('zeta\napple\nbanana\ncherry\n')
  })

  it('selects the sorted block excluding the trailing line ending', () => {
    const text = 'banana\napple\n'
    const plan = sortByPatternPlan(text, [0, text.length], entireLine, defaultSortOptions())
    expect(plan).not.toBeNull()
    // "apple\nbanana" — 12 chars, trailing newline not selected
    expect(plan!.selections).toEqual([[0, 12]])
  })

  it('returns null when already sorted (no-op)', () => {
    const text = 'apple\nbanana\ncherry\n'
    expect(sortByPatternPlan(text, [0, text.length], entireLine, defaultSortOptions())).toBeNull()
  })

  it('sorts by a delimited column', () => {
    const text = 'c,3\na,1\nb,2\n'
    const pattern: SortPattern = { type: 'csv', delimiter: ',', column: 1 }
    const plan = sortByPatternPlan(text, [0, text.length], pattern, defaultSortOptions())
    expect(applied(text, plan)).toBe('a,1\nb,2\nc,3\n')
  })

  it('sorts by a regular-expression capture group', () => {
    const text = 'item-3\nitem-1\nitem-2\n'
    const pattern: SortPattern = {
      type: 'regularExpression',
      searchPattern: 'item-(\\d+)',
      ignoresCase: false,
      usesCaptureGroup: true,
      group: 1,
    }
    const plan = sortByPatternPlan(text, [0, text.length], pattern, defaultSortOptions())
    expect(applied(text, plan)).toBe('item-1\nitem-2\nitem-3\n')
  })

  it('keeps the first line at the top when requested', () => {
    const text = 'header\nbanana\napple\ncherry\n'
    const plan = sortByPatternPlan(text, [0, text.length], entireLine, {
      ...defaultSortOptions(),
      keepsFirstLine: true,
    })
    expect(applied(text, plan)).toBe('header\napple\nbanana\ncherry\n')
  })
})
