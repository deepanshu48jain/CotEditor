import { describe, expect, it } from 'vitest'
import {
  BOM_UTF16BE,
  BOM_UTF16LE,
  BOM_UTF32BE,
  BOM_UTF32LE,
  BOM_UTF8,
  availableEncodings,
  bomForEncoding,
  normalizeEncodingLabel,
  sniffBOM,
  textCodec,
} from '../src/main/documents/codec'
import { detectEncoding, scanEncodingDeclaration } from '../src/main/documents/EncodingDetector'

/** utf-16be bytes for the given text */
function utf16be(text: string): Buffer {
  return Buffer.from(text, 'utf16le').swap16()
}

/** the full candidate list the app ships with, as the detector receives it */
const ALL_CANDIDATES = availableEncodings()

// -----------------------------------------------------------------------------
// Golden-file round-trip matrix
// -----------------------------------------------------------------------------

/** each encoding paired with a sample string that lives inside its repertoire */
const ROUND_TRIP: [label: string, sample: string][] = [
  ['shift_jis', 'こんにちは、世界！日本語テキスト'],
  ['euc-jp', 'あいうえお漢字とカタカナ、句読点。'],
  ['iso-2022-jp', 'ISO-2022-JP エンコード試験 日本語'],
  ['gb18030', '简体中文测试，你好，世界！'],
  ['big5', '繁體中文測試，中文字型。'],
  ['euc-kr', '한국어 테스트 안녕하세요 세계'],
  ['windows-1251', 'Привет, мир! Кириллица тест.'],
  ['iso-8859-1', 'café naïve Zürich Ñoño àèìòù Åström'],
  ['utf-8', 'Aé日本語🎏 mixed テキスト'],
  ['utf-16le', 'Aé日本語🎏 mixed テキスト'],
  ['utf-16be', 'Aé日本語🎏 mixed テキスト'],
]

describe('codec round-trip matrix', () => {
  it.each(ROUND_TRIP)('%s decodes back to the original', (label, sample) => {
    const bytes = textCodec.encode(sample, label)
    expect(textCodec.decode(bytes, label)).toBe(sample)
  })

  it.each(ROUND_TRIP)('%s reports no lossy characters for in-repertoire text', (label, sample) => {
    expect(textCodec.lossyCheck(sample, label)).toEqual([])
  })

  it('encodes UTF variants byte-identically to Node', () => {
    const sample = 'Aé日本語🎏 mixed テキスト'
    expect(textCodec.encode(sample, 'utf-8').equals(Buffer.from(sample, 'utf8'))).toBe(true)
    expect(textCodec.encode(sample, 'utf-16le').equals(Buffer.from(sample, 'utf16le'))).toBe(true)
    expect(textCodec.encode(sample, 'utf-16be').equals(utf16be(sample))).toBe(true)
  })

  it('produces the canonical golden bytes for a single character', () => {
    // Hiragana あ (U+3042) in each Japanese encoding
    expect(textCodec.encode('あ', 'shift_jis').toString('hex')).toBe('82a0')
    expect(textCodec.encode('あ', 'euc-jp').toString('hex')).toBe('a4a2')
    expect(textCodec.encode('あ', 'iso-2022-jp').toString('hex')).toBe('1b244224221b2842')
  })

  it('round-trips utf-32 through iconv (both endians)', () => {
    const sample = 'A漢🎏z'
    for (const label of ['utf-32le', 'utf-32be']) {
      expect(textCodec.decode(textCodec.encode(sample, label), label)).toBe(sample)
    }
  })
})

// -----------------------------------------------------------------------------
// canEncode / availableEncodings
// -----------------------------------------------------------------------------

describe('codec capabilities', () => {
  it('encodes the whole priority set plus UTF variants', () => {
    for (const label of [
      'utf-8',
      'utf-16',
      'utf-16le',
      'utf-16be',
      'utf-32',
      'utf-32le',
      'utf-32be',
      'shift_jis',
      'euc-jp',
      'iso-2022-jp',
      'gb18030',
      'gbk',
      'big5',
      'euc-kr',
      'windows-1251',
      'x-mac-cyrillic',
      'ibm866',
      'windows-874',
      'macintosh',
      'iso-8859-16',
    ]) {
      expect(textCodec.canEncode(label)).toBe(true)
    }
  })

  it('rejects unknown labels', () => {
    expect(textCodec.canEncode('not-an-encoding')).toBe(false)
    expect(() => textCodec.encode('a', 'not-an-encoding')).toThrow(/unsupported/)
  })

  it('lists usable encodings including the BOM-carrying UTF labels', () => {
    expect(ALL_CANDIDATES).toContain('utf-8')
    expect(ALL_CANDIDATES).toContain('shift_jis')
    expect(ALL_CANDIDATES).toContain('iso-2022-jp')
    expect(ALL_CANDIDATES).toContain('utf-16')
    expect(ALL_CANDIDATES).toContain('utf-32le')
    expect(ALL_CANDIDATES).not.toContain(null)
    expect(ALL_CANDIDATES.every((label) => textCodec.canEncode(label))).toBe(true)
  })
})

// -----------------------------------------------------------------------------
// Strict decode
// -----------------------------------------------------------------------------

describe('decodeStrict', () => {
  it('accepts valid bytes and rejects invalid ones', () => {
    const jp = textCodec.encode('日本語', 'shift_jis')
    expect(textCodec.decodeStrict(jp, 'shift_jis')).toBe('日本語')
    // Shift-JIS bytes are not valid UTF-8
    expect(textCodec.decodeStrict(jp, 'utf-8')).toBeNull()
  })

  it('returns null for encodings TextDecoder cannot strictly validate', () => {
    expect(textCodec.decodeStrict(Buffer.from('abc'), 'utf-32le')).toBeNull()
    expect(textCodec.decodeStrict(Buffer.from('abc'), 'iso-8859-16')).toBeNull()
  })
})

// -----------------------------------------------------------------------------
// BOM helpers
// -----------------------------------------------------------------------------

describe('BOM helpers', () => {
  it('sniffs UTF-32 before UTF-16 (shared FF FE prefix)', () => {
    expect(sniffBOM(Buffer.concat([BOM_UTF32LE, Buffer.from('a\0\0\0', 'latin1')]))).toEqual({
      encoding: 'utf-32le',
      bomLength: 4,
    })
    expect(sniffBOM(Buffer.concat([BOM_UTF32BE, Buffer.from('\0\0\0a', 'latin1')]))).toEqual({
      encoding: 'utf-32be',
      bomLength: 4,
    })
    // FF FE not followed by 00 00 is still UTF-16LE
    expect(sniffBOM(Buffer.concat([BOM_UTF16LE, Buffer.from('a\0', 'latin1')]))).toEqual({
      encoding: 'utf-16le',
      bomLength: 2,
    })
  })

  it('maps UTF-32 labels to their BOM bytes', () => {
    expect(bomForEncoding('utf-32le')).toEqual(BOM_UTF32LE)
    expect(bomForEncoding('utf-32be')).toEqual(BOM_UTF32BE)
    expect(bomForEncoding('utf-32')).toEqual(BOM_UTF32LE)
    expect(bomForEncoding('shift_jis')).toBeNull()
  })

  it('normalizes UTF aliases', () => {
    expect(normalizeEncodingLabel('utf32')).toBe('utf-32le')
    expect(normalizeEncodingLabel('UTF-32')).toBe('utf-32le')
    expect(normalizeEncodingLabel('utf-16')).toBe('utf-16le')
    expect(normalizeEncodingLabel(' Shift_JIS ')).toBe('shift_jis')
  })
})

// -----------------------------------------------------------------------------
// Detection cascade
// -----------------------------------------------------------------------------

describe('detectEncoding — BOM', () => {
  it('detects a UTF-8 BOM', () => {
    const buf = Buffer.concat([BOM_UTF8, Buffer.from('héllo', 'utf8')])
    expect(detectEncoding(buf, { candidates: ALL_CANDIDATES, considersDeclaration: false })).toEqual({
      encoding: 'utf-8',
      hasBOM: true,
    })
  })

  it('detects UTF-16 BOMs of both endianness', () => {
    const le = Buffer.concat([BOM_UTF16LE, Buffer.from('日本', 'utf16le')])
    const be = Buffer.concat([BOM_UTF16BE, utf16be('日本')])
    expect(detectEncoding(le, { candidates: ALL_CANDIDATES, considersDeclaration: false })).toEqual({
      encoding: 'utf-16le',
      hasBOM: true,
    })
    expect(detectEncoding(be, { candidates: ALL_CANDIDATES, considersDeclaration: false })).toEqual({
      encoding: 'utf-16be',
      hasBOM: true,
    })
  })

  it('honors a generic utf-16 candidate for a BOM of either endianness', () => {
    const be = Buffer.concat([BOM_UTF16BE, utf16be('x')])
    expect(detectEncoding(be, { candidates: ['utf-16'], considersDeclaration: false })).toEqual({
      encoding: 'utf-16be',
      hasBOM: true,
    })
  })
})

describe('detectEncoding — declarations', () => {
  const candidates = ['utf-8', 'shift_jis', 'euc-jp', 'euc-kr', 'gbk', 'big5']

  it('honors an HTML <meta charset>', () => {
    const html = '<!DOCTYPE html>\n<meta charset="shift_jis">\n<title>日本語</title>'
    const buf = textCodec.encode(html, 'shift_jis')
    expect(detectEncoding(buf, { candidates, considersDeclaration: true })).toEqual({
      encoding: 'shift_jis',
      hasBOM: false,
    })
  })

  it('honors a Python coding declaration', () => {
    const py = '#!/usr/bin/env python\n# -*- coding: euc-jp -*-\nprint("日本語")\n'
    const buf = textCodec.encode(py, 'euc-jp')
    expect(detectEncoding(buf, { candidates, considersDeclaration: true })).toEqual({
      encoding: 'euc-jp',
      hasBOM: false,
    })
  })

  it('honors a CSS @charset at the file start', () => {
    const css = '@charset "euc-kr";\nbody { color: red; }\n'
    const buf = textCodec.encode(css, 'euc-kr')
    expect(detectEncoding(buf, { candidates, considersDeclaration: true })).toEqual({
      encoding: 'euc-kr',
      hasBOM: false,
    })
  })

  it('maps IANA aliases in declarations to WHATWG labels', () => {
    expect(scanEncodingDeclaration(Buffer.from('@charset "Shift-JIS";', 'latin1'))).toBe('shift_jis')
    expect(scanEncodingDeclaration(Buffer.from('<meta charset="gb2312">', 'latin1'))).toBe('gbk')
    expect(scanEncodingDeclaration(Buffer.from('# coding: utf8', 'latin1'))).toBe('utf-8')
    expect(scanEncodingDeclaration(Buffer.from('plain text, no declaration', 'latin1'))).toBeNull()
  })

  it('ignores a declaration that is not among the candidates', () => {
    const css = '@charset "big5";\np{}'
    const buf = textCodec.encode(css, 'big5')
    // big5 excluded from candidates -> declaration dropped, ASCII falls to utf-8
    const result = detectEncoding(buf, { candidates: ['utf-8', 'shift_jis'], considersDeclaration: true })
    expect(result).toEqual({ encoding: 'utf-8', hasBOM: false })
  })

  it('does not scan declarations when considersDeclaration is false', () => {
    const html = '<meta charset="shift_jis">\n日本語'
    const buf = textCodec.encode(html, 'shift_jis')
    // Shift-JIS bytes are invalid UTF-8, so the cascade lands on shift_jis anyway,
    // but only because it is a candidate — not because of the declaration.
    const result = detectEncoding(buf, { candidates, considersDeclaration: false })
    expect(result.hasBOM).toBe(false)
    expect(result.encoding).toBe('shift_jis')
  })
})

describe('detectEncoding — candidate cascade', () => {
  it('falls through to the first strictly-decodable candidate', () => {
    const jp = textCodec.encode('日本語のテキスト', 'euc-jp')
    // utf-8 fails, shift_jis fails, euc-jp succeeds
    const result = detectEncoding(jp, {
      candidates: ['utf-8', 'shift_jis', 'euc-jp'],
      considersDeclaration: true,
    })
    expect(result).toEqual({ encoding: 'euc-jp', hasBOM: false })
  })

  it('keeps plain ASCII as the first candidate (utf-8)', () => {
    const buf = Buffer.from('hello world\nsecond line\n', 'utf8')
    const result = detectEncoding(buf, {
      candidates: ['utf-8', 'shift_jis'],
      considersDeclaration: true,
    })
    expect(result).toEqual({ encoding: 'utf-8', hasBOM: false })
  })

  it('picks a non-UTF candidate for bytes that are not valid UTF-8', () => {
    const cyr = textCodec.encode('Текст', 'windows-1251')
    const result = detectEncoding(cyr, {
      candidates: ['utf-8', 'windows-1251'],
      considersDeclaration: false,
    })
    expect(result).toEqual({ encoding: 'windows-1251', hasBOM: false })
  })

  it('falls back to utf-8 when no candidate decodes', () => {
    const jp = textCodec.encode('日本語', 'shift_jis')
    expect(detectEncoding(jp, { candidates: ['utf-8'], considersDeclaration: false })).toEqual({
      encoding: 'utf-8',
      hasBOM: false,
    })
  })
})

// -----------------------------------------------------------------------------
// Lossy checking
// -----------------------------------------------------------------------------

describe('lossyCheck', () => {
  it('flags a character outside the target charset', () => {
    // € is absent from ISO-8859-1 (it lives in ISO-8859-15 / Windows-1252)
    expect(textCodec.lossyCheck('a€b', 'iso-8859-1')).toEqual([{ char: '€', index: 1 }])
  })

  it('flags CJK characters when saving as a single-byte encoding', () => {
    const lossy = textCodec.lossyCheck('x日y', 'windows-1251')
    expect(lossy).toEqual([{ char: '日', index: 1 }])
  })

  it('reports the correct UTF-16 offset past a surrogate pair', () => {
    // 🎏 is a surrogate pair (2 UTF-16 units); the following € sits at index 3
    const lossy = textCodec.lossyCheck('🎏€', 'iso-8859-1')
    expect(lossy).toEqual([
      { char: '🎏', index: 0 },
      { char: '€', index: 2 },
    ])
  })

  it('returns nothing for text fully inside the charset', () => {
    expect(textCodec.lossyCheck('Zürich café', 'iso-8859-1')).toEqual([])
    expect(textCodec.lossyCheck('anything at all 🎏 日本', 'utf-8')).toEqual([])
  })
})
