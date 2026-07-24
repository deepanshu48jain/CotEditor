import { describe, expect, it } from 'vitest'
import { parseSyntaxPackage } from '@shared/syntax/load'
import {
  computeNewlineIndent,
  computeSmartOutdent,
  detectIndentStyle,
  matchesAfter,
  matchesBefore,
  toIndentTokens,
  type IndentToken,
} from '@renderer/editor/cm/smartIndent'

// -- loader wiring (Edit.json -> syntax.indentation -> indent tokens) ----------

describe('parseSyntaxPackage indentation', () => {
  it('parses indentation.blockDelimiters and classifies them (Swift-like)', () => {
    const syntax = parseSyntaxPackage('Swiftish', {
      info: '{"kind":"code"}',
      edit: JSON.stringify({
        indentation: { blockDelimiters: [{ begin: '{', end: '}' }, { begin: ':' }] },
      }),
    })
    expect(syntax.indentation).toEqual({
      blockDelimiters: [{ begin: '{', end: '}' }, { begin: ':' }],
    })
    expect(toIndentTokens(syntax.indentation?.blockDelimiters ?? [])).toEqual([
      { kind: 'symbolPair', begin: '{', end: '}', ignoreCase: false },
      { kind: 'beginToken', begin: ':', ignoreCase: false },
    ])
  })

  it('omits indentation when Edit.json does not declare it (optional-safe)', () => {
    const syntax = parseSyntaxPackage('Bare', { info: '{}' })
    expect(syntax.indentation).toBeUndefined()
    expect(syntax.indentation?.blockDelimiters ?? []).toEqual([])
  })
})

// -- detectIndentStyle --------------------------------------------------------

describe('detectIndentStyle', () => {
  it('returns null when there are too few indented lines', () => {
    expect(detectIndentStyle('')).toBeNull()
    expect(detectIndentStyle('\t\tfoo\tbar')).toBeNull() // single line
    expect(detectIndentStyle('\tfoo\n  bar')).toBeNull() // 1 tab + 1 space, < 3
  })

  it('detects tabs from a tab-indented sample', () => {
    expect(detectIndentStyle('\tfoo\n\tbar\n\tbaz')).toEqual({ useSpaces: false, width: 4 })
  })

  it('detects a 2-space step', () => {
    expect(detectIndentStyle('  foo\n  bar\n  baz')).toEqual({ useSpaces: true, width: 2 })
  })

  it('detects a 4-space step', () => {
    expect(detectIndentStyle('    foo\n    bar\n    baz')).toEqual({ useSpaces: true, width: 4 })
  })

  it('recovers the step as the gcd of nested space indents', () => {
    // indents 2, 4, 2 -> gcd 2
    expect(detectIndentStyle('  a\n    b\n  c')).toEqual({ useSpaces: true, width: 2 })
  })

  it('returns null when tabs and spaces are evenly mixed (no 2:1 majority)', () => {
    expect(detectIndentStyle('\tfoo\n  bar\n\tbaz\n  qux\n  baz\n\tqux')).toBeNull()
  })

  it('ignores single-space leading lines (needs 2+ spaces)', () => {
    // one leading space is neither tab nor a counted space indent
    expect(detectIndentStyle(' foo\n bar\n baz')).toBeNull()
  })
})

// -- toIndentTokens (classification) ------------------------------------------

describe('toIndentTokens', () => {
  it('classifies a lone begin as a beginToken (Python `:`)', () => {
    expect(toIndentTokens([{ begin: ':' }])).toEqual([
      { kind: 'beginToken', begin: ':', ignoreCase: false },
    ])
  })

  it('classifies single-punctuation pairs as symbolPairs (`{`/`}`)', () => {
    expect(toIndentTokens([{ begin: '{', end: '}' }])).toEqual([
      { kind: 'symbolPair', begin: '{', end: '}', ignoreCase: false },
    ])
  })

  it('classifies word pairs as tokenPairs (`then`/`end`)', () => {
    expect(toIndentTokens([{ begin: 'then', end: 'end', ignoreCase: true }])).toEqual([
      { kind: 'tokenPair', begin: 'then', end: 'end', ignoreCase: true },
    ])
  })

  it('trims whitespace and drops empty begins', () => {
    expect(toIndentTokens([{ begin: '  ' }, { begin: ' : ' }])).toEqual([
      { kind: 'beginToken', begin: ':', ignoreCase: false },
    ])
  })

  it('treats non-punctuation single chars (e.g. `<`/`>`) as a tokenPair, not a symbolPair', () => {
    expect(toIndentTokens([{ begin: '<', end: '>' }])).toEqual([
      { kind: 'tokenPair', begin: '<', end: '>', ignoreCase: false },
    ])
  })
})

// -- matchesBefore / matchesAfter ---------------------------------------------

describe('token boundary matching', () => {
  it('matches word tokens only on a word boundary', () => {
    expect(matchesBefore('then', 4, 'then', false)).toBe(true)
    expect(matchesBefore('grethen', 7, 'then', false)).toBe(false) // no boundary before
    expect(matchesAfter('end', 0, 'end', false)).toBe(true)
    expect(matchesAfter('ending', 0, 'end', false)).toBe(false)
  })

  it('matches punctuation tokens by exact adjacency', () => {
    expect(matchesBefore('a{', 2, '{', false)).toBe(true)
    expect(matchesBefore('a{', 1, '{', false)).toBe(false)
    expect(matchesAfter('}b', 0, '}', false)).toBe(true)
  })

  it('honors ignoreCase for word tokens', () => {
    expect(matchesBefore('THEN', 4, 'then', true)).toBe(true)
    expect(matchesBefore('THEN', 4, 'then', false)).toBe(false)
  })
})

// -- computeNewlineIndent (the block-delimiter indent decision) ----------------

const colonTokens: IndentToken[] = toIndentTokens([{ begin: ':' }])
const braceTokens: IndentToken[] = toIndentTokens([{ begin: '{', end: '}' }])

describe('computeNewlineIndent', () => {
  it('copies the current line indentation when no token opens a block', () => {
    const r = computeNewlineIndent('    foo', 7, 7, '\n', braceTokens, true, 4)
    expect(r.insert).toBe('\n    ')
    expect(r.cursorOffset).toBe(5)
  })

  it('inserts a bare newline for an unindented line with no token', () => {
    const r = computeNewlineIndent('foo', 3, 3, '\n', braceTokens, true, 4)
    expect(r.insert).toBe('\n')
    expect(r.cursorOffset).toBe(1)
  })

  it('adds one indent level after a begin token (Python colon, 4-space)', () => {
    const r = computeNewlineIndent('    if x:', 9, 9, '\n', colonTokens, true, 4)
    expect(r.insert).toBe('\n        ') // 4 base + 4 added
    expect(r.cursorOffset).toBe(9)
  })

  it('uses a tab as the indent unit when not expanding tabs', () => {
    const r = computeNewlineIndent('if x:', 5, 5, '\n', colonTokens, false, 4)
    expect(r.insert).toBe('\n\t')
    expect(r.cursorOffset).toBe(2)
  })

  it('pushes a closing symbol to its own line when it follows the cursor', () => {
    // "    {}" with the caret between the braces, 2-space indent
    const r = computeNewlineIndent('    {}', 5, 5, '\n', braceTokens, true, 2)
    expect(r.insert).toBe('\n      \n    ') // indent(6) then break + base(4)
    expect(r.cursorOffset).toBe(7)
  })

  it('does not expand when the closing symbol is not right after the cursor', () => {
    // caret sits right after `{` but the next char is not `}`
    const r = computeNewlineIndent('    {x', 5, 5, '\n', braceTokens, true, 2)
    expect(r.insert).toBe('\n      ') // one level added, no trailing close line
    expect(r.cursorOffset).toBe(7)
  })
})

// -- computeSmartOutdent (syntax-defined closing tokens) ---------------------

describe('computeSmartOutdent', () => {
  it('outdents a single-character closer to its matching opener', () => {
    const text = '{\n    '
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toEqual({
      from: 2,
      to: 6,
      insert: '}',
      cursorOffset: 1,
    })
  })

  it('outdents a word closer after its final typed character', () => {
    const tokens = toIndentTokens([{ begin: 'then', end: 'fi' }])
    const text = 'if ready; then\n    f'
    expect(computeSmartOutdent(text, text.length, text.length, 'i', tokens)).toEqual({
      from: 15,
      to: text.length,
      insert: 'fi',
      cursorOffset: 2,
    })
  })

  it('matches nested word blocks with the closest unmatched opener', () => {
    const tokens = toIndentTokens([{ begin: 'begin', end: 'end' }])
    const text = 'begin\n  begin\n    en'
    expect(computeSmartOutdent(text, text.length, text.length, 'd', tokens)).toEqual({
      from: 14,
      to: text.length,
      insert: '  end',
      cursorOffset: 5,
    })
  })

  it('honors case-insensitive syntax delimiters', () => {
    const tokens = toIndentTokens([{ begin: 'BEGIN', end: 'END', ignoreCase: true }])
    const text = 'begin\n    en'
    expect(computeSmartOutdent(text, text.length, text.length, 'D', tokens)?.insert).toBe('enD')
  })

  it('matches a shared closing token to the latest nested opener', () => {
    const tokens = toIndentTokens([
      { begin: 'BEGIN', end: 'END', ignoreCase: true },
      { begin: 'CASE', end: 'END', ignoreCase: true },
    ])
    const text = 'BEGIN\n  CASE\n    EN'
    expect(computeSmartOutdent(text, text.length, text.length, 'D', tokens)).toMatchObject({
      from: 13,
      insert: '  END',
    })
  })

  it('does not outdent a closing word with trailing text', () => {
    const tokens = toIndentTokens([{ begin: 'begin', end: 'end' }])
    const text = 'begin\n  en + value'
    expect(computeSmartOutdent(text, 10, 10, 'd', tokens)).toBeNull()
  })

  it('never INCREASES indentation: a closer typed below the opener level stays put', () => {
    const text = '  {\n'
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toBeNull()
  })

  it('leaves an equal-level line alone even when tabs and spaces differ', () => {
    // opener indented one tab, closer line four spaces: same visual level at width 4
    const text = '\t{\n    '
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toBeNull()
  })

  it('ignores word tokens embedded inside identifiers when matching openers', () => {
    const tokens = toIndentTokens([{ begin: 'begin', end: 'end' }])
    const text = 'begin\n  weekend = 1\n    en'
    expect(computeSmartOutdent(text, text.length, text.length, 'd', tokens)).toEqual({
      from: 20,
      to: text.length,
      insert: 'end',
      cursorOffset: 3,
    })
  })

  it('skips unmatched openers of unrelated pairs (bracket inside a string)', () => {
    const tokens = toIndentTokens([{ begin: '{', end: '}' }, { begin: '[', end: ']' }])
    const text = '{\n  a = "["\n    '
    expect(computeSmartOutdent(text, text.length, text.length, '}', tokens)).toEqual({
      from: 12,
      to: text.length,
      insert: '}',
      cursorOffset: 1,
    })
  })
})

// -- computeSmartOutdent in SPACE-indented documents (upstream 7.0.7) ---------

describe('computeSmartOutdent in space-indented documents', () => {
  // Upstream 7.0.7 fixed auto-outdent miscomputing in space-indented files: the
  // closer must drop to the OPENER LINE's actual leading whitespace (matched
  // character-for-character), never a fixed number of columns removed.

  it('outdents a closer to the opener line indent (4-space opener, 8-space closer)', () => {
    const text = '    {\n        ' // opener at 4 spaces, closer line at 8 spaces
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toEqual({
      from: 6,
      to: text.length,
      insert: '    }', // exactly the opener's 4 spaces + the closer
      cursorOffset: 5,
    })
  })

  it('recovers a 2-space step even when the tab-width setting is 4', () => {
    const text = '  {\n    ' // 2-space opener, 4-space closer, default tabWidth 4
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toEqual({
      from: 4,
      to: text.length,
      insert: '  }',
      cursorOffset: 3,
    })
  })

  it('matches the nearest enclosing opener when nesting with spaces', () => {
    const text = '{\n    {\n        ' // two levels, all spaces
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toEqual({
      from: 8,
      to: text.length,
      insert: '    }', // aligns to the inner opener (4 spaces), not the outer one
      cursorOffset: 5,
    })
  })

  it('leaves the closer put when it already sits at the opener indent (no over-outdent)', () => {
    const text = '    {\n    ' // closer already aligned to the 4-space opener
    expect(computeSmartOutdent(text, text.length, text.length, '}', braceTokens)).toBeNull()
  })
})
