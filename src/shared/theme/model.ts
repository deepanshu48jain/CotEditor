/**
 * Theme model + .cottheme parsing, ported from CotEditor's Theme.swift and
 * Theme+Syntax.swift. Colors stay as hex strings (#rrggbb or #rrggbbaa) — the
 * same units CotEditor stores in its JSON — so no color-space conversion is
 * needed until CSS variables are emitted.
 */

/**
 * The ten syntax term types. These names double as the theme's syntax color
 * keys (Theme+Syntax.swift maps each SyntaxType 1:1 onto a theme Style).
 */
export const SYNTAX_TERM_TYPES = [
  'keywords',
  'commands',
  'types',
  'attributes',
  'variables',
  'values',
  'numbers',
  'strings',
  'characters',
  'comments',
] as const

export type SyntaxTermType = (typeof SYNTAX_TERM_TYPES)[number]

/** A color that can defer to the host's system setting (selection/caret/highlight). */
export interface SystemDefaultStyle {
  color: string
  usesSystemSetting?: boolean
}

export interface Theme {
  name: string
  text: string
  background: string
  invisibles: string
  lineHighlight: string
  selection: SystemDefaultStyle
  insertionPoint: SystemDefaultStyle
  highlight: SystemDefaultStyle
  syntax: Record<SyntaxTermType, string>
}

/** Fallback color for missing/invalid entries — mirrors Swift's `Style.invalid` (.gray). */
const DEFAULT_GRAY = '#808080'

/**
 * How far the line-number color is pulled from the text color toward the
 * background. Chosen to reproduce the built-in Anura variables (light
 * #313131 -> #a1a1a1, dark #e5e5e5 -> #767676).
 */
const LINE_NUMBER_MIX = 0.56

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Reads a `{ color }` entry, tolerating missing keys. */
function readColor(source: Record<string, unknown>, key: string): string {
  const entry = source[key]
  if (isRecord(entry) && typeof entry.color === 'string') return entry.color
  return DEFAULT_GRAY
}

/** Reads a `{ color, usesSystemSetting? }` entry, tolerating missing keys. */
function readSystemStyle(source: Record<string, unknown>, key: string): SystemDefaultStyle {
  const entry = source[key]
  if (isRecord(entry)) {
    const color = typeof entry.color === 'string' ? entry.color : DEFAULT_GRAY
    const usesSystemSetting =
      typeof entry.usesSystemSetting === 'boolean' ? entry.usesSystemSetting : false
    return { color, usesSystemSetting }
  }
  return { color: DEFAULT_GRAY, usesSystemSetting: false }
}

/**
 * Parses a .cottheme JSON string into a Theme. Unknown or missing keys fall
 * back to a neutral gray rather than throwing, matching Theme.swift's decoder.
 */
export function parseTheme(name: string, json: string): Theme {
  const raw: unknown = JSON.parse(json)
  const source = isRecord(raw) ? raw : {}

  const syntax = {} as Record<SyntaxTermType, string>
  for (const type of SYNTAX_TERM_TYPES) {
    syntax[type] = readColor(source, type)
  }

  const embeddedName = typeof source.name === 'string' ? source.name : undefined

  return {
    name: embeddedName ?? name,
    text: readColor(source, 'text'),
    background: readColor(source, 'background'),
    invisibles: readColor(source, 'invisibles'),
    lineHighlight: readColor(source, 'lineHighlight'),
    selection: readSystemStyle(source, 'selection'),
    insertionPoint: readSystemStyle(source, 'insertionPoint'),
    highlight: readSystemStyle(source, 'highlight'),
    syntax,
  }
}

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

/** Parses #rgb / #rgba / #rrggbb / #rrggbbaa into 0..1 channels, or null. */
function parseHex(hex: string): Rgba | null {
  const body = hex.trim().replace(/^#/, '')
  let r: number
  let g: number
  let b: number
  let a = 255
  if (body.length === 3 || body.length === 4) {
    const c = (i: number): number => parseInt(body[i]! + body[i]!, 16)
    r = c(0)
    g = c(1)
    b = c(2)
    if (body.length === 4) a = c(3)
  } else if (body.length === 6 || body.length === 8) {
    const c = (i: number): number => parseInt(body.slice(i, i + 2), 16)
    r = c(0)
    g = c(2)
    b = c(4)
    if (body.length === 8) a = c(6)
  } else {
    return null
  }
  if ([r, g, b, a].some((n) => Number.isNaN(n))) return null
  return { r: r / 255, g: g / 255, b: b / 255, a: a / 255 }
}

/** HSL lightness = (max + min) / 2, the `lightnessComponent` CotEditor compares. */
function lightness(color: Rgba): number {
  return (Math.max(color.r, color.g, color.b) + Math.min(color.r, color.g, color.b)) / 2
}

/**
 * Whether the background is darker than the text, i.e. a dark theme.
 * Ports Theme.swift `isDarkTheme` (compares HSL lightness); returns false when
 * either color fails to parse, as the Swift guard does.
 */
export function isDarkTheme(theme: Theme): boolean {
  const bg = parseHex(theme.background)
  const text = parseHex(theme.text)
  if (!bg || !text) return false
  return lightness(bg) < lightness(text)
}

function toByte(channel: number): number {
  return Math.round(Math.min(1, Math.max(0, channel)) * 255)
}

function toHex2(byte: number): string {
  return byte.toString(16).padStart(2, '0')
}

/**
 * Derives the line-number color by blending the text color toward the
 * background. Used when a theme carries no dedicated line-number entry.
 */
function deriveLineNumber(text: string, background: string): string {
  const t = parseHex(text)
  const bg = parseHex(background)
  if (!t || !bg) return DEFAULT_GRAY
  const mix = (from: number, to: number): number => from + (to - from) * LINE_NUMBER_MIX
  const r = toByte(mix(t.r, bg.r))
  const g = toByte(mix(t.g, bg.g))
  const b = toByte(mix(t.b, bg.b))
  return `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`
}

/**
 * Emits the CSS custom properties consumed by editorTheme.ts / editor-vars.css
 * and the syntax-highlight injector. Alpha in lineHighlight is preserved.
 */
export function themeToCssVars(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {
    '--editor-bg': theme.background,
    '--editor-text': theme.text,
    '--editor-caret': theme.insertionPoint.color,
    '--editor-selection': theme.selection.color,
    '--editor-line-highlight': theme.lineHighlight,
    '--editor-invisibles': theme.invisibles,
    '--editor-linenumber': deriveLineNumber(theme.text, theme.background),
    '--editor-highlight': theme.highlight.color,
  }
  for (const type of SYNTAX_TERM_TYPES) {
    vars[`--cot-${type}`] = theme.syntax[type]
  }
  return vars
}
