import type { EditorState } from '@codemirror/state'

export interface RichCopyStyle {
  fontFamily: string
  fontSize: string
  lineHeight: string
}

export interface ClipboardWritePayload {
  text: string
  html?: string
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
}

function escapeAttribute(text: string): string {
  return escapeHtml(text).replace(/'/gu, '&#39;')
}

export function selectedPlainText(state: EditorState): string {
  const ranges = state.selection.ranges.filter((range) => !range.empty)
  return ranges.map((range) => state.doc.sliceString(range.from, range.to)).join('\n')
}

export function richTextHtml(text: string, style: RichCopyStyle): string {
  const fontFamily = escapeAttribute(style.fontFamily || 'Consolas, monospace')
  const fontSize = escapeAttribute(style.fontSize || '12px')
  const lineHeight = escapeAttribute(style.lineHeight || 'normal')
  return [
    '<meta charset="utf-8">',
    `<pre style="margin:0;white-space:pre-wrap;font-family:${fontFamily};font-size:${fontSize};line-height:${lineHeight};">`,
    escapeHtml(text),
    '</pre>',
  ].join('')
}

export function richClipboardPayload(text: string, style: RichCopyStyle): ClipboardWritePayload {
  return { text, html: richTextHtml(text, style) }
}

/** theme colors for a syntax-colored copy (a subset of the print/theme colors) */
export interface RichCopyColors {
  text: string
  background: string
  /** syntax term type -> color */
  syntax: Record<string, string>
}

/** one selected range with its sliced text (offsets are into the document) */
export interface RichCopyRange {
  from: number
  to: number
  text: string
}

/** one whole-document highlight span (offsets are into the document) */
export interface RichCopySpan {
  from: number
  to: number
  type: string
}

/** slice `range.text` by absolute document offsets. */
function sliceRange(range: RichCopyRange, from: number, to: number): string {
  return range.text.slice(from - range.from, to - range.from)
}

/** colored HTML for a single range: spans clipped to the range, inline colors. */
function coloredRangeHtml(
  range: RichCopyRange,
  spans: readonly RichCopySpan[],
  colors: RichCopyColors,
): string {
  let html = ''
  let pos = range.from
  for (const span of spans) {
    if (span.to <= range.from) continue
    if (span.from >= range.to) break
    const from = Math.max(span.from, range.from)
    const to = Math.min(span.to, range.to)
    if (from > pos) html += escapeHtml(sliceRange(range, pos, from))
    const color = colors.syntax[span.type]
    const segment = escapeHtml(sliceRange(range, from, to))
    html += color ? `<span style="color:${color}">${segment}</span>` : segment
    pos = to
  }
  if (pos < range.to) html += escapeHtml(sliceRange(range, pos, range.to))
  return html
}

/**
 * Syntax-colored rich-text HTML (Copy as Rich Text). Each range's text is
 * escaped and split into per-highlight runs carrying an inline `color` (inline
 * styles only — no classes, so the color survives a paste into Word/Mail);
 * ranges are joined with a newline inside one styled `<pre>`. Falls back to the
 * plain {@link richTextHtml} when there are no spans.
 */
export function richTextHtmlColored(
  ranges: readonly RichCopyRange[],
  spans: readonly RichCopySpan[],
  style: RichCopyStyle,
  colors: RichCopyColors,
): string {
  const text = ranges.map((range) => range.text).join('\n')
  if (spans.length === 0) return richTextHtml(text, style)

  const fontFamily = escapeAttribute(style.fontFamily || 'Consolas, monospace')
  const fontSize = escapeAttribute(style.fontSize || '12px')
  const lineHeight = escapeAttribute(style.lineHeight || 'normal')
  const body = ranges.map((range) => coloredRangeHtml(range, spans, colors)).join('\n')
  return [
    '<meta charset="utf-8">',
    `<pre style="margin:0;white-space:pre-wrap;font-family:${fontFamily};font-size:${fontSize};line-height:${lineHeight};color:${colors.text};background:${colors.background};">`,
    body,
    '</pre>',
  ].join('')
}

export function richClipboardPayloadColored(
  ranges: readonly RichCopyRange[],
  spans: readonly RichCopySpan[],
  style: RichCopyStyle,
  colors: RichCopyColors,
): ClipboardWritePayload {
  const text = ranges.map((range) => range.text).join('\n')
  return { text, html: richTextHtmlColored(ranges, spans, style, colors) }
}
