/**
 * Unicode Character Database lookup for the character inspector (Swift:
 * UnicodeScalar+Information / CharacterInfo). Backed by the compact table
 * generated into resources/ucd.json by scripts/generate-ucd-data.ts; loaded
 * lazily on the first inspect call and kept for the process lifetime.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resourcesRoot } from '../resources'
import type { ScalarInfo } from '@shared/ipc/channels'

interface UcdPayload {
  version: string
  blocks: Array<[number, number, string]>
  singles: string
  ranges: Array<[number, number, string, string]>
  /** the distinct Unicode versions `ages` indexes into */
  ageNames: string[]
  /** UCD DerivedAge as merged ranges: [start, end, ageNames index] */
  ages: Array<[number, number, number]>
}

/** general category code -> display name (UAX #44 long names) */
const CATEGORY_NAMES: Record<string, string> = {
  Lu: 'Uppercase Letter',
  Ll: 'Lowercase Letter',
  Lt: 'Titlecase Letter',
  Lm: 'Modifier Letter',
  Lo: 'Other Letter',
  Mn: 'Nonspacing Mark',
  Mc: 'Spacing Mark',
  Me: 'Enclosing Mark',
  Nd: 'Decimal Number',
  Nl: 'Letter Number',
  No: 'Other Number',
  Pc: 'Connector Punctuation',
  Pd: 'Dash Punctuation',
  Ps: 'Open Punctuation',
  Pe: 'Close Punctuation',
  Pi: 'Initial Punctuation',
  Pf: 'Final Punctuation',
  Po: 'Other Punctuation',
  Sm: 'Math Symbol',
  Sc: 'Currency Symbol',
  Sk: 'Modifier Symbol',
  So: 'Other Symbol',
  Zs: 'Space Separator',
  Zl: 'Line Separator',
  Zp: 'Paragraph Separator',
  Cc: 'Control',
  Cf: 'Format',
  Cs: 'Surrogate',
  Co: 'Private Use',
  Cn: 'Unassigned',
}

// ---- Hangul syllable name composition (Unicode ch. 3.12) --------------------
const HANGUL_BASE = 0xac00
const CHOSEONG = ['G','GG','N','D','DD','R','M','B','BB','S','SS','','J','JJ','C','K','T','P','H'] // prettier-ignore
const JUNGSEONG = ['A','AE','YA','YAE','EO','E','YEO','YE','O','WA','WAE','OE','YO','U','WEO','WE','WI','YU','EU','YI','I'] // prettier-ignore
const JONGSEONG = ['','G','GG','GS','N','NJ','NH','D','L','LG','LM','LB','LS','LT','LP','LH','M','B','BS','S','SS','NG','J','C','K','T','P','H'] // prettier-ignore

function hangulSyllableName(cp: number): string {
  const index = cp - HANGUL_BASE
  const cho = CHOSEONG[Math.floor(index / (21 * 28))] ?? ''
  const jung = JUNGSEONG[Math.floor((index % (21 * 28)) / 28)] ?? ''
  const jong = JONGSEONG[index % 28] ?? ''
  return `HANGUL SYLLABLE ${cho}${jung}${jong}`
}

// ---- lazy table --------------------------------------------------------------

let table: {
  version: string
  blocks: Array<[number, number, string]>
  names: Map<number, { name: string; cat: string }>
  ranges: Array<[number, number, string, string]>
  ageNames: string[]
  ages: Array<[number, number, number]>
} | null = null

function loadTable() {
  if (table) return table
  const raw = readFileSync(join(resourcesRoot(), 'ucd.json'), 'utf8')
  const payload = JSON.parse(raw) as UcdPayload
  const names = new Map<number, { name: string; cat: string }>()
  for (const line of payload.singles.split('\n')) {
    const first = line.indexOf(';')
    const last = line.lastIndexOf(';')
    if (first < 0 || last <= first) continue
    names.set(parseInt(line.slice(0, first), 16), {
      name: line.slice(first + 1, last),
      cat: line.slice(last + 1),
    })
  }
  table = {
    version: payload.version,
    blocks: payload.blocks,
    names,
    ranges: payload.ranges,
    ageNames: payload.ageNames ?? [],
    ages: payload.ages ?? [],
  }
  return table
}

function findRange<T extends [number, number, ...unknown[]]>(
  sorted: T[],
  cp: number,
): T | null {
  let lo = 0
  let hi = sorted.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const row = sorted[mid]!
    if (cp < row[0]) hi = mid - 1
    else if (cp > row[1]) lo = mid + 1
    else return row
  }
  return null
}

const toHex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, '0')

/**
 * The UTF-16 surrogate pair an astral scalar is encoded as, as bare hex
 * (Swift: `Unicode.Scalar.surrogateCodePoints`); null for BMP scalars, which
 * need no pair.
 */
export function surrogatePair(cp: number): [string, string] | null {
  if (cp <= 0xffff) return null
  const offset = cp - 0x10000
  return [toHex(0xd800 + (offset >> 10)), toHex(0xdc00 + (offset & 0x3ff))]
}

/**
 * The Unicode version that first assigned `cp` (UCD DerivedAge, Swift:
 * `scalar.properties.age`), e.g. '6.0'; null for code points that have never
 * been assigned — DerivedAge lists only assigned ones. Not to be confused with
 * `ucdVersion()`, which is the version of the whole bundled table.
 */
export function lookupAge(cp: number): string | null {
  const data = loadTable()
  const row = findRange(data.ages, cp)
  return row ? (data.ageNames[row[2]] ?? null) : null
}

/**
 * Deprecated code points (UCD PropList `Deprecated`, as of Unicode 16). Small
 * and frozen — never rewritten from the generated table — so the inspector can
 * flag them the way CotEditor's `UnicodeScalar.isDeprecated` does.
 */
const DEPRECATED: ReadonlySet<number> = Object.freeze(
  new Set<number>([
    0x0149, 0x0673, 0x0f77, 0x0f79, 0x17a3, 0x17a4,
    0x206a, 0x206b, 0x206c, 0x206d, 0x206e, 0x206f,
    0x2329, 0x232a, 0xe0001,
  ]),
) as ReadonlySet<number>

/** Look up one code point; always answers, falling back to Unassigned. */
export function lookupScalar(cp: number): ScalarInfo {
  const data = loadTable()
  const block = findRange(data.blocks, cp)?.[2] ?? 'No Block'

  let name: string
  let cat: string
  const single = data.names.get(cp)
  if (single) {
    name = single.name
    cat = single.cat
  } else {
    const range = findRange(data.ranges, cp)
    if (range) {
      const prefix = range[2]
      name = prefix === 'HANGUL SYLLABLE ' ? hangulSyllableName(cp) : `${prefix}${toHex(cp)}`
      cat = range[3]
    } else if (cp >= 0xe000 && cp <= 0xf8ff) {
      name = `PRIVATE USE-${toHex(cp)}`
      cat = 'Co'
    } else {
      name = `UNASSIGNED-${toHex(cp)}`
      cat = 'Cn'
    }
  }

  const info: ScalarInfo = {
    char: String.fromCodePoint(cp),
    codePoint: cp,
    display: `U+${toHex(cp)}`,
    name,
    block,
    category: CATEGORY_NAMES[cat] ?? cat,
    categoryCode: cat,
  }
  if (DEPRECATED.has(cp)) info.deprecated = true
  const age = lookupAge(cp)
  if (age !== null) info.age = age
  const surrogates = surrogatePair(cp)
  if (surrogates !== null) info.surrogates = surrogates
  return info
}

/** the UCD version the bundled table was generated from */
export function ucdVersion(): string {
  return loadTable().version
}

/** Inspect every scalar of `text` (capped — the inspector shows a short selection). */
export function inspectText(text: string, limit = 256): ScalarInfo[] {
  const infos: ScalarInfo[] = []
  for (const char of text) {
    if (infos.length >= limit) break
    infos.push(lookupScalar(char.codePointAt(0)!))
  }
  return infos
}
