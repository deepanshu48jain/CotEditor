/**
 * Applies a parsed theme's CSS variables to the live document and provides the
 * syntax-highlight stylesheet the CodeMirror engine relies on. The editor and
 * chrome recolor purely by rewriting these custom properties — no extension is
 * rebuilt when the theme changes.
 */

import { SYNTAX_TERM_TYPES } from '@shared/theme/model'

/**
 * Writes CSS custom properties inline on the root element (`:root` by default),
 * so they cascade to the editor and window chrome. Pass the output of
 * `themeToCssVars`.
 */
export function applyThemeVars(
  vars: Record<string, string>,
  root: HTMLElement = document.documentElement,
): void {
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value)
  }
}

/**
 * Converts a hex color (#rgb / #rgba / #rrggbb / #rrggbbaa) into a CSS
 * `rgba(...)` string. An explicit `alpha` overrides any alpha carried by the
 * hex; otherwise the hex's own alpha (or 1) is used. Returns the input
 * unchanged when it is not a recognizable hex color.
 */
export function hexToRgba(hex: string, alpha?: number): string {
  const body = hex.trim().replace(/^#/, '')
  let r: number
  let g: number
  let b: number
  let a = 1
  if (body.length === 3 || body.length === 4) {
    const c = (i: number): number => parseInt(body[i]! + body[i]!, 16)
    r = c(0)
    g = c(1)
    b = c(2)
    if (body.length === 4) a = c(3) / 255
  } else if (body.length === 6 || body.length === 8) {
    const c = (i: number): number => parseInt(body.slice(i, i + 2), 16)
    r = c(0)
    g = c(2)
    b = c(4)
    if (body.length === 8) a = c(6) / 255
  } else {
    return hex
  }
  if ([r, g, b].some((n) => Number.isNaN(n))) return hex
  const effectiveAlpha = alpha ?? a
  return `rgba(${r}, ${g}, ${b}, ${effectiveAlpha})`
}

/**
 * Returns the stylesheet that maps each syntax decoration class the engine
 * emits (`.cm-cot-<type>`) to its themed color variable. Inject this once; the
 * colors follow whatever `applyThemeVars` last wrote.
 */
export function syntaxHighlightCss(): string {
  return SYNTAX_TERM_TYPES.map(
    (type) => `.cm-cot-${type} { color: var(--cot-${type}); }`,
  ).join('\n')
}
