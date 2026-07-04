import { describe, expect, it, vi } from 'vitest'
import {
  BOM_UTF16BE,
  BOM_UTF16LE,
  BOM_UTF8,
  bomForEncoding,
  normalizeEncodingLabel,
  sniffBOM,
  textCodec,
} from '../src/main/documents/codec'
import { denormalize, detectLineEnding, normalizeToLF } from '../src/main/documents/lineEndings'
import { nextUntitledName } from '../src/main/documents/DocumentStore'

// DocumentStore (and its settings/recents imports) load electron at module
// scope; the pure helpers under test never touch it
vi.mock('electron', () => ({
  app: {
    on: () => {},
    getPath: () => '',
    addRecentDocument: () => {},
    clearRecentDocuments: () => {},
  },
  BrowserWindow: { fromId: () => null, getAllWindows: () => [] },
  dialog: {},
}))

const NEL = '\u0085'
const LS = '\u2028'
const PS = '\u2029'

/** utf-16be bytes for the given text */
function utf16be(text: string): Buffer {
  return Buffer.from(text, 'utf16le').swap16()
}

describe('codec', () => {
  it('round-trips utf-8', () => {
    const text = 'héllo wörld 🐸 日本語'
    const bytes = textCodec.encode(text, 'utf-8')
    expect(bytes.equals(Buffer.from(text, 'utf8'))).toBe(true)
    expect(textCodec.decode(bytes, 'utf-8')).toBe(text)
  })

  it('round-trips utf-16le', () => {
    const text = 'テキスト editing 🎏'
    const bytes = textCodec.encode(text, 'utf-16le')
    expect(bytes.equals(Buffer.from(text, 'utf16le'))).toBe(true)
    expect(textCodec.decode(bytes, 'utf-16le')).toBe(text)
  })

  it('round-trips utf-16be including surrogate pairs', () => {
    const text = 'CotEditor 🐸'
    const bytes = textCodec.encode(text, 'utf-16be')
    expect(bytes.equals(utf16be(text))).toBe(true)
    expect(textCodec.decode(bytes, 'utf-16be')).toBe(text)
  })

  it('resolves label aliases and casing', () => {
    expect(normalizeEncodingLabel('UTF-8')).toBe('utf-8')
    expect(normalizeEncodingLabel('utf8')).toBe('utf-8')
    expect(normalizeEncodingLabel('utf-16')).toBe('utf-16le')
    expect(normalizeEncodingLabel(' UTF-16BE ')).toBe('utf-16be')
    expect(textCodec.decode(Buffer.from('a'), 'UTF-8')).toBe('a')
  })

  it('reports encodability across the full encoding table (Phase 4)', () => {
    expect(textCodec.canEncode('utf-8')).toBe(true)
    expect(textCodec.canEncode('utf-16le')).toBe(true)
    expect(textCodec.canEncode('utf-16be')).toBe(true)
    expect(textCodec.canEncode('utf-16')).toBe(true)
    // the full table now supports the CJK/legacy encodings
    expect(textCodec.canEncode('shift_jis')).toBe(true)
    const encoded = textCodec.encode('日本語', 'shift_jis')
    expect(textCodec.decode(encoded, 'shift_jis')).toBe('日本語')
  })
})

describe('BOM helpers', () => {
  it('sniffs the three Phase-2 BOMs', () => {
    expect(sniffBOM(Buffer.concat([BOM_UTF8, Buffer.from('abc')]))).toEqual({
      encoding: 'utf-8',
      bomLength: 3,
    })
    expect(sniffBOM(Buffer.concat([BOM_UTF16LE, Buffer.from('a\0', 'latin1')]))).toEqual({
      encoding: 'utf-16le',
      bomLength: 2,
    })
    expect(sniffBOM(Buffer.concat([BOM_UTF16BE, Buffer.from('\0a', 'latin1')]))).toEqual({
      encoding: 'utf-16be',
      bomLength: 2,
    })
  })

  it('returns null for BOM-less or truncated input', () => {
    expect(sniffBOM(Buffer.alloc(0))).toBeNull()
    expect(sniffBOM(Buffer.from('plain text'))).toBeNull()
    expect(sniffBOM(Buffer.from([0xef, 0xbb]))).toBeNull()
    expect(sniffBOM(Buffer.from([0xfe]))).toBeNull()
  })

  it('maps encodings to their BOM bytes', () => {
    expect(bomForEncoding('utf-8')).toEqual(BOM_UTF8)
    expect(bomForEncoding('utf-16le')).toEqual(BOM_UTF16LE)
    expect(bomForEncoding('utf-16be')).toEqual(BOM_UTF16BE)
    expect(bomForEncoding('utf-16')).toEqual(BOM_UTF16LE)
    expect(bomForEncoding('shift_jis')).toBeNull()
  })
})

describe('line endings', () => {
  it('detects all six forms by the first line break', () => {
    expect(detectLineEnding('a\nb', 'crlf')).toBe('lf')
    expect(detectLineEnding('a\rb', 'lf')).toBe('cr')
    expect(detectLineEnding('a\r\nb', 'lf')).toBe('crlf')
    expect(detectLineEnding(`a${NEL}b`, 'lf')).toBe('nel')
    expect(detectLineEnding(`a${LS}b`, 'lf')).toBe('ls')
    expect(detectLineEnding(`a${PS}b`, 'lf')).toBe('ps')
  })

  it('lets the first line break win in mixed content', () => {
    expect(detectLineEnding('a\nb\r\nc', 'crlf')).toBe('lf')
    expect(detectLineEnding('a\r\nb\rc', 'lf')).toBe('crlf')
    expect(detectLineEnding('a\rb\nc', 'lf')).toBe('cr')
    expect(detectLineEnding(`a${LS}b\nc`, 'lf')).toBe('ls')
  })

  it('falls back when there is no line break', () => {
    expect(detectLineEnding('', 'crlf')).toBe('crlf')
    expect(detectLineEnding('single line', 'cr')).toBe('cr')
  })

  it('normalizes every form to LF', () => {
    expect(normalizeToLF(`a\r\nb\rc\nd${NEL}e${LS}f${PS}g`)).toBe('a\nb\nc\nd\ne\nf\ng')
  })

  it('denormalizes LF text to each form', () => {
    expect(denormalize('a\nb\nc', 'lf')).toBe('a\nb\nc')
    expect(denormalize('a\nb\nc', 'cr')).toBe('a\rb\rc')
    expect(denormalize('a\nb\nc', 'crlf')).toBe('a\r\nb\r\nc')
    expect(denormalize('a\nb\nc', 'nel')).toBe(`a${NEL}b${NEL}c`)
    expect(denormalize('a\nb\nc', 'ls')).toBe(`a${LS}b${LS}c`)
    expect(denormalize('a\nb\nc', 'ps')).toBe(`a${PS}b${PS}c`)
  })
})

describe('open/save byte round-trip', () => {
  /** mirrors DocumentStore: sniff BOM, decode, normalize; then denormalize, encode, re-BOM */
  function openSaveRoundTrip(buf: Buffer): Buffer {
    const bom = sniffBOM(buf)
    const encoding = bom?.encoding ?? 'utf-8'
    const raw = textCodec.decode(bom ? buf.subarray(bom.bomLength) : buf, encoding)
    const lineEnding = detectLineEnding(raw, 'lf')
    const text = normalizeToLF(raw)
    const bytes = textCodec.encode(denormalize(text, lineEnding), encoding)
    const bomBytes = bom ? bomForEncoding(encoding) : null
    return bomBytes ? Buffer.concat([bomBytes, bytes]) : bytes
  }

  const fixtures: [name: string, buf: Buffer][] = [
    ['utf-8 without BOM, CRLF', Buffer.from('line one\r\nline two\r\n', 'utf8')],
    ['utf-8 with BOM, LF', Buffer.concat([BOM_UTF8, Buffer.from('α\nβ\nγ', 'utf8')])],
    ['utf-8 without BOM, no line break', Buffer.from('just one line', 'utf8')],
    [
      'utf-16le with BOM, CRLF',
      Buffer.concat([BOM_UTF16LE, Buffer.from('日本語\r\nテキスト', 'utf16le')]),
    ],
    ['utf-16be with BOM, CR', Buffer.concat([BOM_UTF16BE, utf16be('one\rtwo\rthree')])],
    ['utf-16be with BOM, LS', Buffer.concat([BOM_UTF16BE, utf16be(`one${LS}two`)])],
    ['utf-8 without BOM, NEL', Buffer.from(`one${NEL}two`, 'utf8')],
    ['utf-8 without BOM, PS', Buffer.from(`one${PS}two`, 'utf8')],
  ]

  it.each(fixtures)('%s', (_name, buf) => {
    expect(openSaveRoundTrip(buf).equals(buf)).toBe(true)
  })
})

describe('nextUntitledName', () => {
  it('starts unnumbered and counts up from 2', () => {
    expect(nextUntitledName([])).toBe('Untitled')
    expect(nextUntitledName(['Untitled'])).toBe('Untitled 2')
    expect(nextUntitledName(['Untitled', 'Untitled 2'])).toBe('Untitled 3')
  })

  it('reuses the lowest free number', () => {
    expect(nextUntitledName(['Untitled 2'])).toBe('Untitled')
    expect(nextUntitledName(['Untitled', 'Untitled 3'])).toBe('Untitled 2')
    expect(nextUntitledName(['Untitled 3', 'Untitled', 'Untitled 2', 'Untitled 5'])).toBe(
      'Untitled 4',
    )
  })

  it('ignores unrelated names', () => {
    expect(nextUntitledName(['notes.txt', 'Untitled.txt', 'untitled'])).toBe('Untitled')
    expect(nextUntitledName(['Untitled x', 'Untitled 2x', 'Untitled'])).toBe('Untitled 2')
  })
})
