/**
 * Text encoding behind an interface so the document layer never touches the
 * encoding tables directly.
 *
 * BOMs are handled OUTSIDE the codec: callers strip the BOM bytes before decode
 * and prepend them after encode, tracked by DocumentMeta.hasBOM. The codec
 * decodes and encodes the raw code units for the given WHATWG encoding label.
 *
 * Implementation split (Phase 4):
 * - UTF-8/UTF-16 go through Node's Buffer directly.
 * - UTF-32 and encodings Node's TextDecoder lacks go through iconv-lite.
 * - Every other decode uses Node's full-ICU TextDecoder (lenient / strict).
 * - Every other encode uses iconv-lite, except ISO-2022-JP which iconv-lite
 *   cannot encode (only decode) and so goes through encoding-japanese.
 */

import iconv from 'iconv-lite'
import EJ from 'encoding-japanese'
import { DEFAULT_ENCODING_PRIORITY } from '@shared/settings/defaults'

export interface LossyChar {
  /** the offending character (a full Unicode code point) */
  char: string
  /** its UTF-16 offset in the source text */
  index: number
}

export interface TextCodec {
  /** decodes bytes (without BOM) using a WHATWG encoding label, lenient */
  decode(buf: Buffer, label: string): string
  /**
   * decodes bytes strictly: returns null when the bytes are not valid in the
   * encoding (or the encoding cannot be strictly validated). Used by detection.
   */
  decodeStrict(buf: Buffer, label: string): string | null
  /** encodes text (without BOM) using a WHATWG encoding label */
  encode(text: string, label: string): Buffer
  /** whether this codec supports encoding to the given WHATWG encoding label */
  canEncode(label: string): boolean
  /** the characters that cannot round-trip through the given encoding */
  lossyCheck(text: string, label: string): LossyChar[]
}

export const BOM_UTF8 = Buffer.from([0xef, 0xbb, 0xbf])
export const BOM_UTF16LE = Buffer.from([0xff, 0xfe])
export const BOM_UTF16BE = Buffer.from([0xfe, 0xff])
export const BOM_UTF32LE = Buffer.from([0xff, 0xfe, 0x00, 0x00])
export const BOM_UTF32BE = Buffer.from([0x00, 0x00, 0xfe, 0xff])

export interface SniffedBOM {
  encoding: string
  bomLength: number
}

/**
 * Detects a leading byte order mark. UTF-32 is checked before UTF-16 because
 * the UTF-32LE BOM (FF FE 00 00) starts with the UTF-16LE BOM (FF FE).
 */
export function sniffBOM(buf: Buffer): SniffedBOM | null {
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xfe && buf[2] === 0x00 && buf[3] === 0x00) {
    return { encoding: 'utf-32le', bomLength: 4 }
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0xfe && buf[3] === 0xff) {
    return { encoding: 'utf-32be', bomLength: 4 }
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { encoding: 'utf-8', bomLength: 3 }
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { encoding: 'utf-16le', bomLength: 2 }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { encoding: 'utf-16be', bomLength: 2 }
  }
  return null
}

/** the BOM bytes for an encoding, or null when the encoding has no BOM form */
export function bomForEncoding(label: string): Buffer | null {
  switch (normalizeEncodingLabel(label)) {
    case 'utf-8':
      return BOM_UTF8
    case 'utf-16le':
      return BOM_UTF16LE
    case 'utf-16be':
      return BOM_UTF16BE
    case 'utf-32le':
      return BOM_UTF32LE
    case 'utf-32be':
      return BOM_UTF32BE
    default:
      return null
  }
}

/**
 * The BOM-carrying UTF labels ('utf-16'/'utf-32') resolve to their
 * little-endian byte form; the BOM presence itself is tracked separately by the
 * document meta.
 */
const LABEL_ALIASES: Record<string, string> = {
  utf8: 'utf-8',
  'utf-16': 'utf-16le',
  utf16: 'utf-16le',
  'utf-32': 'utf-32le',
  utf32: 'utf-32le',
}

/** lowercases a WHATWG encoding label and resolves known aliases */
export function normalizeEncodingLabel(label: string): string {
  const lower = label.trim().toLowerCase()
  return LABEL_ALIASES[lower] ?? lower
}

/**
 * WHATWG encoding label -> iconv-lite codec name, listed only where the iconv
 * name differs from the label or where TextDecoder cannot handle the label so
 * we must round-trip through iconv-lite instead. Any label absent here is
 * passed to iconv-lite as-is (it canonicalizes by stripping punctuation).
 */
const LABEL_TO_ICONV: Record<string, string> = {
  shift_jis: 'shiftjis',
  'euc-jp': 'eucjp',
  'euc-kr': 'euckr',
  'x-mac-cyrillic': 'maccyrillic',
  ibm866: 'cp866',
  'windows-874': 'windows-874',
  'iso-8859-11': 'windows-874',
  gbk: 'gbk',
  gb18030: 'gb18030',
  big5: 'big5',
  'iso-8859-16': 'iso-8859-16',
  macintosh: 'macintosh',
  'utf-32le': 'utf-32le',
  'utf-32be': 'utf-32be',
}

/** the iconv-lite codec name for a (normalized) label */
function iconvName(label: string): string {
  return LABEL_TO_ICONV[label] ?? label
}

/** copies and byte-swaps; a trailing odd byte is dropped like Node's utf16le decoder */
function swap16(buf: Buffer): Buffer {
  const even = buf.length % 2 === 0 ? buf : buf.subarray(0, buf.length - 1)
  return Buffer.from(even).swap16()
}

/** cache of lenient TextDecoders; null marks a label TextDecoder cannot build */
const lenientDecoders = new Map<string, TextDecoder | null>()
/** cache of strict (fatal) TextDecoders; null marks a label TextDecoder cannot build */
const strictDecoders = new Map<string, TextDecoder | null>()

function getDecoder(cache: Map<string, TextDecoder | null>, label: string, fatal: boolean): TextDecoder | null {
  const cached = cache.get(label)
  if (cached !== undefined) return cached
  let decoder: TextDecoder | null
  try {
    decoder = new TextDecoder(label, { fatal, ignoreBOM: true })
  } catch {
    decoder = null
  }
  cache.set(label, decoder)
  return decoder
}

/** the ISO-2022-JP bytes for text, via encoding-japanese (iconv-lite cannot encode it) */
function encodeISO2022JP(text: string): Buffer {
  const codes = EJ.convert(EJ.stringToCode(text), { to: 'JIS', from: 'UNICODE', type: 'array' })
  return Buffer.from(codes)
}

const UTF_DIRECT = new Set(['utf-8', 'utf-16le', 'utf-16be'])
const UTF_LOSSLESS = new Set(['utf-8', 'utf-16le', 'utf-16be', 'utf-32le', 'utf-32be'])

class FullTextCodec implements TextCodec {
  decode(buf: Buffer, label: string): string {
    const encoding = normalizeEncodingLabel(label)
    switch (encoding) {
      case 'utf-8':
        return buf.toString('utf8')
      case 'utf-16le':
        return buf.toString('utf16le')
      case 'utf-16be':
        return swap16(buf).toString('utf16le')
      default: {
        const decoder = getDecoder(lenientDecoders, encoding, false)
        if (decoder) return decoder.decode(buf)
        // labels TextDecoder lacks (UTF-32, ISO-8859-16): fall back to iconv-lite
        return iconv.decode(buf, iconvName(encoding))
      }
    }
  }

  decodeStrict(buf: Buffer, label: string): string | null {
    const encoding = normalizeEncodingLabel(label)
    // TextDecoder handles utf-8/utf-16 strictly too; anything it cannot build
    // (UTF-32, ISO-8859-16) is treated as not strictly verifiable -> null.
    const decoder = getDecoder(strictDecoders, encoding, true)
    if (!decoder) return null
    try {
      return decoder.decode(buf)
    } catch {
      return null
    }
  }

  encode(text: string, label: string): Buffer {
    const encoding = normalizeEncodingLabel(label)
    switch (encoding) {
      case 'utf-8':
        return Buffer.from(text, 'utf8')
      case 'utf-16le':
        return Buffer.from(text, 'utf16le')
      case 'utf-16be':
        return swap16(Buffer.from(text, 'utf16le'))
      case 'iso-2022-jp':
        return encodeISO2022JP(text)
      default: {
        const name = iconvName(encoding)
        if (!iconv.encodingExists(name)) throw new Error(`unsupported encoding: ${label}`)
        return iconv.encode(text, name)
      }
    }
  }

  canEncode(label: string): boolean {
    const encoding = normalizeEncodingLabel(label)
    if (UTF_DIRECT.has(encoding) || encoding === 'iso-2022-jp') return true
    return iconv.encodingExists(iconvName(encoding))
  }

  lossyCheck(text: string, label: string): LossyChar[] {
    const encoding = normalizeEncodingLabel(label)
    // every valid Unicode string round-trips losslessly through the UTF family
    if (UTF_LOSSLESS.has(encoding)) return []

    const result: LossyChar[] = []
    let index = 0
    for (const char of text) {
      let survives = false
      try {
        survives = this.decode(this.encode(char, encoding), encoding) === char
      } catch {
        survives = false
      }
      if (!survives) result.push({ char, index })
      index += char.length
    }
    return result
  }
}

export const textCodec: TextCodec = new FullTextCodec()

/**
 * The offered encoding labels this codec can actually decode and encode, in the
 * app's menu order, so the encoding menu and settings show only usable ones.
 * Everything in the priority list decodes; the filter guards encoding support.
 */
export function availableEncodings(): string[] {
  return DEFAULT_ENCODING_PRIORITY.filter(
    (label): label is string => label !== null && textCodec.canEncode(label),
  )
}
