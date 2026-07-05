/**
 * Selection text transformations, ported from CotEditor's
 * `EditorTextView+Transformation.swift` and `String+Transform.swift`.
 *
 * Documented deviations from the original:
 * - Case transforms use `toLocaleUpperCase`/`toLocaleLowerCase` with the
 *   runtime locale (Swift: `localizedUppercase` etc. with `Locale.current`).
 * - `localizedCapitalized` is emulated by uppercasing the first code point
 *   of every letter run (`\p{L}[\p{L}\p{M}\p{N}]*`) and lowercasing the
 *   rest; Foundation's word segmentation differs on rare edge cases and
 *   uses titlecase mappings for digraphs (e.g. ǆ → ǅ, here Ǆ).
 * - The full-width ⇄ half-width exchange re-implements the
 *   `CFStringTransform(.fullwidthToHalfwidth)` tables: ASCII forms
 *   U+FF01–FF5E ⇄ U+0021–007E, ideographic space U+3000 ⇄ space, halfwidth
 *   katakana U+FF61–FF9F ⇄ katakana including voiced/semi-voiced
 *   (de)composition, fullwidth signs U+FFE0–FFE6, halfwidth signs
 *   U+FFE8–FFEE, and halfwidth Hangul jamo U+FFA0–FFDC.
 */

// MARK: Case

export function localizedUppercase(text: string, locale?: string): string {
  return text.toLocaleUpperCase(locale)
}

export function localizedLowercase(text: string, locale?: string): string {
  return text.toLocaleLowerCase(locale)
}

export function localizedCapitalized(text: string, locale?: string): string {
  return text.replace(/\p{L}[\p{L}\p{M}\p{N}]*/gu, (word) => {
    const firstLength = String.fromCodePoint(word.codePointAt(0)!).length
    return (
      word.slice(0, firstLength).toLocaleUpperCase(locale) +
      word.slice(firstLength).toLocaleLowerCase(locale)
    )
  })
}

// MARK: Roman full-width / half-width (String+Transform.swift)

const FULLWIDTH_ROMAN_MIN = 0xff01
const FULLWIDTH_ROMAN_MAX = 0xff5e
const WIDTH_SHIFTER = 0xfee0

/** `String.fullwidthRoman()` — half-width roman characters to full-width. */
export function fullwidthRoman(text: string): string {
  let result = ''
  for (const character of text) {
    const code = character.codePointAt(0)!
    const fullwidth = code + WIDTH_SHIFTER
    result +=
      fullwidth >= FULLWIDTH_ROMAN_MIN && fullwidth <= FULLWIDTH_ROMAN_MAX
        ? String.fromCodePoint(fullwidth)
        : character
  }
  return result
}

/** `String.fullwidthRoman(reverse: true)` — full-width roman to half-width. */
export function halfwidthRoman(text: string): string {
  let result = ''
  for (const character of text) {
    const code = character.codePointAt(0)!
    result +=
      code >= FULLWIDTH_ROMAN_MIN && code <= FULLWIDTH_ROMAN_MAX
        ? String.fromCodePoint(code - WIDTH_SHIFTER)
        : character
  }
  return result
}

// MARK: CFStringTransform(.fullwidthToHalfwidth) tables

/** Katakana (and CJK punctuation) whose half-width forms are single chars. */
const KATAKANA_TO_HALFWIDTH: readonly (readonly [string, string])[] = [
  ['。', '｡'], ['「', '｢'], ['」', '｣'], ['、', '､'], ['・', '･'],
  ['ヲ', 'ｦ'],
  ['ァ', 'ｧ'], ['ィ', 'ｨ'], ['ゥ', 'ｩ'], ['ェ', 'ｪ'], ['ォ', 'ｫ'],
  ['ャ', 'ｬ'], ['ュ', 'ｭ'], ['ョ', 'ｮ'], ['ッ', 'ｯ'], ['ー', 'ｰ'],
  ['ア', 'ｱ'], ['イ', 'ｲ'], ['ウ', 'ｳ'], ['エ', 'ｴ'], ['オ', 'ｵ'],
  ['カ', 'ｶ'], ['キ', 'ｷ'], ['ク', 'ｸ'], ['ケ', 'ｹ'], ['コ', 'ｺ'],
  ['サ', 'ｻ'], ['シ', 'ｼ'], ['ス', 'ｽ'], ['セ', 'ｾ'], ['ソ', 'ｿ'],
  ['タ', 'ﾀ'], ['チ', 'ﾁ'], ['ツ', 'ﾂ'], ['テ', 'ﾃ'], ['ト', 'ﾄ'],
  ['ナ', 'ﾅ'], ['ニ', 'ﾆ'], ['ヌ', 'ﾇ'], ['ネ', 'ﾈ'], ['ノ', 'ﾉ'],
  ['ハ', 'ﾊ'], ['ヒ', 'ﾋ'], ['フ', 'ﾌ'], ['ヘ', 'ﾍ'], ['ホ', 'ﾎ'],
  ['マ', 'ﾏ'], ['ミ', 'ﾐ'], ['ム', 'ﾑ'], ['メ', 'ﾒ'], ['モ', 'ﾓ'],
  ['ヤ', 'ﾔ'], ['ユ', 'ﾕ'], ['ヨ', 'ﾖ'],
  ['ラ', 'ﾗ'], ['リ', 'ﾘ'], ['ル', 'ﾙ'], ['レ', 'ﾚ'], ['ロ', 'ﾛ'],
  ['ワ', 'ﾜ'], ['ン', 'ﾝ'],
  ['゛', 'ﾞ'], ['゜', 'ﾟ'],
]

/** Voiced/semi-voiced katakana decompose into base + halfwidth mark. */
const VOICED_TO_HALFWIDTH: readonly (readonly [string, string])[] = [
  ['ガ', 'ｶﾞ'], ['ギ', 'ｷﾞ'], ['グ', 'ｸﾞ'], ['ゲ', 'ｹﾞ'], ['ゴ', 'ｺﾞ'],
  ['ザ', 'ｻﾞ'], ['ジ', 'ｼﾞ'], ['ズ', 'ｽﾞ'], ['ゼ', 'ｾﾞ'], ['ゾ', 'ｿﾞ'],
  ['ダ', 'ﾀﾞ'], ['ヂ', 'ﾁﾞ'], ['ヅ', 'ﾂﾞ'], ['デ', 'ﾃﾞ'], ['ド', 'ﾄﾞ'],
  ['バ', 'ﾊﾞ'], ['ビ', 'ﾋﾞ'], ['ブ', 'ﾌﾞ'], ['ベ', 'ﾍﾞ'], ['ボ', 'ﾎﾞ'],
  ['パ', 'ﾊﾟ'], ['ピ', 'ﾋﾟ'], ['プ', 'ﾌﾟ'], ['ペ', 'ﾍﾟ'], ['ポ', 'ﾎﾟ'],
  ['ヴ', 'ｳﾞ'], ['ヷ', 'ﾜﾞ'], ['ヺ', 'ｦﾞ'],
]

/** Fullwidth signs U+FFE0–FFE6 and (reverse) halfwidth signs U+FFE8–FFEE. */
const SIGN_TO_HALFWIDTH: readonly (readonly [string, string])[] = [
  ['￠', '¢'], ['￡', '£'], ['￢', '¬'], ['￣', '¯'], ['￤', '¦'], ['￥', '¥'], ['￦', '₩'],
  ['│', '￨'], ['←', '￩'], ['↑', '￪'], ['→', '￫'], ['↓', '￬'], ['■', '￭'], ['○', '￮'],
]

const toHalfwidthMap = new Map<number, string>()
const toFullwidthMap = new Map<number, string>()
/** halfwidth base code → (halfwidth mark code → composed fullwidth char) */
const composeMap = new Map<number, Map<number, string>>()

for (const [fullwidth, halfwidth] of [
  ...KATAKANA_TO_HALFWIDTH,
  ...VOICED_TO_HALFWIDTH,
  ...SIGN_TO_HALFWIDTH,
]) {
  toHalfwidthMap.set(fullwidth.codePointAt(0)!, halfwidth)
  if (halfwidth.length === 1) {
    toFullwidthMap.set(halfwidth.codePointAt(0)!, fullwidth)
  } else {
    const base = halfwidth.codePointAt(0)!
    const mark = halfwidth.codePointAt(1)!
    let marks = composeMap.get(base)
    if (marks === undefined) {
      marks = new Map()
      composeMap.set(base, marks)
    }
    marks.set(mark, fullwidth)
  }
}
// combining voiced marks also fold to the halfwidth marks (one-way)
toHalfwidthMap.set(0x3099, 'ﾞ')
toHalfwidthMap.set(0x309a, 'ﾟ')

// halfwidth ⇄ fullwidth Hangul jamo (compatibility block)
const HANGUL_RANGES: readonly (readonly [number, number, number])[] = [
  [0xffa0, 0xffa0, 0x3164], // halfwidth hangul filler
  [0xffa1, 0xffbe, 0x3131],
  [0xffc2, 0xffc7, 0x314f],
  [0xffca, 0xffcf, 0x3155],
  [0xffd2, 0xffd7, 0x315b],
  [0xffda, 0xffdc, 0x3161],
]
for (const [halfFrom, halfTo, fullFrom] of HANGUL_RANGES) {
  for (let half = halfFrom; half <= halfTo; half++) {
    const full = fullFrom + (half - halfFrom)
    toHalfwidthMap.set(full, String.fromCodePoint(half))
    toFullwidthMap.set(half, String.fromCodePoint(full))
  }
}

/**
 * `applyingTransform(.fullwidthToHalfwidth, reverse: false)` — all
 * full-width-capable characters to their half-width forms.
 */
export function exchangeHalfwidth(text: string): string {
  let result = ''
  for (const character of text) {
    const code = character.codePointAt(0)!
    if (code >= FULLWIDTH_ROMAN_MIN && code <= FULLWIDTH_ROMAN_MAX) {
      result += String.fromCodePoint(code - WIDTH_SHIFTER)
    } else if (code === 0x3000) {
      result += ' '
    } else {
      result += toHalfwidthMap.get(code) ?? character
    }
  }
  return result
}

/**
 * `applyingTransform(.fullwidthToHalfwidth, reverse: true)` — all
 * half-width characters to their full-width forms, composing halfwidth
 * katakana with following voiced/semi-voiced marks.
 */
export function exchangeFullwidth(text: string): string {
  let result = ''
  const characters = [...text]
  for (let i = 0; i < characters.length; i++) {
    const character = characters[i]!
    const code = character.codePointAt(0)!
    if (code >= 0x21 && code <= 0x7e) {
      result += String.fromCodePoint(code + WIDTH_SHIFTER)
      continue
    }
    if (code === 0x20) {
      result += '　' // U+3000 IDEOGRAPHIC SPACE
      continue
    }
    const next = characters[i + 1]?.codePointAt(0)
    if (next !== undefined) {
      const composed = composeMap.get(code)?.get(next)
      if (composed !== undefined) {
        result += composed
        i += 1
        continue
      }
    }
    result += toFullwidthMap.get(code) ?? character
  }
  return result
}

// MARK: URL encoding (EditorTextView.encodeURL/decodeURL)

/** `CharacterSet.alphanumerics.union("-._~")` — categories L, M, N. */
const URL_ALLOWED = /[\p{L}\p{M}\p{N}\-._~]/u

const utf8Encoder = new TextEncoder()

/**
 * `encodeURL` — re-encodes the selection with CotEditor's allowed set:
 * Unicode alphanumerics (letters, marks, numbers) plus `-._~`. Returns the
 * input unchanged when the existing percent-encoding is invalid.
 */
export function encodeURL(text: string): string {
  let decoded: string
  try {
    decoded = decodeURIComponent(text)
  } catch {
    return text // removingPercentEncoding == nil
  }
  let result = ''
  for (const character of decoded) {
    if (URL_ALLOWED.test(character)) {
      result += character
      continue
    }
    for (const byte of utf8Encoder.encode(character)) {
      result += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
    }
  }
  return result
}

/** `decodeURL` — `removingPercentEncoding ?? substring`. */
export function decodeURL(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

// MARK: Quotes

/** `String.straighteningQuotes` — curly single/double quotes to straight. */
export function straightenQuotes(text: string): string {
  return text
    .replace(/[‘’‚‛]/g, "'") // ‘ ’ ‚ ‛
    .replace(/[“”„‟]/g, '"') // “ ” „ ‟
}
