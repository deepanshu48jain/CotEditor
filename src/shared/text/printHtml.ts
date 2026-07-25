/**
 * Static print-document generation (Swift: PrintTextView / PrintPanelAccessory
 * options). Produces a complete, self-contained HTML string the main process
 * loads into a hidden window and hands to the system print dialog.
 *
 * Layout notes: Chromium's CSS paged-media margin boxes repeat the custom
 * headers and footers on every page. They also expose counter(page), so the
 * Page Number print field is resolved by Chromium at print-layout time.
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

/**
 * `PrintInfoType.allCases` order (Swift: PrintInfoType). The print panel's
 * header/footer content pop-ups list these in exactly this order.
 */
export const PRINT_INFO_TYPES: readonly PrintInfo[] = [
  'none',
  'syntaxName',
  'documentName',
  'filePath',
  'printDate',
  'pageNumber',
  'lastModifiedDate',
]

/** Menu titles from PrintAccessory.xcstrings (Swift: PrintInfoType.label). */
export const PRINT_INFO_LABELS: Record<PrintInfo, string> = {
  none: 'None',
  syntaxName: 'Syntax Name',
  documentName: 'Document Name',
  filePath: 'File Path',
  printDate: 'Print Date',
  pageNumber: 'Page Number',
  lastModifiedDate: 'Last Modified Date',
}

/** Tooltips of the alignment segmented control (Swift: AlignmentType.help). */
export const PRINT_ALIGNMENT_LABELS: Record<PrintAlignment, string> = {
  left: 'Align Left',
  center: 'Center',
  right: 'Align Right',
}

export type PrintInfoMenuEntry = { kind: 'item'; value: PrintInfo } | { kind: 'separator' }

/**
 * The header/footer content menu, matching the Swift construction
 * `[Self.none.menuItem, .separator()] + Self.allCases[1...].map(\.menuItem)`:
 * None sits alone above a separator, then the remaining six in declaration
 * order.
 */
export function printInfoMenuEntries(): PrintInfoMenuEntry[] {
  return [
    { kind: 'item', value: PRINT_INFO_TYPES[0]! },
    { kind: 'separator' },
    ...PRINT_INFO_TYPES.slice(1).map((value): PrintInfoMenuEntry => ({ kind: 'item', value })),
  ]
}

/** The uncolored choice at the top of the print panel's Color pop-up (Swift: ThemeName.blackAndWhite). */
export const BLACK_AND_WHITE = 'Black and White'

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
  /** document tab width in spaces; drives CSS tab-size so printed tabs match the editor (default 4) */
  tabWidth?: number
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

function renderInfo(info: Exclude<PrintInfo, 'pageNumber'>, options: PrintHtmlOptions): string {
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
      // Match CotEditor's PrintTextView: an unsaved document has no file
      // modification date, so its selected field displays an en dash.
      if (options.modifiedAt === null) return '–'
      const date = new Date(options.modifiedAt)
      return `Last modified on ${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    }
  }
}

/**
 * Escape a value for a CSS content string. `<` becomes a hex escape because
 * the string is emitted inside an inline `<style>` element, where a literal
 * `</style>` in the value would terminate the raw-text block.
 */
function cssString(value: string): string {
  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\A ')
    .replace(/</g, '\\3c ')}"`
}

/** CSS content token for one print-info choice. */
function marginContent(info: PrintInfo, options: PrintHtmlOptions): string | null {
  if (info === 'none') return null
  if (info === 'pageNumber') return 'counter(page)'
  const text = renderInfo(info, options)
  return text ? cssString(text) : null
}

/** One header/footer band, split into Chromium's left/center/right margin boxes. */
function marginBand(
  primary: PrintInfo,
  primaryAlign: PrintAlignment,
  secondary: PrintInfo,
  secondaryAlign: PrintAlignment,
  options: PrintHtmlOptions,
): Record<PrintAlignment, string> {
  const cells: Record<PrintAlignment, string[]> = { left: [], center: [], right: [] }
  const primaryContent = marginContent(primary, options)
  const secondaryContent = marginContent(secondary, options)
  if (primaryContent) cells[primaryAlign].push(primaryContent)
  if (secondaryContent) cells[secondaryAlign].push(secondaryContent)
  // CSS concatenates adjacent content tokens with NO separator, so two fields
  // sharing an alignment need an explicit " " string between them
  const joined = (tokens: string[]) => tokens.join(' " " ') || 'none'
  return {
    left: joined(cells.left),
    center: joined(cells.center),
    right: joined(cells.right),
  }
}

function pageMarginCss(options: PrintHtmlOptions): string {
  if (!options.printsHeaderAndFooter) return ''

  const header = marginBand(
    options.primaryHeader,
    options.primaryHeaderAlignment,
    options.secondaryHeader,
    options.secondaryHeaderAlignment,
    options,
  )
  const footer = marginBand(
    options.primaryFooter,
    options.primaryFooterAlignment,
    options.secondaryFooter,
    options.secondaryFooterAlignment,
    options,
  )
  // Upstream uses NSFont.userFont(ofSize: 9) for every page header/footer,
  // independent of the document's print font size.
  const common = `font-family:${cssString(options.fontFamily)},monospace;font-size:9pt;color:#555;`

  return `
  @top-left { content:${header.left}; ${common} }
  @top-center { content:${header.center}; ${common} }
  @top-right { content:${header.right}; ${common} }
  @bottom-left { content:${footer.left}; ${common} }
  @bottom-center { content:${footer.center}; ${common} }
  @bottom-right { content:${footer.right}; ${common} }`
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

  // Swift: PrintTextView draws both the body text and the line-number gutter
  // with `self.theme?.text.color ?? .textColor`, so the gutter is never a
  // separate gray — in Black and White both fall back to plain black.
  const textColor = colors?.text ?? '#000'
  const background = options.printsBackground && colors ? colors.background : '#fff'
  const invisibleColor = colors?.invisibles ?? '#b0b0b0'

  const colgroup = options.printsLineNumbers
    ? '<colgroup><col style="width:1px"/><col/></colgroup>'
    : '<colgroup><col/></colgroup>'
  const pageMargins = options.printsHeaderAndFooter ? '20mm 12mm' : '14mm 12mm'
  const margins = pageMarginCss(options)

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(options.documentName)}</title>
<style>
@page { margin: ${pageMargins};${margins}
}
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
td.ln {
  text-align: right;
  vertical-align: top;
  padding-right: 8px;
  color: ${textColor};
  user-select: none;
  white-space: nowrap;
  font-size: ${Math.max(7, options.fontSize - 4)}px;
}
td.code { white-space: pre-wrap; word-break: break-word; vertical-align: top; tab-size: ${options.tabWidth ?? 4}; }
i.inv { font-style: normal; color: ${invisibleColor}; }
${syntaxCss}
</style>
</head>
<body>
<table class="doc">
${colgroup}
<tbody>
${rows}
</tbody>
</table>
</body>
</html>`
}
