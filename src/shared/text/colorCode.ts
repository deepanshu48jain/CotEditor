/**
 * CSS color-code parsing and serialization for the Edit Color Code command
 * (Swift: ColorCodePanelController / WFColorCode's ColorCodeType). Round-trips
 * the author formats upstream supports — hex (#rgb/#rgba/#rrggbb/#rrggbbaa),
 * rgb()/rgba(), hsl()/hsla(), hwb(), and the CSS color keywords — in both
 * comma and modern space syntax.
 *
 * The format list is exactly WFColorCode's `ColorCodeType` — nothing more. Any
 * CSS color function upstream cannot read (`oklch()`, `lab()`, `color()`, …)
 * stays unparsed here too.
 */

export type ColorFormat =
  | 'hex'
  | 'hexWithAlpha'
  | 'shortHex'
  | 'shortHexWithAlpha'
  | 'rgb'
  | 'rgba'
  | 'hsl'
  | 'hsla'
  | 'hwb'
  | 'hwbWithAlpha'
  | 'keyword'

export interface ParsedColor {
  /** 0–255 */
  r: number
  g: number
  b: number
  /** 0–1 */
  a: number
  /** the format the source text used */
  format: ColorFormat
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// ---- hex ---------------------------------------------------------------------

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

function parseHex(text: string): ParsedColor | null {
  const match = HEX_RE.exec(text)
  if (!match?.[1]) return null
  const digits = match[1]
  const expand = (i: number) => parseInt(digits[i]! + digits[i]!, 16)
  const pair = (i: number) => parseInt(digits.slice(i, i + 2), 16)
  switch (digits.length) {
    case 3:
      return { r: expand(0), g: expand(1), b: expand(2), a: 1, format: 'shortHex' }
    case 4:
      return { r: expand(0), g: expand(1), b: expand(2), a: expand(3) / 255, format: 'shortHexWithAlpha' }
    case 6:
      return { r: pair(0), g: pair(2), b: pair(4), a: 1, format: 'hex' }
    case 8:
      return { r: pair(0), g: pair(2), b: pair(4), a: pair(6) / 255, format: 'hexWithAlpha' }
    default:
      return null
  }
}

// ---- rgb() / hsl() -------------------------------------------------------------

/** "rgb(1, 2, 3)", "rgba(1 2 3 / 50%)", … — split the functional arguments */
function functionalArgs(
  text: string,
  names: string[],
  allowLegacy = true,
): { args: string[]; hadAlpha: boolean } | null {
  const match = /^([a-z]+)\(\s*(.+?)\s*\)$/i.exec(text)
  if (!match?.[1] || !match[2] || !names.includes(match[1].toLowerCase())) return null
  // Modern: three whitespace-separated components with an optional /alpha.
  // Legacy RGB/HSL: three or four comma-separated components, without slashes.
  const slash = match[2].split('/')
  if (slash.length > 2) return null
  const main = slash[0]!.trim()
  const alphaPart = slash[1]?.trim()
  if (main.includes(',')) {
    if (!allowLegacy || alphaPart !== undefined) return null
    const args = main.split(',').map((part) => part.trim())
    if (args.some((part) => !part) || (args.length !== 3 && args.length !== 4)) return null
    return { args, hadAlpha: args.length === 4 }
  }
  const args = main.split(/\s+/)
  if (args.length !== 3 || args.some((part) => !part)) return null
  if (alphaPart !== undefined) {
    if (!alphaPart || /[\s,]/.test(alphaPart)) return null
    args.push(alphaPart)
  }
  return { args, hadAlpha: alphaPart !== undefined }
}

/** number or percentage; percent maps [0,100]% -> [0,max] */
function channel(text: string, max: number): number | null {
  if (text.endsWith('%')) {
    const pct = Number(text.slice(0, -1))
    return Number.isFinite(pct) ? clamp((pct / 100) * max, 0, max) : null
  }
  const value = Number(text)
  return Number.isFinite(value) ? clamp(value, 0, max) : null
}

function alphaChannel(text: string | undefined): number | null {
  if (text === undefined) return 1
  if (text.endsWith('%')) {
    const pct = Number(text.slice(0, -1))
    return Number.isFinite(pct) ? clamp(pct / 100, 0, 1) : null
  }
  const value = Number(text)
  return Number.isFinite(value) ? clamp(value, 0, 1) : null
}

function parseRgb(text: string): ParsedColor | null {
  const parsed = functionalArgs(text, ['rgb', 'rgba'])
  if (!parsed || parsed.args.length < 3 || parsed.args.length > 4) return null
  const [rText, gText, bText, aText] = parsed.args
  const r = channel(rText!, 255)
  const g = channel(gText!, 255)
  const b = channel(bText!, 255)
  const a = alphaChannel(aText)
  if (r === null || g === null || b === null || a === null) return null
  return {
    r: Math.round(r),
    g: Math.round(g),
    b: Math.round(b),
    a,
    format: aText !== undefined ? 'rgba' : 'rgb',
  }
}

/** hue in degrees (unitless or "deg"), s/l percentages */
function parseHsl(text: string): ParsedColor | null {
  const parsed = functionalArgs(text, ['hsl', 'hsla'])
  if (!parsed || parsed.args.length < 3 || parsed.args.length > 4) return null
  const [hText, sText, lText, aText] = parsed.args
  const h = Number(hText!.replace(/deg$/i, ''))
  const s = channel(sText!, 1)
  const l = channel(lText!, 1)
  const a = alphaChannel(aText)
  if (!Number.isFinite(h) || s === null || l === null || a === null) return null
  const { r, g, b } = hslToRgb(((h % 360) + 360) % 360, s, l)
  return { r, g, b, a, format: aText !== undefined ? 'hsla' : 'hsl' }
}

/** modern hwb() only: hue degrees, whiteness/blackness percentages, optional /alpha */
function parseHwb(text: string): ParsedColor | null {
  const parsed = functionalArgs(text, ['hwb'], false)
  if (!parsed || parsed.args.length < 3 || parsed.args.length > 4) return null
  const [hText, wText, kText, aText] = parsed.args
  const h = Number(hText!.replace(/deg$/i, ''))
  const w = channel(wText!, 1)
  const k = channel(kText!, 1)
  const a = alphaChannel(aText)
  if (!Number.isFinite(h) || w === null || k === null || a === null) return null
  const { r, g, b } = hwbToRgb(((h % 360) + 360) % 360, w, k)
  // WFColorCode reads `cssHWB` and `cssHWBWithAlpha` as distinct types, exactly
  // as it does for rgb()/rgba() and hsl()/hsla(): the alpha component decides.
  return { r, g, b, a, format: aText !== undefined ? 'hwbWithAlpha' : 'hwb' }
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let rgb: [number, number, number]
  if (h < 60) rgb = [c, x, 0]
  else if (h < 120) rgb = [x, c, 0]
  else if (h < 180) rgb = [0, c, x]
  else if (h < 240) rgb = [0, x, c]
  else if (h < 300) rgb = [x, 0, c]
  else rgb = [c, 0, x]
  return {
    r: Math.round((rgb[0] + m) * 255),
    g: Math.round((rgb[1] + m) * 255),
    b: Math.round((rgb[2] + m) * 255),
  }
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
  else if (max === gn) h = ((bn - rn) / d + 2) * 60
  else h = ((rn - gn) / d + 4) * 60
  return { h, s, l }
}

/** CSS Color 4 hwb() → rgb. w/k are whiteness/blackness in [0,1]. */
export function hwbToRgb(h: number, w: number, k: number): { r: number; g: number; b: number } {
  // whiteness + blackness ≥ 1 collapses to a gray; otherwise scale the
  // pure-hue color by the remaining range and lift it by the whiteness.
  if (w + k >= 1) {
    const gray = Math.round((w / (w + k)) * 255)
    return { r: gray, g: gray, b: gray }
  }
  const pure = hslToRgb(h, 1, 0.5)
  const factor = 1 - w - k
  const lift = (c: number) => Math.round(((c / 255) * factor + w) * 255)
  return { r: lift(pure.r), g: lift(pure.g), b: lift(pure.b) }
}

export function rgbToHwb(r: number, g: number, b: number): { h: number; w: number; k: number } {
  const { h } = rgbToHsl(r, g, b)
  const w = Math.min(r, g, b) / 255
  const k = 1 - Math.max(r, g, b) / 255
  return { h, w, k }
}

// ---- CSS color keywords ---------------------------------------------------------

/**
 * The CSS Color 4 keyword table, in upstream's declaration order (WFColorCode's
 * `KeywordColor.stylesheetColors`: CSS1 basics, then CSS2, CSS3, CSS4). Order
 * is load-bearing — nine values have two spellings, and both upstream and this
 * port serialize back to the *first* match, so #808080 becomes `gray` (CSS1)
 * rather than `grey` (CSS3) and #00ffff becomes `aqua` rather than `cyan`.
 */
export const CSS_COLOR_KEYWORDS: ReadonlyArray<readonly [string, number]> = [
  // CSS1 (basic colors)
  ['black', 0x000000], ['navy', 0x000080], ['blue', 0x0000ff], ['green', 0x008000],
  ['lime', 0x00ff00], ['aqua', 0x00ffff], ['teal', 0x008080], ['maroon', 0x800000],
  ['purple', 0x800080], ['olive', 0x808000], ['gray', 0x808080], ['silver', 0xc0c0c0],
  ['red', 0xff0000], ['fuchsia', 0xff00ff], ['yellow', 0xffff00], ['white', 0xffffff],
  // CSS2
  ['orange', 0xffa500],
  // CSS3
  ['darkblue', 0x00008b], ['mediumblue', 0x0000cd], ['darkgreen', 0x006400],
  ['darkcyan', 0x008b8b], ['deepskyblue', 0x00bfff], ['darkturquoise', 0x00ced1],
  ['mediumspringgreen', 0x00fa9a], ['springgreen', 0x00ff7f], ['cyan', 0x00ffff],
  ['midnightblue', 0x191970], ['dodgerblue', 0x1e90ff], ['lightseagreen', 0x20b2aa],
  ['forestgreen', 0x228b22], ['seagreen', 0x2e8b57], ['darkslategray', 0x2f4f4f],
  ['darkslategrey', 0x2f4f4f], ['limegreen', 0x32cd32], ['mediumseagreen', 0x3cb371],
  ['turquoise', 0x40e0d0], ['royalblue', 0x4169e1], ['steelblue', 0x4682b4],
  ['darkslateblue', 0x483d8b], ['mediumturquoise', 0x48d1cc], ['indigo', 0x4b0082],
  ['darkolivegreen', 0x556b2f], ['cadetblue', 0x5f9ea0], ['cornflowerblue', 0x6495ed],
  ['mediumaquamarine', 0x66cdaa], ['dimgray', 0x696969], ['dimgrey', 0x696969],
  ['slateblue', 0x6a5acd], ['olivedrab', 0x6b8e23], ['slategray', 0x708090],
  ['slategrey', 0x708090], ['lightslategray', 0x778899], ['lightslategrey', 0x778899],
  ['mediumslateblue', 0x7b68ee], ['lawngreen', 0x7cfc00], ['chartreuse', 0x7fff00],
  ['aquamarine', 0x7fffd4], ['grey', 0x808080], ['skyblue', 0x87ceeb],
  ['lightskyblue', 0x87cefa], ['blueviolet', 0x8a2be2], ['darkred', 0x8b0000],
  ['darkmagenta', 0x8b008b], ['saddlebrown', 0x8b4513], ['darkseagreen', 0x8fbc8f],
  ['lightgreen', 0x90ee90], ['mediumpurple', 0x9370db], ['darkviolet', 0x9400d3],
  ['palegreen', 0x98fb98], ['darkorchid', 0x9932cc], ['yellowgreen', 0x9acd32],
  ['sienna', 0xa0522d], ['brown', 0xa52a2a], ['darkgray', 0xa9a9a9],
  ['darkgrey', 0xa9a9a9], ['lightblue', 0xadd8e6], ['greenyellow', 0xadff2f],
  ['paleturquoise', 0xafeeee], ['lightsteelblue', 0xb0c4de], ['powderblue', 0xb0e0e6],
  ['firebrick', 0xb22222], ['darkgoldenrod', 0xb8860b], ['mediumorchid', 0xba55d3],
  ['rosybrown', 0xbc8f8f], ['darkkhaki', 0xbdb76b], ['mediumvioletred', 0xc71585],
  ['indianred', 0xcd5c5c], ['peru', 0xcd853f], ['chocolate', 0xd2691e],
  ['tan', 0xd2b48c], ['lightgray', 0xd3d3d3], ['lightgrey', 0xd3d3d3],
  ['thistle', 0xd8bfd8], ['orchid', 0xda70d6], ['goldenrod', 0xdaa520],
  ['palevioletred', 0xdb7093], ['crimson', 0xdc143c], ['gainsboro', 0xdcdcdc],
  ['plum', 0xdda0dd], ['burlywood', 0xdeb887], ['lightcyan', 0xe0ffff],
  ['lavender', 0xe6e6fa], ['darksalmon', 0xe9967a], ['violet', 0xee82ee],
  ['palegoldenrod', 0xeee8aa], ['lightcoral', 0xf08080], ['khaki', 0xf0e68c],
  ['aliceblue', 0xf0f8ff], ['honeydew', 0xf0fff0], ['azure', 0xf0ffff],
  ['sandybrown', 0xf4a460], ['wheat', 0xf5deb3], ['beige', 0xf5f5dc],
  ['whitesmoke', 0xf5f5f5], ['mintcream', 0xf5fffa], ['ghostwhite', 0xf8f8ff],
  ['salmon', 0xfa8072], ['antiquewhite', 0xfaebd7], ['linen', 0xfaf0e6],
  ['lightgoldenrodyellow', 0xfafad2], ['oldlace', 0xfdf5e6], ['magenta', 0xff00ff],
  ['deeppink', 0xff1493], ['orangered', 0xff4500], ['tomato', 0xff6347],
  ['hotpink', 0xff69b4], ['coral', 0xff7f50], ['darkorange', 0xff8c00],
  ['lightsalmon', 0xffa07a], ['lightpink', 0xffb6c1], ['pink', 0xffc0cb],
  ['gold', 0xffd700], ['peachpuff', 0xffdab9], ['navajowhite', 0xffdead],
  ['moccasin', 0xffe4b5], ['bisque', 0xffe4c4], ['mistyrose', 0xffe4e1],
  ['blanchedalmond', 0xffebcd], ['papayawhip', 0xffefd5], ['lavenderblush', 0xfff0f5],
  ['seashell', 0xfff5ee], ['cornsilk', 0xfff8dc], ['lemonchiffon', 0xfffacd],
  ['floralwhite', 0xfffaf0], ['snow', 0xfffafa], ['lightyellow', 0xffffe0],
  ['ivory', 0xfffff0],
  // CSS4
  ['rebeccapurple', 0x663399],
]

const KEYWORD_TO_VALUE = new Map(CSS_COLOR_KEYWORDS)

/** The CSS keyword naming this exact color, or null when it has none. */
export function colorKeyword(r: number, g: number, b: number): string | null {
  const value = (clamp(Math.round(r), 0, 255) << 16) | (clamp(Math.round(g), 0, 255) << 8) | clamp(Math.round(b), 0, 255)
  return CSS_COLOR_KEYWORDS.find(([, hex]) => hex === value)?.[0] ?? null
}

/** `Rebeccapurple` → rgb; keyword lookup is case-insensitive, as upstream's is. */
function parseKeyword(text: string): ParsedColor | null {
  if (!/^[a-z]+$/i.test(text)) return null
  const value = KEYWORD_TO_VALUE.get(text.toLowerCase())
  if (value === undefined) return null
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff, a: 1, format: 'keyword' }
}

// ---- public API ----------------------------------------------------------------

/** Parse a CSS color code; null when `text` is not one. */
export function parseColorCode(text: string): ParsedColor | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return null
  return (
    parseHex(trimmed) ??
    parseRgb(trimmed) ??
    parseHsl(trimmed) ??
    parseHwb(trimmed) ??
    parseKeyword(trimmed)
  )
}

const toHexPair = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')

/** Serialize a color into the requested CSS format. */
export function formatColorCode(color: Omit<ParsedColor, 'format'>, format: ColorFormat): string {
  const { r, g, b, a } = color
  switch (format) {
    case 'shortHex': {
      // representable only when each pair repeats; fall back to full hex
      const short = shortHexDigits([r, g, b])
      if (short) return `#${short}`
      return `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`
    }
    case 'shortHexWithAlpha': {
      const short = shortHexDigits([r, g, b, a * 255])
      if (short) return `#${short}`
      return `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}${toHexPair(a * 255)}`
    }
    case 'hex':
      return `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`
    case 'hexWithAlpha':
      return `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}${toHexPair(a * 255)}`
    case 'rgb':
      return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`
    case 'rgba':
      return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${roundAlpha(a)})`
    case 'hsl': {
      const { h, s, l } = rgbToHsl(r, g, b)
      return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`
    }
    case 'hsla': {
      const { h, s, l } = rgbToHsl(r, g, b)
      return `hsla(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%, ${roundAlpha(a)})`
    }
    case 'hwb': {
      const { h, w, k } = rgbToHwb(r, g, b)
      const base = `hwb(${Math.round(h)} ${Math.round(w * 100)}% ${Math.round(k * 100)}%`
      return a < 1 ? `${base} / ${roundAlpha(a)})` : `${base})`
    }
    case 'hwbWithAlpha': {
      const { h, w, k } = rgbToHwb(r, g, b)
      return `hwb(${Math.round(h)} ${Math.round(w * 100)}% ${Math.round(k * 100)}% / ${roundAlpha(a)})`
    }
    case 'keyword':
      // upstream falls back to hexadecimal for a color with no CSS keyword
      return colorKeyword(r, g, b) ?? `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`
  }
}

/** the repeated-nibble short form of these channels, or null when not representable */
function shortHexDigits(channels: number[]): string | null {
  const digits = channels
    .map((value) => toHexPair(value))
    .map((pair) => (pair[0] === pair[1] ? pair[0]! : null))
  return digits.every((digit) => digit !== null) ? digits.join('') : null
}

function roundAlpha(a: number): number {
  return Math.round(clamp(a, 0, 1) * 100) / 100
}

/** Picker labels, matching upstream's ColorCodeType.label strings. */
export const COLOR_FORMAT_LABELS: Record<ColorFormat, string> = {
  hex: 'Hexadecimal',
  hexWithAlpha: 'Hexadecimal with Alpha',
  shortHex: 'Hexadecimal (Short)',
  shortHexWithAlpha: 'Hexadecimal with Alpha (Short)',
  rgb: 'CSS RGB',
  rgba: 'CSS RGBa',
  hsl: 'CSS HSL',
  hsla: 'CSS HSLa',
  hwb: 'CSS HWB',
  hwbWithAlpha: 'CSS HWB with Alpha',
  keyword: 'CSS Keyword',
}

/** the picker's two groups (Swift: ColorCodeType.hexTypes / .cssTypes) */
export const HEX_COLOR_FORMATS: readonly ColorFormat[] = [
  'hex',
  'hexWithAlpha',
  'shortHex',
  'shortHexWithAlpha',
]

export const CSS_COLOR_FORMATS: readonly ColorFormat[] = [
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'hwbWithAlpha',
  'keyword',
]
