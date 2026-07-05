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
