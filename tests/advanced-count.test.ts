import { describe, it, expect } from 'vitest'
import { prepareCountText, countByUnit, type PrepareCountOptions } from '@shared/text/advancedCount'
import { normalizeUnicode } from '@shared/text/normalization'

// unicode fixtures (kept as \u escapes so the source stays ASCII)
const EMOJI = '\u{1F600}' // grinning face: 1 grapheme, 1 scalar, 2 utf-16
const ACUTE = 'e\u0301' // e + combining acute: 1 grapheme, 2 scalars, 2 utf-16
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}' // ZWJ family: 1/7/11
const NBSP = '\u00A0' // no-break space (Zs)
const ROMAN_EIGHT = '\u2167' // ROMAN NUMERAL EIGHT -> NFKC "VIII" -> casefold "viii"

const NONE: PrepareCountOptions = {
  countIgnoresNewlines: false,
  countIgnoresWhitespaces: false,
  countTreatsConsecutiveWhitespaceAsSingle: false,
  countNormalizes: false,
  countNormalizationForm: 'nfc',
}

describe('countByUnit', () => {
  const cases: Array<[string, string, number, number, number]> = [
    // label, text, grapheme, scalar, utf16
    ['ascii', 'a', 1, 1, 1],
    ['emoji', EMOJI, 1, 1, 2],
    ['combining mark', ACUTE, 1, 2, 2],
    ['zwj family', FAMILY, 1, 7, 11],
    ['mixed', `a${EMOJI}${ACUTE}`, 3, 4, 5],
  ]

  it.each(cases)('%s counts by unit', (_label, text, grapheme, scalar, utf16) => {
    expect(countByUnit(text, 'graphemeCluster')).toBe(grapheme)
    expect(countByUnit(text, 'unicodeScalar')).toBe(scalar)
    expect(countByUnit(text, 'utf16')).toBe(utf16)
  })

  it('returns null for the byte unit (computed in main)', () => {
    expect(countByUnit('abc', 'byte')).toBeNull()
  })
})

describe('prepareCountText ignore options', () => {
  it('ignores newlines (LF, CR, CRLF, NEL, LS, PS)', () => {
    const text = 'a\nb\r\nc\rd\u0085e\u2028f\u2029g'
    const out = prepareCountText(text, { ...NONE, countIgnoresNewlines: true })
    expect(out).toBe('abcdefg')
  })

  it('ignores whitespace (space, tab, other Zs)', () => {
    const out = prepareCountText(`a b\tc${NBSP}d`, { ...NONE, countIgnoresWhitespaces: true })
    expect(out).toBe('abcd')
  })

  it('collapses consecutive whitespace to a single space', () => {
    const out = prepareCountText('a   b\t\tc', {
      ...NONE,
      countTreatsConsecutiveWhitespaceAsSingle: true,
    })
    expect(out).toBe('a b c')
  })

  it('collapses newlines too when they are not ignored', () => {
    const out = prepareCountText('a\n\nb', {
      ...NONE,
      countTreatsConsecutiveWhitespaceAsSingle: true,
    })
    expect(out).toBe('a b')
  })

  it('skips collapsing when whitespace is stripped (Swift !ignoresWhitespaces guard)', () => {
    const out = prepareCountText('a  b', {
      ...NONE,
      countIgnoresWhitespaces: true,
      countTreatsConsecutiveWhitespaceAsSingle: true,
    })
    expect(out).toBe('ab')
  })

  it('applies ignore-newlines before ignore-whitespace', () => {
    const out = prepareCountText('a \n b', {
      ...NONE,
      countIgnoresNewlines: true,
      countIgnoresWhitespaces: true,
    })
    expect(out).toBe('ab')
  })
})

describe('prepareCountText normalization', () => {
  it('composes with NFC when normalizing', () => {
    const out = prepareCountText(ACUTE, { ...NONE, countNormalizes: true, countNormalizationForm: 'nfc' })
    expect(out).toBe('\u00E9')
    expect(countByUnit(out, 'unicodeScalar')).toBe(1)
  })

  it('does not normalize when countNormalizes is false', () => {
    const out = prepareCountText(ACUTE, { ...NONE, countNormalizationForm: 'nfc' })
    expect(out).toBe(ACUTE)
  })

  it('maps the settings key nfkcCaseFold to the module form nfkcCasefold', () => {
    const out = prepareCountText(ROMAN_EIGHT, {
      ...NONE,
      countNormalizes: true,
      countNormalizationForm: 'nfkcCaseFold',
    })
    // proves the mapping: an unmapped 'nfkcCaseFold' would fall through
    // normalizeUnicode's switch and yield undefined instead of "viii"
    expect(out).toBe('viii')
    expect(out).toBe(normalizeUnicode(ROMAN_EIGHT, 'nfkcCasefold'))
  })

  it('lower-cases via NFKC casefold', () => {
    const out = prepareCountText('ABC', {
      ...NONE,
      countNormalizes: true,
      countNormalizationForm: 'nfkcCaseFold',
    })
    expect(out).toBe('abc')
  })
})
