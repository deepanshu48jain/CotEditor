import { describe, expect, it } from 'vitest'
import {
  countLineEndings,
  scanInconsistentLineEndings,
} from '../src/shared/text/lineEndingScan'
import {
  scanIncompatibleCharacters,
  type LossyChar,
} from '../src/shared/text/incompatibleScan'

const NEL = String.fromCodePoint(0x85)
const LS = String.fromCodePoint(0x2028)
const PS = String.fromCodePoint(0x2029)

// -----------------------------------------------------------------------------
// scanInconsistentLineEndings
// -----------------------------------------------------------------------------

describe('scanInconsistentLineEndings', () => {
  it('reports nothing for empty text (base defaults to lf)', () => {
    const result = scanInconsistentLineEndings('')
    expect(result.baseLineEnding).toBe('lf')
    expect(result.items).toEqual([])
  })

  it('reports nothing when every line ending matches', () => {
    const result = scanInconsistentLineEndings('a\nb\nc\n')
    expect(result.baseLineEnding).toBe('lf')
    expect(result.items).toEqual([])
  })

  it('treats the majority line ending as the base', () => {
    const result = scanInconsistentLineEndings('a\nb\nc\r\n')
    expect(result.baseLineEnding).toBe('lf')
    expect(result.items).toEqual([{ line: 3, lineEnding: 'crlf', index: 5 }])
  })

  it('reports the minority when CRLF is the majority', () => {
    const result = scanInconsistentLineEndings('a\r\nb\r\nc\n')
    expect(result.baseLineEnding).toBe('crlf')
    expect(result.items).toEqual([{ line: 3, lineEnding: 'lf', index: 7 }])
  })

  it('counts a CRLF as a single line ending on one line', () => {
    const result = scanInconsistentLineEndings('a\r\nb\nc\nd\n')
    // three LF vs one CRLF -> base lf, the CRLF is inconsistent on line 1
    expect(result.baseLineEnding).toBe('lf')
    expect(result.items).toEqual([{ line: 1, lineEnding: 'crlf', index: 1 }])
  })

  it('recognizes the Unicode line separators (NEL, LS, PS)', () => {
    const result = scanInconsistentLineEndings(`a\nb\nc${NEL}d${LS}e${PS}`)
    expect(result.baseLineEnding).toBe('lf')
    expect(result.items.map((item) => item.lineEnding)).toEqual(['nel', 'ls', 'ps'])
    expect(result.items.map((item) => item.line)).toEqual([3, 4, 5])
  })

  it('breaks ties toward the earliest-seen line ending', () => {
    const result = scanInconsistentLineEndings('a\nb\r')
    expect(result.baseLineEnding).toBe('lf')
    expect(result.items).toEqual([{ line: 2, lineEnding: 'cr', index: 3 }])
  })
})

describe('countLineEndings', () => {
  it('tallies each kind', () => {
    const counts = countLineEndings(`a\nb\r\nc\rd${NEL}`)
    expect(counts).toEqual({ lf: 1, cr: 1, crlf: 1, nel: 1, ls: 0, ps: 0 })
  })
})

// -----------------------------------------------------------------------------
// scanIncompatibleCharacters
// -----------------------------------------------------------------------------

describe('scanIncompatibleCharacters', () => {
  it('returns nothing when there are no lossy characters', () => {
    expect(scanIncompatibleCharacters('hello', [])).toEqual([])
  })

  it('resolves line/column and the converted form', () => {
    const lossy: LossyChar[] = [{ char: 'é', index: 1 }]
    const result = scanIncompatibleCharacters('aébc', lossy, () => '?')
    expect(result).toEqual([{ line: 1, column: 2, index: 1, char: 'é', converted: '?' }])
  })

  it('counts LF line breaks toward line/column', () => {
    const lossy: LossyChar[] = [{ char: 'é', index: 5 }]
    const result = scanIncompatibleCharacters('ab\ncdé', lossy, () => '?')
    expect(result).toEqual([{ line: 2, column: 3, index: 5, char: 'é', converted: '?' }])
  })

  it('uses an empty converted string when the round-trip fails', () => {
    const lossy: LossyChar[] = [{ char: '☃', index: 0 }]
    const result = scanIncompatibleCharacters('☃', lossy, () => null)
    expect(result[0]?.converted).toBe('')
  })

  it('handles multiple characters across lines regardless of input order', () => {
    const text = 'aé\nb\ncñ'
    // a0 e1 \n2 b3 \n4 c5 n6  (accented chars are single UTF-16 units)
    const lossy: LossyChar[] = [
      { char: 'ñ', index: 6 },
      { char: 'é', index: 1 },
    ]
    const result = scanIncompatibleCharacters(text, lossy, (char) => (char === 'é' ? 'e' : 'n'))
    expect(result).toEqual([
      { line: 1, column: 2, index: 1, char: 'é', converted: 'e' },
      { line: 3, column: 2, index: 6, char: 'ñ', converted: 'n' },
    ])
  })
})
