import { describe, expect, it } from 'vitest'
import {
  richClipboardPayloadColored,
  richTextHtml,
  richTextHtmlColored,
  type RichCopyColors,
  type RichCopyRange,
  type RichCopySpan,
  type RichCopyStyle,
} from '../src/renderer/editor/cm/clipboardCommands'

const STYLE: RichCopyStyle = {
  fontFamily: 'Consolas, monospace',
  fontSize: '12px',
  lineHeight: '1.4',
}

const COLORS: RichCopyColors = {
  text: '#111111',
  background: '#ffffff',
  syntax: { keywords: '#ff0000', strings: '#008000' },
}

/** a range whose text is the doc substring [from, to) */
const range = (from: number, to: number, doc: string): RichCopyRange => ({
  from,
  to,
  text: doc.slice(from, to),
})

describe('richTextHtmlColored', () => {
  it('escapes HTML metacharacters inside colored runs and plain text', () => {
    const doc = '<a>&"x'
    const spans: RichCopySpan[] = [{ from: 0, to: 3, type: 'keywords' }]
    const html = richTextHtmlColored([range(0, doc.length, doc)], spans, STYLE, COLORS)

    expect(html).toContain('<span style="color:#ff0000">&lt;a&gt;</span>')
    expect(html).toContain('&amp;&quot;x')
    // no raw, unescaped document angle brackets leak through
    expect(html).not.toContain('<a>')
  })

  it('carries the theme text/background on the wrapping <pre>', () => {
    const doc = 'abc'
    const html = richTextHtmlColored(
      [range(0, 3, doc)],
      [{ from: 0, to: 3, type: 'keywords' }],
      STYLE,
      COLORS,
    )
    expect(html).toContain('color:#111111')
    expect(html).toContain('background:#ffffff')
    expect(html).toContain('font-size:12px')
  })

  it('clips spans to the range at both edges and leaves the gaps plain', () => {
    const doc = 'abcdefgh'
    // span [2,6) but only the [4,8) slice is copied → colored 'ef', plain 'gh'
    const spans: RichCopySpan[] = [{ from: 2, to: 6, type: 'strings' }]
    const html = richTextHtmlColored([range(4, 8, doc)], spans, STYLE, COLORS)

    expect(html).toContain('<span style="color:#008000">ef</span>gh')
  })

  it('clips a span that begins before the range start', () => {
    const doc = 'abcdef'
    // span [0,3) with a range starting at 2 → only 'c' is colored
    const spans: RichCopySpan[] = [{ from: 0, to: 3, type: 'keywords' }]
    const html = richTextHtmlColored([range(2, 6, doc)], spans, STYLE, COLORS)

    expect(html).toContain('<span style="color:#ff0000">c</span>def')
  })

  it('skips spans entirely outside the range', () => {
    const doc = 'abcdef'
    const spans: RichCopySpan[] = [
      { from: 0, to: 1, type: 'keywords' }, // before the range
      { from: 5, to: 6, type: 'strings' }, // after the range
    ]
    const html = richTextHtmlColored([range(2, 4, doc)], spans, STYLE, COLORS)

    expect(html).toContain('>cd</pre>')
    expect(html).not.toContain('color:#ff0000')
    expect(html).not.toContain('color:#008000')
  })

  it('emits an uncolored run when the span type has no theme color', () => {
    const doc = 'abc'
    const spans: RichCopySpan[] = [{ from: 0, to: 3, type: 'comments' }]
    const html = richTextHtmlColored([range(0, 3, doc)], spans, STYLE, COLORS)

    expect(html).toContain('>abc</pre>')
    expect(html).not.toContain('<span style="color:')
  })

  it('joins multiple ranges with a newline, coloring each independently', () => {
    const doc = 'key val\nkey2 val2'
    // range A = 'key' (colored keyword), range B = 'val2' (colored string)
    const ranges = [range(0, 3, doc), range(13, 17, doc)]
    const spans: RichCopySpan[] = [
      { from: 0, to: 3, type: 'keywords' },
      { from: 13, to: 17, type: 'strings' },
    ]
    const html = richTextHtmlColored(ranges, spans, STYLE, COLORS)

    expect(html).toContain(
      '<span style="color:#ff0000">key</span>\n<span style="color:#008000">val2</span>',
    )
  })

  it('falls back to plain rich text when there are no spans', () => {
    const doc = 'plain <text>'
    const ranges = [range(0, doc.length, doc)]
    const html = richTextHtmlColored(ranges, [], STYLE, COLORS)

    expect(html).toBe(richTextHtml(doc, STYLE))
    expect(html).not.toContain('color:#111111')
    expect(html).toContain('plain &lt;text&gt;')
  })
})

describe('richClipboardPayloadColored', () => {
  it('returns the joined plain text alongside the colored HTML', () => {
    const doc = 'ab\ncd'
    const ranges = [range(0, 2, doc), range(3, 5, doc)]
    const spans: RichCopySpan[] = [{ from: 0, to: 2, type: 'keywords' }]
    const payload = richClipboardPayloadColored(ranges, spans, STYLE, COLORS)

    expect(payload.text).toBe('ab\ncd')
    expect(payload.html).toBe(richTextHtmlColored(ranges, spans, STYLE, COLORS))
  })
})
