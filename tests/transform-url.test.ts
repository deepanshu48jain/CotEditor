import { describe, expect, it } from 'vitest'
import { decodeURL, encodeURL } from '@shared/text/transform'

/**
 * Item 2 (upstream): "URL Decode" (EditorTextView.decodeURL, i.e. Swift's
 * `removingPercentEncoding ?? substring`) must never throw on malformed
 * percent-encoding — it returns the input unchanged. `decodeURIComponent`
 * throws a URIError on such input, so the implementation has to swallow it.
 */
describe('decodeURL on invalid percent-encoding', () => {
  it('returns the input unchanged for a truncated multi-byte sequence', () => {
    // "%E0%A4%A" is a valid UTF-8 lead + one-and-a-half continuation bytes: invalid
    expect(() => decodeURL('%E0%A4%A')).not.toThrow()
    expect(decodeURL('%E0%A4%A')).toBe('%E0%A4%A')
  })

  it('returns the input unchanged for a lone percent sign', () => {
    expect(() => decodeURL('%')).not.toThrow()
    expect(decodeURL('%')).toBe('%')
  })

  it('returns the input unchanged for a percent followed by non-hex digits', () => {
    expect(decodeURL('100% done')).toBe('100% done')
    expect(decodeURL('%ZZ')).toBe('%ZZ')
    expect(decodeURL('%G0')).toBe('%G0')
  })

  it('still decodes valid percent-encoding normally', () => {
    expect(decodeURL('%E3%81%82')).toBe('あ') // valid UTF-8 for U+3042
    expect(decodeURL('a%20b')).toBe('a b')
  })
})

describe('encodeURL on invalid percent-encoding', () => {
  it('leaves already-invalid input untouched rather than throwing (removingPercentEncoding == nil)', () => {
    expect(() => encodeURL('%E0%A4%A')).not.toThrow()
    expect(encodeURL('%E0%A4%A')).toBe('%E0%A4%A')
    expect(encodeURL('%')).toBe('%')
  })
})
