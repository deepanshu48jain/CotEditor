/**
 * Static print-document generation (Swift: PrintTextView / PrintPanelAccessory
 * options). Produces a complete, self-contained HTML string the main process
 * loads into a hidden window and hands to the system print dialog.
 *
 * Layout notes: the body is a single table so Chromium repeats the header row
 * (<thead>) and footer row (<tfoot>) on every printed page — the closest web
 * equivalent of AppKit's page headers. Page numbers are not resolvable from
 * the DOM and render as a dash (documented Windows-port divergence).
 */

export type PrintInfo =
  | 'none'
  | 'syntaxName'
  | 'documentName'
  | 'filePath'
  | 'printDate'
  | 'pageNumber'
  | 'lastModifiedDate'

export type PrintAlignment = 'left' | 'center' | 'right'

export interface PrintSpan {
  from: number
  to: number
  /** syntax term type; becomes the span's color class */
  type: string
}

export interface PrintColors {
  text: string
  background: string
  invisibles: string
  /** term type -> color */
  syntax: Record<string, string>
}

export interface PrintHtmlOptions {
  text: string
  documentName: string
  filePath: string | null
  syntaxName: string | null
  /** epoch ms of the last save, for lastModifiedDate */
  modifiedAt: number | null
  fontFamily: string
  fontSize: number
  lineHeight: number
  printsLineNumbers: boolean
  printsInvisibles: boolean
  /** null = black on white (ignores colors even when spans are given) */
  colors: PrintColors | null
  printsBackground: boolean
  printsHeaderAndFooter: boolean
  primaryHeader: PrintInfo
  primaryHeaderAlignment: PrintAlignment
  secondaryHeader: PrintInfo
  secondaryHeaderAlignment: PrintAlignment
  primaryFooter: PrintInfo
  primaryFooterAlignment: PrintAlignment
  secondaryFooter: PrintInfo
  secondaryFooterAlignment: PrintAlignment
  /** whole-document syntax spans (offsets into `text`), pre-sorted, non-overlapping */
  spans?: readonly PrintSpan[]
  /** stable date for tests; defaults to now */
  printDate?: Date
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** visible stand-ins for invisible characters (subset the editor also uses) */
const INVISIBLE_GLYPHS: Array<[RegExp, string]> = [
  [/ /g, '<i class="inv">·</i>'],
  [/\t/g, '<i class="inv">→</i>\t'],
  [/ /g, '<i class="inv">°</i>'],
  [/　/g, '<i class="inv">□</i>'],
]

function renderInfo(info: PrintInfo, options: PrintHtmlOptions): string {
  switch (info) {
    case 'none':
      return ''
    case 'syntaxName':
      return options.syntaxName ?? ''
    case 'documentName':
      return options.documentName
    case 'filePath':
      return options.filePath ?? options.documentName
    case 'printDate': {
      const date = options.printDate ?? new Date()
      return `Printed on ${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    }
    case 'lastModifiedDate': {
      if (options.modifiedAt === null) return ''
      const date = new Date(options.modifiedAt)
      return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    }
    case 'pageNumber':
      return '–' // not resolvable from the DOM; Windows-port divergence
  }
}

/** one header/footer band: secondary left-ish, primary right-ish per alignments */
function bandHtml(
  primary: PrintInfo,
  primaryAlign: PrintAlignment,
  secondary: PrintInfo,
  secondaryAlign: PrintAlignment,
  options: PrintHtmlOptions,
): string {
  const cells: Record<PrintAlignment, string[]> = { left: [], center: [], right: [] }
  const primaryText = renderInfo(primary, options)
  const secondaryText = renderInfo(secondary, options)
  if (secondaryText) cells[secondaryAlign].push(escapeHtml(secondaryText))
  if (primaryText) cells[primaryAlign].push(escapeHtml(primaryText))
  return `<div class="band"><span class="l">${cells.left.join(' ')}</span><span class="c">${cells.center.join(' ')}</span><span class="r">${cells.right.join(' ')}</span></div>`
}

/** split whole-document spans into per-line segments and emit colored HTML */
function lineHtml(
  line: string,
  lineStart: number,
  spans: readonly PrintSpan[],
  spanCursor: { index: number },
  options: PrintHtmlOptions,
): string {
  const lineEnd = lineStart + line.length
  let html = ''
  let pos = lineStart

  // advance past spans that ended before this line
  while (spanCursor.index < spans.length && spans[spanCursor.index]!.to <= lineStart) {
    spanCursor.index++
  }

  let i = spanCursor.index
  while (pos < lineEnd) {
    const span = i < spans.length ? spans[i]! : null
    if (span === null || span.from >= lineEnd) {
      html += renderPlain(line.slice(pos - lineStart), options)
      pos = lineEnd
      break
    }
    if (span.from > pos) {
      html += renderPlain(line.slice(pos - lineStart, span.from - lineStart), options)
      pos = span.from
    }
    const to = Math.min(span.to, lineEnd)
    html += `<span class="s-${escapeHtml(span.type)}">${renderPlain(line.slice(pos - lineStart, to - lineStart), options)}</span>`
    pos = to
    if (span.to <= lineEnd) i++
    else break // span continues on the next line
  }
  return html
}

function renderPlain(segment: string, options: PrintHtmlOptions): string {
  let html = escapeHtml(segment)
  if (options.printsInvisibles) {
    for (const [pattern, glyph] of INVISIBLE_GLYPHS) html = html.replace(pattern, glyph)
  }
  return html
}

/** Build the complete print document. Pure — safe to unit-test. */
export function buildPrintHtml(options: PrintHtmlOptions): string {
  const { colors } = options
  const spans = colors !== null ? (options.spans ?? []) : []
  const lines = options.text.split('\n')
  const spanCursor = { index: 0 }

  let lineStart = 0
  const rows = lines
    .map((line, index) => {
      const gutter = options.printsLineNumbers ? `<td class="ln">${index + 1}</td>` : ''
      const row = `<tr>${gutter}<td class="code">${lineHtml(line, lineStart, spans, spanCursor, options) || '&nbsp;'}</td></tr>`
      lineStart += line.length + 1
      return row
    })
    .join('\n')

  const syntaxCss =
    colors !== null
      ? Object.entries(colors.syntax)
          .map(([type, color]) => `.s-${type}{color:${color};}`)
          .join('')
      : ''

  const textColor = colors?.text ?? '#000'
  const background = options.printsBackground && colors ? colors.background : '#fff'
  const invisibleColor = colors?.invisibles ?? '#b0b0b0'

  const header = options.printsHeaderAndFooter
    ? bandHtml(
        options.primaryHeader,
        options.primaryHeaderAlignment,
        options.secondaryHeader,
        options.secondaryHeaderAlignment,
        options,
      )
    : ''
  const footer = options.printsHeaderAndFooter
    ? bandHtml(
        options.primaryFooter,
        options.primaryFooterAlignment,
        options.secondaryFooter,
        options.secondaryFooterAlignment,
        options,
      )
    : ''

  const colgroup = options.printsLineNumbers
    ? '<colgroup><col style="width:1px"/><col/></colgroup>'
    : '<colgroup><col/></colgroup>'
  const columns = options.printsLineNumbers ? 2 : 1

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(options.documentName)}</title>
<style>
@page { margin: 14mm 12mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: ${escapeHtml(options.fontFamily)}, monospace;
  font-size: ${options.fontSize}px;
  line-height: ${options.lineHeight};
  color: ${textColor};
  background: ${background};
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
table.doc { width: 100%; border-collapse: collapse; }
thead td, tfoot td { padding: 0; }
.band { display: flex; gap: 12px; font-size: ${Math.max(8, options.fontSize - 3)}px; color: #555; padding: 2px 0 6px; }
tfoot .band { padding: 6px 0 2px; }
.band .l { flex: 1; text-align: left; }
.band .c { flex: 1; text-align: center; }
.band .r { flex: 1; text-align: right; }
td.ln {
  text-align: right;
  vertical-align: top;
  padding-right: 8px;
  color: #999;
  user-select: none;
  white-space: nowrap;
  font-size: ${Math.max(7, options.fontSize - 4)}px;
}
td.code { white-space: pre-wrap; word-break: break-word; vertical-align: top; }
i.inv { font-style: normal; color: ${invisibleColor}; }
${syntaxCss}
</style>
</head>
<body>
<table class="doc">
${colgroup}
<thead><tr><td colspan="${columns}">${header}</td></tr></thead>
<tfoot><tr><td colspan="${columns}">${footer}</td></tr></tfoot>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>`
}
