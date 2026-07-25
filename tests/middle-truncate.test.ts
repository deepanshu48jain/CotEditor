import { describe, expect, it, vi } from 'vitest'
import { ELLIPSIS, memoizeMeasurer, middleTruncate } from '@shared/text/middleTruncate'

/**
 * Middle truncation of sidebar labels (AppKit:
 * `NSLineBreakMode.byTruncatingMiddle`, which upstream's file-browser cell sets
 * on its filename field). The renderer measures with a canvas; here a synthetic
 * measurer stands in so the split itself can be pinned down.
 */

/** every character is 10 wide, the ellipsis 6 — proportional enough to test */
const measure = (text: string): number =>
  Array.from(text).reduce((sum, char) => sum + (char === ELLIPSIS ? 6 : 10), 0)

describe('middleTruncate', () => {
  it('leaves a label that fits untouched', () => {
    expect(middleTruncate('notes.md', 200, measure)).toBe('notes.md')
    expect(middleTruncate('', 200, measure)).toBe('')
  })

  it('drops characters from the middle, keeping the head and the tail', () => {
    // 14 characters = 140 wide; 96 fits the ellipsis plus 9 characters
    expect(middleTruncate('Configurations', 96, measure)).toBe('Confi…ions')
    expect(middleTruncate('Configurations', 116, measure)).toBe('Config…tions')
  })

  it('keeps the extension visible, which end truncation would eat', () => {
    const result = middleTruncate('CHANGELOG.md', 76, measure)
    expect(result.startsWith('CHA')).toBe(true)
    expect(result.endsWith('.md')).toBe(true)
    expect(result).toContain(ELLIPSIS)
  })

  it('fills the available width without exceeding it', () => {
    for (const width of [20, 33, 47, 58, 61, 99, 120]) {
      const result = middleTruncate('screenshot-index.png', width, measure)
      expect(measure(result)).toBeLessThanOrEqual(Math.max(width, measure(ELLIPSIS)))
      if (result !== ELLIPSIS && result !== 'screenshot-index.png') {
        // one more kept character would no longer fit
        const kept = Array.from(result).length - 1
        expect(measure(result) + 10).toBeGreaterThan(width)
        expect(kept).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it('never leaves the head shorter than the tail', () => {
    const result = middleTruncate('abcdefghij', 66, measure) // 6 characters kept
    const [head, tail] = result.split(ELLIPSIS)
    expect(head!.length).toBeGreaterThanOrEqual(tail!.length)
    expect(head! + tail!).not.toBe('')
  })

  it('falls back to a bare ellipsis when not even one character each side fits', () => {
    expect(middleTruncate('readme.txt', 20, measure)).toBe(ELLIPSIS)
    expect(middleTruncate('readme.txt', 0, measure)).toBe(ELLIPSIS)
    expect(middleTruncate('ab', 5, measure)).toBe(ELLIPSIS)
  })

  it('splits on code points, never inside a surrogate pair', () => {
    const result = middleTruncate('🐈🐈🐈🐈🐈🐈🐈🐈', 46, measure)
    expect(result).toContain(ELLIPSIS)
    // an intact result round-trips through code-point iteration unchanged
    expect(Array.from(result).join('')).toBe(result)
    expect(result).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(result).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })

  it('measures a logarithmic number of candidates, not one per character', () => {
    const spy = vi.fn(measure)
    middleTruncate('a-very-long-file-name-indeed-for-a-sidebar.markdown', 120, spy)
    expect(spy.mock.calls.length).toBeLessThan(12)
  })
})

describe('memoizeMeasurer', () => {
  it('measures each string once per font and keeps fonts apart', () => {
    const raw = vi.fn((font: string, text: string) => text.length * (font === 'big' ? 20 : 10))
    const { measurer, clear } = memoizeMeasurer(raw)

    expect(measurer('small')('abc')).toBe(30)
    expect(measurer('small')('abc')).toBe(30)
    expect(raw).toHaveBeenCalledTimes(1)

    expect(measurer('big')('abc')).toBe(60)
    expect(raw).toHaveBeenCalledTimes(2)

    clear()
    expect(measurer('small')('abc')).toBe(30)
    expect(raw).toHaveBeenCalledTimes(3)
  })
})
