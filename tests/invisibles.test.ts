import { describe, expect, it } from 'vitest'
import { classifyInvisible } from '../src/renderer/editor/cm/invisibles'
import {
  leadingWhitespace,
  leadingWhitespaceColumns,
} from '../src/renderer/editor/cm/indentMetrics'

describe('classifyInvisible', () => {
  it('classifies line breaks (LF, CR, NEL, LS, PS)', () => {
    for (const code of [0x0a, 0x0d, 0x0085, 0x2028, 0x2029]) {
      expect(classifyInvisible(code)).toBe('newLine')
    }
  })

  it('classifies tab and space', () => {
    expect(classifyInvisible(0x09)).toBe('tab')
    expect(classifyInvisible(0x20)).toBe('space')
  })

  it('classifies no-break spaces', () => {
    for (const code of [0x00a0, 0x2007, 0x202f]) {
      expect(classifyInvisible(code)).toBe('noBreakSpace')
    }
  })

  it('classifies the ideographic full-width space', () => {
    expect(classifyInvisible(0x3000)).toBe('fullwidthSpace')
  })

  it('classifies other Unicode Zs whitespace', () => {
    expect(classifyInvisible(0x2000)).toBe('otherWhitespace')
    expect(classifyInvisible(0x200a)).toBe('otherWhitespace')
    expect(classifyInvisible(0x205f)).toBe('otherWhitespace')
  })

  it('classifies C0/C1 and invisible format controls', () => {
    expect(classifyInvisible(0x0000)).toBe('otherControl')
    expect(classifyInvisible(0x001f)).toBe('otherControl')
    expect(classifyInvisible(0x007f)).toBe('otherControl')
    expect(classifyInvisible(0x009f)).toBe('otherControl')
    expect(classifyInvisible(0x200b)).toBe('otherControl') // ZERO WIDTH SPACE
    expect(classifyInvisible(0xfeff)).toBe('otherControl') // BOM
  })

  it('returns null for ordinary visible characters', () => {
    for (const ch of ['A', '0', '#', 'あ', '€']) {
      expect(classifyInvisible(ch.charCodeAt(0))).toBeNull()
    }
  })

  it('prefers newLine/tab over the overlapping C0 control range', () => {
    // 0x09/0x0a fall inside 0x00–0x1F but must resolve to their specific kinds
    expect(classifyInvisible(0x09)).toBe('tab')
    expect(classifyInvisible(0x0a)).toBe('newLine')
  })
})

describe('leadingWhitespace', () => {
  it('returns the run of spaces and tabs at the start', () => {
    expect(leadingWhitespace('  \tcode')).toBe('  \t')
    expect(leadingWhitespace('code')).toBe('')
    expect(leadingWhitespace('\t\tx')).toBe('\t\t')
  })

  it('stops at the first non-indent character', () => {
    expect(leadingWhitespace('  a  b')).toBe('  ')
  })
})

describe('leadingWhitespaceColumns', () => {
  it('counts spaces one column each', () => {
    expect(leadingWhitespaceColumns('    x', 4)).toBe(4)
  })

  it('expands tabs to the next tab stop', () => {
    expect(leadingWhitespaceColumns('\tx', 4)).toBe(4)
    expect(leadingWhitespaceColumns('\t\tx', 4)).toBe(8)
  })

  it('mixes spaces and tabs against tab stops', () => {
    // two spaces (col 2) then a tab advances to col 4
    expect(leadingWhitespaceColumns('  \tx', 4)).toBe(4)
    // three spaces (col 3) then a tab advances to col 4
    expect(leadingWhitespaceColumns('   \tx', 4)).toBe(4)
  })

  it('stops at the first non-indent character', () => {
    expect(leadingWhitespaceColumns('  x  ', 4)).toBe(2)
  })

  it('treats a non-positive tabWidth as 1', () => {
    expect(leadingWhitespaceColumns('\tx', 0)).toBe(1)
  })
})
