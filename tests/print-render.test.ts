import { describe, expect, it } from 'vitest'
import {
  PRINT_INFO_LABELS,
  buildPrintHtml,
  printInfoMenuEntries,
  type PrintHtmlOptions,
} from '../src/shared/text/printHtml'

const BASE: PrintHtmlOptions = {
  text: 'const x = 1\nlet y = "two"',
  documentName: 'sample.js',
  filePath: 'C:\\proj\\sample.js',
  syntaxName: 'JavaScript',
  modifiedAt: null,
  fontFamily: 'Consolas',
  fontSize: 12,
  lineHeight: 1.3,
  printsLineNumbers: false,
  printsInvisibles: false,
  colors: null,
  printsBackground: false,
  printsHeaderAndFooter: false,
  primaryHeader: 'documentName',
  primaryHeaderAlignment: 'left',
  secondaryHeader: 'none',
  secondaryHeaderAlignment: 'right',
  primaryFooter: 'none',
  primaryFooterAlignment: 'center',
  secondaryFooter: 'none',
  secondaryFooterAlignment: 'center',
  printDate: new Date(2026, 6, 10, 12, 0),
}

describe('buildPrintHtml', () => {
  it('renders one row per line with escaped content', () => {
    const html = buildPrintHtml({ ...BASE, text: 'a < b\n&amp;' })
    expect(html).toContain('a &lt; b')
    expect(html).toContain('&amp;amp;')
    expect((html.match(/<tr>/g) ?? []).length).toBe(2)
  })

  it('adds a line-number gutter when enabled', () => {
    const html = buildPrintHtml({ ...BASE, printsLineNumbers: true })
    expect(html).toContain('<td class="ln">1</td>')
    expect(html).toContain('<td class="ln">2</td>')
    expect(buildPrintHtml(BASE)).not.toContain('class="ln"')
  })

  it('draws the line-number gutter in the theme text color, not a fixed gray', () => {
    // Swift: PrintTextView draws the numbers with
    // `self.theme?.text.color ?? .textColor` — the same color as the body.
    const html = buildPrintHtml({
      ...BASE,
      printsLineNumbers: true,
      colors: {
        text: '#123456',
        background: '#fefefe',
        invisibles: '#cccccc',
        syntax: {},
      },
    })
    expect(html).toMatch(/td\.ln \{[^}]*color: #123456;/)
    expect(html).not.toContain('color: #999')
  })

  it('draws the gutter in plain black in Black and White', () => {
    const html = buildPrintHtml({ ...BASE, printsLineNumbers: true })
    expect(html).toMatch(/td\.ln \{[^}]*color: #000;/)
    expect(html).toContain('color: #000')
  })

  it('substitutes invisible glyphs when enabled', () => {
    const html = buildPrintHtml({ ...BASE, text: 'a b\tc', printsInvisibles: true })
    expect(html).toContain('<i class="inv">·</i>')
    expect(html).toContain('<i class="inv">→</i>')
  })

  it('applies the document tab width as CSS tab-size, defaulting to 4', () => {
    // upstream 7.1.0 fix: a document's customized tab width must apply when printing
    expect(buildPrintHtml(BASE)).toContain('tab-size: 4')
    expect(buildPrintHtml({ ...BASE, tabWidth: 8 })).toContain('tab-size: 8')
    expect(buildPrintHtml({ ...BASE, tabWidth: 2 })).toContain('tab-size: 2')
  })

  it('colors spans from the theme and emits per-type CSS', () => {
    const html = buildPrintHtml({
      ...BASE,
      colors: {
        text: '#111111',
        background: '#fefefe',
        invisibles: '#cccccc',
        syntax: { keywords: '#aa0000', strings: '#00aa00' },
      },
      spans: [
        { from: 0, to: 5, type: 'keywords' }, // "const"
        { from: 20, to: 25, type: 'strings' },
      ],
    })
    expect(html).toContain('.s-keywords{color:#aa0000;}')
    expect(html).toContain('<span class="s-keywords">const</span>')
    expect(html).toContain('color: #111111')
  })

  it('prints black on white when colors are null even with spans', () => {
    const html = buildPrintHtml({ ...BASE, spans: [{ from: 0, to: 5, type: 'keywords' }] })
    expect(html).not.toContain('s-keywords')
    expect(html).toContain('color: #000')
  })

  it('splits a span crossing a line boundary', () => {
    const html = buildPrintHtml({
      ...BASE,
      text: 'abc\ndef',
      colors: { text: '#000', background: '#fff', invisibles: '#ccc', syntax: { comments: '#888888' } },
      spans: [{ from: 2, to: 6 }].map((s) => ({ ...s, type: 'comments' })),
    })
    // "c" on line 1 and "de" on line 2 both carry the span class
    expect(html).toContain('<span class="s-comments">c</span>')
    expect(html).toContain('<span class="s-comments">de</span>')
  })

  it('renders document info in repeating page margin boxes when enabled', () => {
    const html = buildPrintHtml({
      ...BASE,
      printsHeaderAndFooter: true,
      primaryHeader: 'documentName',
      primaryHeaderAlignment: 'left',
      secondaryHeader: 'printDate',
      secondaryHeaderAlignment: 'right',
      primaryFooter: 'filePath',
      primaryFooterAlignment: 'center',
    })
    expect(html).toContain('@top-left { content:"sample.js";')
    expect(html).toContain('Printed on')
    expect(html).toContain('@bottom-center { content:"C:\\\\proj\\\\sample.js";')
    expect(html).not.toContain('<thead>')
    expect(html).not.toContain('<tfoot>')
  })

  it('uses Chromium page counters for page-number fields', () => {
    const html = buildPrintHtml({
      ...BASE,
      printsHeaderAndFooter: true,
      secondaryFooter: 'pageNumber',
      secondaryFooterAlignment: 'right',
    })
    expect(html).toContain('@bottom-right { content:counter(page);')
    expect(html).not.toContain('–')
  })

  it('separates two fields sharing an alignment with an explicit space string', () => {
    const html = buildPrintHtml({
      ...BASE,
      printsHeaderAndFooter: true,
      primaryHeader: 'documentName',
      primaryHeaderAlignment: 'center',
      secondaryHeader: 'syntaxName',
      secondaryHeaderAlignment: 'center',
    })
    // CSS concatenates adjacent strings with no separator; preserve CotEditor
    // order: primary field, then secondary field.
    expect(html).toContain('@top-center { content:"sample.js" " " "JavaScript";')
  })

  it('uses CotEditor wording for a modified-date field and its no-date fallback', () => {
    const noDate = buildPrintHtml({
      ...BASE,
      printsHeaderAndFooter: true,
      primaryHeader: 'lastModifiedDate',
    })
    expect(noDate).toContain('@top-left { content:"–";')

    const dated = buildPrintHtml({
      ...BASE,
      printsHeaderAndFooter: true,
      primaryHeader: 'lastModifiedDate',
      modifiedAt: new Date(2026, 6, 9, 9, 30).getTime(),
    })
    expect(dated).toContain('Last modified on')
  })

  it('uses the upstream fixed 9-point header and footer font', () => {
    const html = buildPrintHtml({ ...BASE, printsHeaderAndFooter: true, fontSize: 24 })
    expect(html).toContain('font-size:9pt')
    expect(html).not.toContain('font-size:21px;color:#555')
  })

  it('escapes < in CSS content strings so </style> cannot break out', () => {
    const html = buildPrintHtml({
      ...BASE,
      printsHeaderAndFooter: true,
      fontFamily: 'Weird</style>Font',
    })
    expect(html).not.toContain('Weird</style>')
    expect(html).toContain('Weird\\3c /style>Font')
  })

  it('omits the bands when headers and footers are off', () => {
    const html = buildPrintHtml(BASE)
    expect(html).not.toContain('Printed on')
  })
})

describe('printInfoMenuEntries', () => {
  it('puts None alone above a separator, then the rest in PrintInfoType order', () => {
    // Swift builds the menu as
    // `[Self.none.menuItem, .separator()] + Self.allCases[1...].map(\.menuItem)`
    expect(printInfoMenuEntries()).toEqual([
      { kind: 'item', value: 'none' },
      { kind: 'separator' },
      { kind: 'item', value: 'syntaxName' },
      { kind: 'item', value: 'documentName' },
      { kind: 'item', value: 'filePath' },
      { kind: 'item', value: 'printDate' },
      { kind: 'item', value: 'pageNumber' },
      { kind: 'item', value: 'lastModifiedDate' },
    ])
  })

  it('has exactly one separator, and it never sits at either end', () => {
    const entries = printInfoMenuEntries()
    const separators = entries.filter((entry) => entry.kind === 'separator')
    expect(separators).toHaveLength(1)
    expect(entries[0]?.kind).toBe('item')
    expect(entries.at(-1)?.kind).toBe('item')
  })

  it('titles every item with its PrintAccessory.xcstrings label', () => {
    const titles = printInfoMenuEntries()
      .filter((entry) => entry.kind === 'item')
      .map((entry) => PRINT_INFO_LABELS[entry.value])
    expect(titles).toEqual([
      'None',
      'Syntax Name',
      'Document Name',
      'File Path',
      'Print Date',
      'Page Number',
      'Last Modified Date',
    ])
  })
})
