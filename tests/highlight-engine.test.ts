import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { consolidatingSimpleWords, highlightFromWords } from '@shared/syntax/keywordConsolidation'
import { mergeHighlights, type MergedHighlight } from '@shared/syntax/merge'
import {
  buildHighlightParser,
  buildOutlineParser,
  completionWords,
  TERM_TYPES,
} from '@shared/syntax/highlightParser'
import type { Syntax, SyntaxTermType } from '@shared/syntax/model'
import { parseSyntaxPackage } from '@shared/syntax/load'

const resDir = join(__dirname, '..', 'resources')

function typeAt(highlights: MergedHighlight[], pos: number): SyntaxTermType | undefined {
  for (const h of highlights) {
    if (pos >= h.from && pos < h.to) return h.type
  }
  return undefined
}

function has(
  highlights: MergedHighlight[],
  from: number,
  to: number,
  type: SyntaxTermType,
): boolean {
  return highlights.some((h) => h.from === from && h.to === to && h.type === type)
}

/** Builds a fully-normalized Syntax from a partial, filling required fields. */
function makeSyntax(partial: Partial<Syntax>): Syntax {
  return {
    name: 'Test',
    kind: 'code',
    extensions: [],
    filenames: [],
    interpreters: [],
    highlights: {},
    outlines: [],
    comment: { inlines: [], blocks: [] },
    stringDelimiters: [],
    characterDelimiters: [],
    completions: [],
    ...partial,
  }
}

// -- (1) keyword consolidation ------------------------------------------------

describe('keyword consolidation', () => {
  it('builds one boundary-guarded regex with longer words first', () => {
    const rule = highlightFromWords(['const', 'function', 'return'], false)

    expect(rule.regularExpression).toBe(true)
    expect(rule.ignoreCase).toBe(false)
    // (?<![boundary])(?:return|function|const)(?![boundary])
    expect(rule.begin).toMatch(/^\(\?<!\[.+\]\)\(\?:.+\)\(\?!\[.+\]\)$/)
    // sorted then reversed → longer/later words precede
    expect(rule.begin).toContain('(?:return|function|const)')

    const boundary = rule.begin.slice(rule.begin.indexOf('[') + 1, rule.begin.indexOf(']'))
    for (const ch of ['0', '9', 'A', 'z', '_']) {
      expect(boundary).toContain(ch)
    }
    // the compiled regex is valid
    expect(() => new RegExp(rule.begin)).not.toThrow()
  })

  it('consolidates only simple words, passing regex / begin-end rules through', () => {
    const out = consolidatingSimpleWords([
      { begin: 'const' },
      { begin: 'return' },
      { begin: '\\bprint', regularExpression: true },
      { begin: '/*', end: '*/' },
      { begin: '', end: '' }, // dropped (empty begin)
    ])

    const consolidated = out.filter((r) => r.regularExpression === true && r.begin.startsWith('(?<!'))
    expect(consolidated).toHaveLength(1)
    // regex + begin/end rules survive untouched
    expect(out.some((r) => r.begin === '\\bprint' && r.regularExpression === true)).toBe(true)
    expect(out.some((r) => r.begin === '/*' && r.end === '*/')).toBe(true)
  })

  it('groups case-sensitive and case-insensitive words separately', () => {
    const out = consolidatingSimpleWords([
      { begin: 'alpha' },
      { begin: 'BETA', ignoreCase: true },
    ])
    const consolidated = out.filter((r) => r.begin.startsWith('(?<!'))
    expect(consolidated).toHaveLength(2)
    expect(consolidated.some((r) => r.ignoreCase === true)).toBe(true)
    expect(consolidated.some((r) => r.ignoreCase === false)).toBe(true)
  })
})

// -- (2) hand-built JS syntax fixture ----------------------------------------

describe('highlight parser (hand-built fixture)', () => {
  const jsSyntax = makeSyntax({
    highlights: {
      keywords: [{ begin: 'function' }, { begin: 'const' }, { begin: 'return' }],
    },
    comment: {
      inlines: [{ begin: '//' }],
      blocks: [{ begin: '/*', end: '*/', isNestable: true }],
    },
    stringDelimiters: [{ begin: '"', end: '"', escapeCharacter: '\\' }],
  })

  it('lets a string swallow an inner // and lets comments beat keywords', () => {
    const text = 'const x = "a//b" // c\n/* d */'
    const highlights = buildHighlightParser(jsSyntax).parse(text, 0, text.length)

    const strOpen = text.indexOf('"')
    const strClose = text.indexOf('"', strOpen + 1)
    // string covers the whole quote including the inner //
    expect(has(highlights, strOpen, strClose + 1, 'strings')).toBe(true)
    const innerSlash = text.indexOf('//', strOpen)
    expect(innerSlash).toBeLessThan(strClose)
    expect(typeAt(highlights, innerSlash)).toBe('strings')

    // the trailing // c is a line comment up to the newline
    const lineComment = text.indexOf('// c')
    const newline = text.indexOf('\n')
    expect(has(highlights, lineComment, newline, 'comments')).toBe(true)

    // const is a keyword
    expect(has(highlights, 0, 'const'.length, 'keywords')).toBe(true)

    // the block comment on the next line
    const blockStart = text.indexOf('/*')
    const blockEnd = text.indexOf('*/') + 2
    expect(has(highlights, blockStart, blockEnd, 'comments')).toBe(true)
  })

  it('honours the backslash escape inside strings', () => {
    // the escaped quote must not close the string
    const text = 'a = "x \\" y" z'
    const highlights = buildHighlightParser(jsSyntax).parse(text, 0, text.length)
    const open = text.indexOf('"')
    const close = text.lastIndexOf('"')
    expect(has(highlights, open, close + 1, 'strings')).toBe(true)
  })
})

// -- (3) merge priority -------------------------------------------------------

describe('merge priority (reverse-enum wins overlaps)', () => {
  it('clips a lower-priority type against a higher one per character', () => {
    const merged = mergeHighlights({
      keywords: [[0, 10]],
      comments: [[5, 15]],
    })
    // comments (later in the enum) win the overlap
    expect(has(merged, 5, 15, 'comments')).toBe(true)
    expect(has(merged, 0, 5, 'keywords')).toBe(true)
    for (let i = 0; i < 5; i += 1) expect(typeAt(merged, i)).toBe('keywords')
    for (let i = 5; i < 15; i += 1) expect(typeAt(merged, i)).toBe('comments')
  })

  it('splits a type into fragments around an interior higher-priority run', () => {
    const merged = mergeHighlights({
      types: [[0, 10]],
      strings: [[3, 7]],
    })
    expect(has(merged, 3, 7, 'strings')).toBe(true)
    expect(has(merged, 0, 3, 'types')).toBe(true)
    expect(has(merged, 7, 10, 'types')).toBe(true)
  })

  it('follows the full reversed term-type order', () => {
    expect(TERM_TYPES[0]).toBe('keywords')
    expect(TERM_TYPES[TERM_TYPES.length - 1]).toBe('comments')
  })
})

// -- (4) outline extraction ---------------------------------------------------

describe('outline parser', () => {
  const syntax = makeSyntax({
    outlines: [
      { pattern: '^([ \\t]*)def[ \\t]+(\\w+)', template: '$1$2' },
      { pattern: '^// MARK:', template: '', kind: 'separator' },
      { pattern: '^class[ \\t]+(\\w+)', template: 'Class $1' },
    ],
  })

  it('substitutes template groups, records indent, and emits separators', () => {
    const text = '    def hello\n// MARK:\nclass Foo'
    const items = buildOutlineParser(syntax).parse(text)

    expect(items).toHaveLength(3)

    // $1 (indent) + $2 (name); indent = leading-whitespace length
    expect(items[0]!.title).toBe('hello')
    expect(items[0]!.indent).toBe(4)
    expect(items[0]!.kind).toBeUndefined()

    // separator item has an empty title
    expect(items[1]!.kind).toBe('separator')
    expect(items[1]!.title).toBe('')

    // $1 substitution inside a literal template
    expect(items[2]!.title).toBe('Class Foo')
    expect(items[2]!.indent).toBe(0)
  })

  it('collapses internal whitespace runs to single spaces', () => {
    const collapseSyntax = makeSyntax({
      outlines: [{ pattern: '^func[ \\t]+(.+)$', template: '$1' }],
    })
    const items = buildOutlineParser(collapseSyntax).parse('func foo    bar')
    expect(items[0]!.title).toBe('foo bar')
  })
})

// -- (5) real bundled data smoke ---------------------------------------------

function loadSyntax(name: string): Syntax {
  const base = join(resDir, 'syntaxes', `${name}.cotsyntax`)
  const read = (rel: string): string | undefined => {
    try {
      return readFileSync(join(base, rel), 'utf8')
    } catch {
      return undefined
    }
  }
  const info = read('Info.json')
  if (info === undefined) throw new Error(`missing Info.json for ${name}`)

  return parseSyntaxPackage(name, {
    info,
    edit: read('Edit.json'),
    completion: read('Completion.json'),
    highlights: read('Regex/Highlights.json'),
    outlines: read('Regex/Outlines.json'),
  })
}

describe('real bundled syntaxes', () => {
  it('highlights and outlines a Python snippet', () => {
    const syntax = loadSyntax('Python')
    const text = 'def foo():\n    # a comment\n    return 42\n'

    let highlights: MergedHighlight[] = []
    expect(() => {
      highlights = buildHighlightParser(syntax).parse(text, 0, text.length)
    }).not.toThrow()

    // def is a keyword
    expect(has(highlights, 0, 3, 'keywords')).toBe(true)
    // the # line is a comment
    const hash = text.indexOf('#')
    expect(typeAt(highlights, hash)).toBe('comments')

    const outline = buildOutlineParser(syntax).parse(text)
    expect(outline.some((item) => item.title.includes('foo'))).toBe(true)

    // completion words come from the bundled Completion.json list
    expect(completionWords(syntax).length).toBeGreaterThan(0)
  })

  it('parses a Ruby snippet without throwing', () => {
    const syntax = loadSyntax('Ruby')
    const text = 'def bar\n  # hi\n  x = "hello"\nend\n'

    let highlights: MergedHighlight[] = []
    expect(() => {
      highlights = buildHighlightParser(syntax).parse(text, 0, text.length)
    }).not.toThrow()

    const hash = text.indexOf('#')
    expect(typeAt(highlights, hash)).toBe('comments')

    const openQuote = text.indexOf('"')
    const closeQuote = text.indexOf('"', openQuote + 1)
    expect(typeAt(highlights, openQuote)).toBe('strings')
    expect(typeAt(highlights, closeQuote)).toBe('strings')
  })

  it('parses a Diff snippet without throwing', () => {
    const syntax = loadSyntax('Diff')
    const text = '--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new'

    let highlights: MergedHighlight[] = []
    expect(() => {
      highlights = buildHighlightParser(syntax).parse(text, 0, text.length)
    }).not.toThrow()

    expect(highlights.length).toBeGreaterThan(0)
    expect(typeAt(highlights, text.indexOf('-old'))).toBe('keywords')
    expect(typeAt(highlights, text.indexOf('+new'))).toBe('values')
  })
})
