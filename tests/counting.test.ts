import { describe, expect, it } from 'vitest'
import {
  columnAt,
  countGraphemes,
  countLines,
  countLinesInRange,
  countSelectedGraphemes,
  countSelectedLines,
  countSelectedWords,
  countWords,
  graphemeLocation,
  lineNumberAt,
  lineStartOffset,
} from '../src/shared/text/counting'

/**
 * Expected values are hand-computed against the semantics of CotEditor's
 * String+Counting.swift (see StringCountingTests.swift for the originals).
 * All offsets are UTF-16 code units.
 */

// 👨‍👩‍👧‍👦 = man+ZWJ+woman+ZWJ+girl+ZWJ+boy: 11 UTF-16 units, 1 grapheme
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}'

describe('countGraphemes', () => {
  const cases: [text: string, expected: number][] = [
    ['', 0],
    ['foo', 3],
    ['\r\n', 1], // CRLF is a single grapheme cluster
    ['\u{1F600}\u{1F1EF}\u{1F1F5}a', 3], // 😀 + regional-indicator pair 🇯🇵 + a
    ['\u{1F44D}\u{1F3FB}', 1], // 👍🏻 thumbs-up + skin tone
    [FAMILY, 1], // emoji ZWJ family collapses to one grapheme
    [`${FAMILY}x`, 2],
    ['cafe\u0301', 4], // combining acute accent joins the final e
    ['e\u0301\u0327', 1], // stacked combining marks
    ['a\r\nb\rc\nd', 7], // a, CRLF, b, CR, c, LF, d
  ]
  it.each(cases)('%j has %i graphemes', (text, expected) => {
    expect(countGraphemes(text)).toBe(expected)
  })

  it('sanity: the family emoji really is 11 code units', () => {
    expect(FAMILY.length).toBe(11)
  })
})

describe('countWords', () => {
  const cases: [text: string, expected: number][] = [
    ['Clarus says moof!', 3],
    ['plain-text', 2], // hyphen splits, like Cocoa's .byWords
    ['!', 0],
    ['', 0],
    ['Hello, world!', 2],
    ['Hello世界', 2], // Hello + 世界 (dictionary segmentation)
    ['日本語とEnglish', 3], // 日本語 + と + English
  ]
  it.each(cases)('%j has %i words', (text, expected) => {
    expect(countWords(text)).toBe(expected)
  })
})

describe('countLines', () => {
  // Swift: the last blank line is excluded; empty doc has 0 lines
  const cases: [text: string, expected: number][] = [
    ['', 0],
    ['a', 1],
    ['\n', 1],
    ['\n\n', 2],
    ['ab\r\ncd', 2],
    ['a\nb c\n\n', 3],
    ['a\r\nb\rc\nd', 4], // mixed CRLF / CR / LF
    ['a\u2028b', 2], // LINE SEPARATOR
    ['a\u0085b', 2], // NEL
    ['\uFEFF', 1],
    ['a\uFEFF\nb', 2],
  ]
  it.each(cases)('%j has %i lines', (text, expected) => {
    expect(countLines(text)).toBe(expected)
  })
})

describe('countLinesInRange', () => {
  const text = 'a\nb c\n\n'

  it.each([
    [0, 0, 0],
    [0, 1, 1], // "a"
    [0, 2, 1], // "a\n"
    [0, 6, 2], // "a\nb c\n"
    [0, 7, 3], // whole doc
  ] as [number, number, number][])('range [%i, %i) has %i lines', (from, to, expected) => {
    expect(countLinesInRange(text, from, to)).toBe(expected)
  })

  it.each([
    [0, 0, 0],
    [0, 1, 1], // "a"
    [0, 2, 2], // "a\n" — the trailing break opens a line
    [0, 6, 3],
    [0, 7, 4],
  ] as [number, number, number][])(
    'range [%i, %i) has %i lines including the last break',
    (from, to, expected) => {
      expect(countLinesInRange(text, from, to, true)).toBe(expected)
    },
  )

  it('does not count a split CRLF as a final break', () => {
    const crlf = 'a\r\nb'
    expect(countLinesInRange(crlf, 0, 2, true)).toBe(1) // "a\r" cuts the CRLF pair
    expect(countLinesInRange(crlf, 0, 3, true)).toBe(2) // "a\r\n"
  })
})

describe('lineNumberAt', () => {
  it('matches the Swift lineNumber(at:) fixtures', () => {
    const text = 'a\nb c\n\n'
    expect(lineNumberAt(text, 0)).toBe(1)
    expect(lineNumberAt(text, 1)).toBe(1)
    expect(lineNumberAt(text, 2)).toBe(2)
    expect(lineNumberAt(text, 5)).toBe(2)
    expect(lineNumberAt(text, 6)).toBe(3)
    expect(lineNumberAt(text, 7)).toBe(4)
  })

  it('treats the LF-side index of a CRLF pair as the previous line', () => {
    const crlf = 'a\r\nb'
    expect(lineNumberAt(crlf, 0)).toBe(1)
    expect(lineNumberAt(crlf, 1)).toBe(1)
    expect(lineNumberAt(crlf, 2)).toBe(1) // between CR and LF
    expect(lineNumberAt(crlf, 3)).toBe(2)
    expect(lineNumberAt(crlf, 4)).toBe(2)
  })

  it('returns 1 for an empty document', () => {
    expect(lineNumberAt('', 0)).toBe(1)
  })
})

describe('columnAt', () => {
  // 'aaa \r\n🐱 ' — 🐱 occupies UTF-16 indices 6–7; line 2 starts at 6
  const text = 'aaa \r\n\u{1F431} '

  it('counts 1-based grapheme columns (Swift columnNumber is 0-based)', () => {
    expect(columnAt(text, 0)).toBe(1)
    expect(columnAt(text, 3)).toBe(4)
    expect(columnAt(text, 4)).toBe(5)
    expect(columnAt(text, 6)).toBe(1) // start of line 2
    expect(columnAt(text, 8)).toBe(2) // after 🐱, one grapheme
    expect(columnAt(text, 9)).toBe(3)
  })
})

describe('lineStartOffset', () => {
  it('finds line starts across mixed line endings', () => {
    const text = 'a\r\nb\rc\nd'
    expect(lineStartOffset(text, 0)).toBe(0)
    expect(lineStartOffset(text, 2)).toBe(0) // inside the CRLF pair
    expect(lineStartOffset(text, 3)).toBe(3)
    expect(lineStartOffset(text, 5)).toBe(5)
    expect(lineStartOffset(text, 7)).toBe(7)
  })
})

describe('graphemeLocation', () => {
  it('counts graphemes from the document start', () => {
    expect(graphemeLocation('', 0)).toBe(0)
    expect(graphemeLocation('abc', 2)).toBe(2)
    expect(graphemeLocation(`${FAMILY}x`, 11)).toBe(1)
    expect(graphemeLocation(`${FAMILY}x`, 12)).toBe(2)
  })
})

describe('countSelectedGraphemes', () => {
  it('sums graphemes over the selected ranges', () => {
    expect(countSelectedGraphemes(`${FAMILY} hello`, [{ from: 0, to: 11 }])).toBe(1)
    expect(countSelectedGraphemes('abc def', [{ from: 0, to: 3 }, { from: 4, to: 7 }])).toBe(6)
    expect(countSelectedGraphemes('abc', [{ from: 1, to: 1 }])).toBe(0)
  })
})

describe('countSelectedWords', () => {
  it('sums words over the selected ranges', () => {
    expect(countSelectedWords('Hello世界 foo', [{ from: 0, to: 7 }])).toBe(2)
    expect(countSelectedWords('one two three', [{ from: 0, to: 3 }, { from: 8, to: 13 }])).toBe(2)
  })
})

describe('countSelectedLines', () => {
  it('counts 0 for a lone caret (Swift empty-range check)', () => {
    expect(countSelectedLines('a\nb', [{ from: 2, to: 2 }])).toBe(0)
  })

  it('counts lines a single range touches, ignoring a trailing break', () => {
    const text = 'a\nb c\n\n'
    expect(countSelectedLines(text, [{ from: 0, to: 7 }])).toBe(3)
    expect(countSelectedLines(text, [{ from: 0, to: 2 }])).toBe(1) // "a\n"
    expect(countSelectedLines(text, [{ from: 0, to: 3 }])).toBe(2) // "a\nb"
  })

  it('dedupes lines shared by multiple ranges (Swift Set of line ranges)', () => {
    const text = 'a\nb\n\nc\n'
    // "a\n" + "b\n" + "\n" — the Swift numberOfLinesInRanges fixture
    expect(
      countSelectedLines(text, [
        { from: 0, to: 2 },
        { from: 2, to: 4 },
        { from: 4, to: 5 },
      ]),
    ).toBe(3)
    // two ranges on the same line count it once
    expect(countSelectedLines('aaa bbb', [{ from: 0, to: 1 }, { from: 4, to: 5 }])).toBe(1)
    // multiple carets DO count their lines, unlike a single caret
    expect(countSelectedLines('a\nb', [{ from: 0, to: 0 }, { from: 2, to: 2 }])).toBe(2)
    expect(countSelectedLines('a\nb', [{ from: 0, to: 0 }, { from: 1, to: 1 }])).toBe(1)
  })

  it('returns 0 for an empty document or no ranges', () => {
    expect(countSelectedLines('', [{ from: 0, to: 0 }])).toBe(0)
    expect(countSelectedLines('abc', [])).toBe(0)
  })
})
