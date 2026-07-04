import { describe, expect, it } from 'vitest'
import { TextFind } from '@shared/find/textFind'
import type { FindOptions } from '@shared/find/types'
import {
  MAX_FIND_HISTORY,
  appendHistory,
  matchesToResultItems,
  parseGoToLine,
} from '@renderer/find/findModel'

const base: FindOptions = {
  usesRegex: false,
  ignoresCase: false,
  inSelection: false,
  wraps: false,
  matchesFullWord: false,
  literal: false,
  ignoresDiacritics: false,
  ignoresWidth: false,
  dotMatchesLineSeparators: false,
  anchorsMatchLines: false,
  usesUnicodeBoundaries: false,
  unescapesReplacement: false,
}

function opts(over: Partial<FindOptions> = {}): FindOptions {
  return { ...base, ...over }
}

describe('appendHistory', () => {
  it('prepends the newest entry (most-recent-first)', () => {
    expect(appendHistory(['b', 'c'], 'a')).toEqual(['a', 'b', 'c'])
  })

  it('dedupes an existing entry by moving it to the front', () => {
    expect(appendHistory(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
  })

  it('is a no-op copy for the empty string', () => {
    const history = ['a', 'b']
    const result = appendHistory(history, '')
    expect(result).toEqual(['a', 'b'])
    expect(result).not.toBe(history)
  })

  it('caps the history at MAX_FIND_HISTORY, dropping the oldest', () => {
    const full = Array.from({ length: MAX_FIND_HISTORY }, (_, i) => `item${i}`)
    const result = appendHistory(full, 'new')
    expect(result).toHaveLength(MAX_FIND_HISTORY)
    expect(result[0]).toBe('new')
    expect(result).not.toContain(`item${MAX_FIND_HISTORY - 1}`)
    expect(result[1]).toBe('item0')
  })

  it('does not grow when re-adding a value to a full history', () => {
    const full = Array.from({ length: MAX_FIND_HISTORY }, (_, i) => `item${i}`)
    const result = appendHistory(full, 'item5')
    expect(result).toHaveLength(MAX_FIND_HISTORY)
    expect(result[0]).toBe('item5')
  })
})

describe('matchesToResultItems', () => {
  it('maps textual matches to rows with 1-based line numbers', () => {
    const text = 'alpha\nbeta alpha\ngamma'
    const finder = new TextFind(text, 'alpha', opts())
    const items = matchesToResultItems(text, finder.findAll())

    expect(items.map((i) => i.lineNumber)).toEqual([1, 2])
    expect(items.map((i) => [i.from, i.to])).toEqual([
      [0, 5],
      [11, 16],
    ])
    // row 2: plain prefix, then the whole-match segment (group 0)
    expect(items[1]?.segments).toEqual([
      { text: 'beta ', group: null },
      { text: 'alpha', group: 0 },
    ])
  })

  it('colors capture groups, the highest-numbered group winning overlaps', () => {
    const text = 'abb cd\nxabbb'
    const finder = new TextFind(text, '(a)(b+)', opts({ usesRegex: true }))
    const items = matchesToResultItems(text, finder.findAll())

    expect(items).toHaveLength(2)
    expect(items[0]?.lineNumber).toBe(1)
    expect(items[0]?.segments).toEqual([
      { text: 'a', group: 1 },
      { text: 'bb', group: 2 },
      { text: ' cd', group: null },
    ])
    expect(items[1]?.lineNumber).toBe(2)
    expect(items[1]?.segments).toEqual([
      { text: 'x', group: null },
      { text: 'a', group: 1 },
      { text: 'bbb', group: 2 },
    ])
  })

  it('skips non-participating groups', () => {
    const text = 'ab'
    const finder = new TextFind(text, '(x)?(a)b', opts({ usesRegex: true }))
    const items = matchesToResultItems(text, finder.findAll())
    expect(items[0]?.segments).toEqual([
      { text: 'a', group: 2 },
      { text: 'b', group: 0 },
    ])
  })

  it('excludes the carriage return from CRLF lines', () => {
    const text = 'foo\r\nbar foo'
    const finder = new TextFind(text, 'foo', opts())
    const items = matchesToResultItems(text, finder.findAll())
    expect(items.map((i) => i.lineNumber)).toEqual([1, 2])
    expect(items[0]?.segments).toEqual([{ text: 'foo', group: 0 }])
    expect(items[1]?.segments.map((s) => s.text).join('')).toBe('bar foo')
  })

  it('clamps very long lines to maxLineLength around the match', () => {
    const text = `${'x'.repeat(50)}match${'y'.repeat(50)}`
    const finder = new TextFind(text, 'match', opts())
    const items = matchesToResultItems(text, finder.findAll(), 30)

    const item = items[0]
    expect(item).toBeDefined()
    const rowText = item?.segments.map((s) => s.text).join('') ?? ''
    expect(rowText.length).toBeLessThanOrEqual(30)
    expect(rowText).toContain('match')
    expect(item?.segments.some((s) => s.group === 0 && s.text === 'match')).toBe(true)
  })

  it('returns an empty list for no matches', () => {
    expect(matchesToResultItems('abc', [])).toEqual([])
  })
})

describe('parseGoToLine', () => {
  it('parses a plain line number', () => {
    expect(parseGoToLine('42')).toEqual({ line: 42, column: null, relative: false })
  })

  it('parses line:column', () => {
    expect(parseGoToLine('42:10')).toEqual({ line: 42, column: 10, relative: false })
  })

  it('parses relative jumps', () => {
    expect(parseGoToLine('+5')).toEqual({ line: 5, column: null, relative: true })
    expect(parseGoToLine('-3')).toEqual({ line: -3, column: null, relative: true })
  })

  it('tolerates surrounding whitespace', () => {
    expect(parseGoToLine('  7  ')).toEqual({ line: 7, column: null, relative: false })
  })

  it('rejects malformed input', () => {
    expect(parseGoToLine('')).toBeNull()
    expect(parseGoToLine('abc')).toBeNull()
    expect(parseGoToLine('4:2:1')).toBeNull()
    expect(parseGoToLine('12x')).toBeNull()
  })
})
