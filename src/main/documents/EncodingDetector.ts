/**
 * Text-encoding detection cascade for reading a file, porting
 * `String.string(data:options:)` and `Data.scanEncodingDeclaration()` from
 * CotEditor's String+Encoding.swift.
 *
 * Order of decision:
 *   1. Byte order mark — an unambiguous physical marker.
 *   2. An in-content encoding declaration (CSS `@charset`, HTML `<meta charset>`,
 *      XML/PEP263/Ruby/Emacs/Vim comment), honored only when it names one of the
 *      candidate encodings and the file actually decodes in it.
 *   3. Each candidate encoding in order, taking the first that decodes strictly.
 *   4. UTF-8 as a last resort.
 */

import { normalizeEncodingLabel, sniffBOM, textCodec } from './codec'

export interface DetectionOptions {
  /** the encodings to try, in priority order (WHATWG labels) */
  candidates: string[]
  /** whether to scan for and prioritize an in-content encoding declaration */
  considersDeclaration: boolean
}

export interface DetectionResult {
  /** the detected WHATWG encoding label */
  encoding: string
  /** true only when a real UTF byte order mark was found */
  hasBOM: boolean
}

/**
 * IANA / charset declaration name -> WHATWG encoding label used by this app.
 * Names are matched lowercased. Values are labels that appear in the app's
 * encoding priority list (e.g. iso-8859-1 folds to windows-1252, iso-8859-9 to
 * windows-1254, per the WHATWG Encoding Standard).
 */
const IANA_TO_LABEL: Record<string, string> = {
  // Unicode
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'us-ascii': 'utf-8',
  ascii: 'utf-8',
  'utf-16': 'utf-16le',
  utf16: 'utf-16le',
  'utf-16le': 'utf-16le',
  'utf-16be': 'utf-16be',
  'utf-32': 'utf-32le',
  'utf-32le': 'utf-32le',
  'utf-32be': 'utf-32be',
  // Japanese
  shift_jis: 'shift_jis',
  'shift-jis': 'shift_jis',
  sjis: 'shift_jis',
  'x-sjis': 'shift_jis',
  'windows-31j': 'shift_jis',
  cp932: 'shift_jis',
  ms_kanji: 'shift_jis',
  'euc-jp': 'euc-jp',
  eucjp: 'euc-jp',
  'x-euc-jp': 'euc-jp',
  'iso-2022-jp': 'iso-2022-jp',
  iso2022jp: 'iso-2022-jp',
  csiso2022jp: 'iso-2022-jp',
  // Korean
  'euc-kr': 'euc-kr',
  euckr: 'euc-kr',
  'ks_c_5601-1987': 'euc-kr',
  ksc_5601: 'euc-kr',
  korean: 'euc-kr',
  'windows-949': 'euc-kr',
  cp949: 'euc-kr',
  uhc: 'euc-kr',
  // Chinese (simplified)
  gb2312: 'gbk',
  'gb_2312-80': 'gbk',
  csgb2312: 'gbk',
  gbk: 'gbk',
  cp936: 'gbk',
  ms936: 'gbk',
  'windows-936': 'gbk',
  'x-gbk': 'gbk',
  gb18030: 'gb18030',
  // Chinese (traditional)
  big5: 'big5',
  'big-5': 'big5',
  'big5-hkscs': 'big5',
  'cn-big5': 'big5',
  csbig5: 'big5',
  'x-x-big5': 'big5',
  // Cyrillic
  'windows-1251': 'windows-1251',
  'x-cp1251': 'windows-1251',
  ibm866: 'ibm866',
  cp866: 'ibm866',
  '866': 'ibm866',
  'x-mac-cyrillic': 'x-mac-cyrillic',
  maccyrillic: 'x-mac-cyrillic',
  'iso-8859-5': 'iso-8859-5',
  csisolatincyrillic: 'iso-8859-5',
  // Western / Latin
  'iso-8859-1': 'windows-1252',
  latin1: 'windows-1252',
  l1: 'windows-1252',
  'iso8859-1': 'windows-1252',
  'iso_8859-1': 'windows-1252',
  cp819: 'windows-1252',
  cp1252: 'windows-1252',
  'windows-1252': 'windows-1252',
  'x-cp1252': 'windows-1252',
  macintosh: 'macintosh',
  mac: 'macintosh',
  macroman: 'macintosh',
  'x-mac-roman': 'macintosh',
  csmacintosh: 'macintosh',
  'iso-8859-2': 'iso-8859-2',
  latin2: 'iso-8859-2',
  'iso8859-2': 'iso-8859-2',
  'iso-8859-3': 'iso-8859-3',
  latin3: 'iso-8859-3',
  'iso-8859-4': 'iso-8859-4',
  latin4: 'iso-8859-4',
  'iso-8859-6': 'iso-8859-6',
  arabic: 'iso-8859-6',
  'iso-8859-7': 'iso-8859-7',
  greek: 'iso-8859-7',
  greek8: 'iso-8859-7',
  'iso-8859-8': 'iso-8859-8',
  hebrew: 'iso-8859-8',
  'iso-8859-9': 'windows-1254',
  latin5: 'windows-1254',
  'iso-8859-10': 'iso-8859-10',
  latin6: 'iso-8859-10',
  'iso-8859-11': 'windows-874',
  'tis-620': 'windows-874',
  tis620: 'windows-874',
  'iso-8859-13': 'iso-8859-13',
  latin7: 'iso-8859-13',
  'iso-8859-14': 'iso-8859-14',
  latin8: 'iso-8859-14',
  'iso-8859-15': 'iso-8859-15',
  latin9: 'iso-8859-15',
  'latin-9': 'iso-8859-15',
  'iso-8859-16': 'iso-8859-16',
  latin10: 'iso-8859-16',
  'windows-874': 'windows-874',
  'dos-874': 'windows-874',
  'windows-1250': 'windows-1250',
  'windows-1253': 'windows-1253',
  'windows-1254': 'windows-1254',
  'windows-1255': 'windows-1255',
  'windows-1256': 'windows-1256',
}

/** any line break that can appear in a Latin-1-decoded byte head */
const LINE_BREAK = /\r\n|[\r\n]/g

/** the offset just past the end of the first `count` lines (or the whole string) */
function endOfLines(text: string, count: number): number {
  LINE_BREAK.lastIndex = 0
  let seen = 0
  let match: RegExpExecArray | null
  while ((match = LINE_BREAK.exec(text)) !== null) {
    seen += 1
    if (seen === count) return match.index + match[0].length
  }
  return text.length
}

function isAllAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) return false
  }
  return true
}

interface FoundDeclaration {
  index: number
  name: string
}

/**
 * Scans the file head for a text-encoding declaration and returns its WHATWG
 * label, or null. Mirrors CotEditor: only the earliest of the CSS / comment /
 * HTML declarations is taken, and an unrecognized charset name yields null.
 */
export function scanEncodingDeclaration(buf: Buffer): string | null {
  if (buf.length === 0) return null

  // scan only the first 1024 bytes (the largest spec window, HTML), as Latin-1
  const head = buf.subarray(0, 1024).toString('latin1')
  const found: FoundDeclaration[] = []

  // CSS: @charset "X"; at the very beginning of the file, IANA name
  const css = /^@charset "([-_.a-zA-Z0-9]+)";/.exec(head)
  if (css) found.push({ index: css.index, name: css[1]! })

  // Comment: (file)?(encoding|coding)[:=] "?X within the first two lines
  // (covers XML, PEP 263, Ruby, Emacs, Vim fileencoding)
  const twoLines = head.slice(0, endOfLines(head, 2))
  const comment = /(?:(?:file)?encoding|coding)[:=] *["']? *([-_.a-zA-Z0-9]+)/.exec(twoLines)
  if (comment) found.push({ index: comment.index, name: comment[1]! })

  // HTML: charset=X within the first 1024 bytes, preceded only by ASCII
  const html = /\scharset\s*=\s*["']?([-_.a-zA-Z0-9]+)["']?/i.exec(head)
  if (html && isAllAscii(head.slice(0, html.index))) {
    found.push({ index: html.index, name: html[1]! })
  }

  if (found.length === 0) return null

  const earliest = found.reduce((a, b) => (b.index < a.index ? b : a))
  return IANA_TO_LABEL[earliest.name.toLowerCase()] ?? null
}

/**
 * Whether a sniffed BOM encoding is among the candidates. A generic 'utf-16' or
 * 'utf-32' candidate enables either endianness of the corresponding BOM.
 */
function bomEncodingUsable(encoding: string, candidates: string[]): boolean {
  const normalized = new Set(candidates.map(normalizeEncodingLabel))
  if (normalized.has(encoding)) return true
  const raw = new Set(candidates.map((label) => label.trim().toLowerCase()))
  if ((encoding === 'utf-16le' || encoding === 'utf-16be') && raw.has('utf-16')) return true
  if ((encoding === 'utf-32le' || encoding === 'utf-32be') && raw.has('utf-32')) return true
  return false
}

/**
 * Detects the text encoding of a file's bytes.
 *
 * @param buf The full file bytes.
 * @param options The candidate encodings and whether to honor declarations.
 * @returns The detected encoding label and whether a real UTF BOM was present.
 */
export function detectEncoding(buf: Buffer, options: DetectionOptions): DetectionResult {
  const { candidates, considersDeclaration } = options

  // 1. byte order mark
  const bom = sniffBOM(buf)
  if (bom && bomEncodingUsable(bom.encoding, candidates)) {
    return { encoding: bom.encoding, hasBOM: true }
  }

  // 2. in-content encoding declaration
  if (considersDeclaration) {
    const declared = scanEncodingDeclaration(buf)
    if (declared !== null) {
      const candidateSet = new Set(candidates.map((label) => label.trim().toLowerCase()))
      if (candidateSet.has(declared) && textCodec.decodeStrict(buf, declared) !== null) {
        return { encoding: declared, hasBOM: false }
      }
    }
  }

  // 3. each candidate in order, first that decodes strictly
  for (const label of candidates) {
    if (textCodec.decodeStrict(buf, label) !== null) {
      return { encoding: label, hasBOM: false }
    }
  }

  // 4. fallback
  return { encoding: 'utf-8', hasBOM: false }
}
