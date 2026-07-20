/**
 * CSS color-code parsing and serialization for the Edit Color Code command
 * (Swift: ColorCodePanelController / NSColor+ColorCode). Round-trips the
 * common author formats: hex (#rgb/#rgba/#rrggbb/#rrggbbaa), rgb()/rgba(),
 * and hsl()/hsla() in both comma and modern space syntax.
 */

export type ColorFormat =
  | 'hex'
  | 'hexWithAlpha'
  | 'shortHex'
  | 'rgb'
  | 'rgba'
  | 'hsl'
  | 'hsla'
  | 'hwb'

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
      return { r: expand(0), g: expand(1), b: expand(2), a: expand(3) / 255, format: 'hexWithAlpha' }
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
function functionalArgs(text: string, names: string[]): { args: string[]; hadAlpha: boolean } | null {
  const match = /^([a-z]+)\(\s*(.+?)\s*\)$/i.exec(text)
  if (!match?.[1] || !match[2] || !names.includes(match[1].toLowerCase())) return null
  const body = match[2]
  // modern "1 2 3 / 0.5" or legacy "1, 2, 3, 0.5"
  const slash = body.split('/')
  const main = slash[0]!
  const parts = main.includes(',') ? main.split(',') : main.trim().split(/\s+/)
  const args = parts.map((part) => part.trim()).filter((part) => part.length > 0)
  const alphaPart = slash[1]?.trim()
  if (alphaPart !== undefined && alphaPart.length > 0) args.push(alphaPart)
  return { args, hadAlpha: slash.length > 1 || args.length === 4 }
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
  const parsed = functionalArgs(text, ['hwb'])
  if (!parsed || parsed.args.length < 3 || parsed.args.length > 4) return null
  const [hText, wText, kText, aText] = parsed.args
  const h = Number(hText!.replace(/deg$/i, ''))
  const w = channel(wText!, 1)
  const k = channel(kText!, 1)
  const a = alphaChannel(aText)
  if (!Number.isFinite(h) || w === null || k === null || a === null) return null
  const { r, g, b } = hwbToRgb(((h % 360) + 360) % 360, w, k)
  return { r, g, b, a, format: 'hwb' }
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

// ---- public API ----------------------------------------------------------------

/** Parse a CSS color code; null when `text` is not one. */
export function parseColorCode(text: string): ParsedColor | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return null
  return parseHex(trimmed) ?? parseRgb(trimmed) ?? parseHsl(trimmed) ?? parseHwb(trimmed)
}

const toHexPair = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')

/** Serialize a color into the requested CSS format. */
export function formatColorCode(color: Omit<ParsedColor, 'format'>, format: ColorFormat): string {
  const { r, g, b, a } = color
  switch (format) {
    case 'shortHex': {
      // representable only when each pair repeats; fall back to full hex
      const short = [r, g, b].map((v) => toHexPair(v)).map((pair) => (pair[0] === pair[1] ? pair[0] : null))
      if (short.every((digit) => digit !== null)) return `#${short.join('')}`
      return `#${toHexPair(r)}${toHexPair(g)}${toHexPair(b)}`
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
  }
}

function roundAlpha(a: number): number {
  return Math.round(clamp(a, 0, 1) * 100) / 100
}

export const COLOR_FORMAT_LABELS: Record<ColorFormat, string> = {
  hex: 'Hex',
  shortHex: 'Hex (short)',
  hexWithAlpha: 'Hex with Alpha',
  rgb: 'CSS RGB',
  rgba: 'CSS RGBA',
  hsl: 'CSS HSL',
  hsla: 'CSS HSLA',
  hwb: 'CSS HWB',
}
