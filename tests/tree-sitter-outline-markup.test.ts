import { describe, expect, it } from 'vitest'
import { outlineFor } from './helpers/tsOutlineHarness'

/** Markup-language outlines (markdown, html, latex, css) over the real WASMs. */

describe('markdown outline', () => {
  it('extracts ATX and setext headings with semantic levels', async () => {
    const items = await outlineFor(
      'markdown',
      '# CotEditor\n\nintro\n\nSetext Two\n----------\n\n## Source Code ##\n\n### Deep\n',
    )
    expect(items.map((item) => [item.title, item.indent])).toEqual([
      ['CotEditor', 0],
      ['Setext Two', 1],
      ['Source Code', 1],
      ['Deep', 2],
    ])
    expect(items.every((item) => item.kind === 'heading')).toBe(true)
    expect(items[0]!.headingLevel).toBe(1)
    expect(items[3]!.headingLevel).toBe(3)
  })

  it('emits thematic breaks as separators', async () => {
    const items = await outlineFor('markdown', '# A\n\n---\n\n# B\n')
    expect(items.map((item) => item.kind)).toEqual(['heading', 'separator', 'heading'])
    expect(items[1]!.title).toBe('')
  })

  it('anchors a heading item at the heading line', async () => {
    const source = 'above\n\n## Source Code\n\nbody\n'
    const items = await outlineFor('markdown', source)
    expect(items).toHaveLength(1)
    expect(items[0]!.range[0]).toBe(source.indexOf('## Source Code'))
  })
})

describe('html outline', () => {
  it('collects heading text through nested markup (predicate-filtered)', async () => {
    const source = '<body><h1>What is <em>CotEditor</em>?</h1><p>text</p><h2>Features</h2></body>'
    const items = await outlineFor('html', source)
    expect(items.map((item) => [item.title, item.kind, item.headingLevel])).toEqual([
      ['What is CotEditor?', 'heading', 1],
      ['Features', 'heading', 2],
    ])
  })

  it('emits hr elements as separators', async () => {
    const items = await outlineFor('html', '<h1>A</h1><hr><h2>B</h2>')
    expect(items.map((item) => item.kind)).toEqual(['heading', 'separator', 'heading'])
  })
})

describe('latex outline', () => {
  it('strips braces from sectioning titles', async () => {
    const source = ['\\section{Getting  Started}', '\\subsection{Install}', 'text', ''].join('\n')
    const items = await outlineFor('latex', source)
    expect(items.map((item) => [item.title, item.kind])).toEqual([
      ['Getting Started', 'heading'],
      ['Install', 'heading'],
    ])
    expect(items[0]!.indent).toBeLessThan(items[1]!.indent)
  })
})

describe('css outline', () => {
  it('keeps only the at-rule header', async () => {
    const source = '@media (min-width: 600px) {\n  body { color: red; }\n}\n'
    const items = await outlineFor('css', source)
    expect(items).toHaveLength(1)
    expect(items[0]!.title).toBe('@media (min-width: 600px)')
  })
})
