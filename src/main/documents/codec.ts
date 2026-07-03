/**
 * Text encoding behind an interface so the full encoding table (Phase 4,
 * iconv-lite) can swap in without touching the document layer.
 *
 * BOMs are handled OUTSIDE the codec: callers strip them before decode and
 * prepend them after encode, tracked by DocumentMeta.hasBOM.
 */

export interface TextCodec {
  /** decodes bytes (without BOM) using a WHATWG encoding label */
  decode(buf: Buffer, label: string): string
  /** encodes text (without BOM) using a WHATWG encoding label */
  encode(text: string, label: string): Buffer
  /** whether this codec supports the given WHATWG encoding label */
  canEncode(label: string): boolean
}

export const BOM_UTF8 = Buffer.from([0xef, 0xbb, 0xbf])
export const BOM_UTF16LE = Buffer.from([0xff, 0xfe])
export const BOM_UTF16BE = Buffer.from([0xfe, 0xff])

export interface SniffedBOM {
  encoding: string
  bomLength: number
}

/** detects a leading byte order mark (utf-32 sniffing arrives with the Phase-4 codec) */
export function sniffBOM(buf: Buffer): SniffedBOM | null {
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
    default:
      return null
  }
}

/** 'utf-16' is the WHATWG alias for the little-endian (BOM-carrying) variant */
const LABEL_ALIASES: Record<string, string> = {
  utf8: 'utf-8',
  'utf-16': 'utf-16le',
}

/** lowercases a WHATWG encoding label and resolves known aliases */
export function normalizeEncodingLabel(label: string): string {
  const lower = label.trim().toLowerCase()
  return LABEL_ALIASES[lower] ?? lower
}

/** copies and byte-swaps; a trailing odd byte is dropped like Node's utf16le decoder */
function swap16(buf: Buffer): Buffer {
  const even = buf.length % 2 === 0 ? buf : buf.subarray(0, buf.length - 1)
  return Buffer.from(even).swap16()
}

/** Phase-2 codec: UTF-8 and UTF-16 only; Phase 4 replaces this implementation */
class UnicodeTextCodec implements TextCodec {
  decode(buf: Buffer, label: string): string {
    switch (normalizeEncodingLabel(label)) {
      case 'utf-8':
        return buf.toString('utf8')
      case 'utf-16le':
        return buf.toString('utf16le')
      case 'utf-16be':
        return swap16(buf).toString('utf16le')
      default:
        throw new Error(`unsupported encoding: ${label}`)
    }
  }

  encode(text: string, label: string): Buffer {
    switch (normalizeEncodingLabel(label)) {
      case 'utf-8':
        return Buffer.from(text, 'utf8')
      case 'utf-16le':
        return Buffer.from(text, 'utf16le')
      case 'utf-16be':
        return swap16(Buffer.from(text, 'utf16le'))
      default:
        throw new Error(`unsupported encoding: ${label}`)
    }
  }

  canEncode(label: string): boolean {
    const normalized = normalizeEncodingLabel(label)
    return normalized === 'utf-8' || normalized === 'utf-16le' || normalized === 'utf-16be'
  }
}

export const textCodec: TextCodec = new UnicodeTextCodec()
