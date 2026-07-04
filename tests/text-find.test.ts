import { describe, expect, it } from 'vitest'
import { RegexCompileError } from '@shared/syntax/regexTranslate'
import { TextFind, foldForSearch, unescapeReplacement } from '@shared/find/textFind'
import type { FindMatch, FindOptions } from '@shared/find/types'

const base: FindOptions = {
  usesRegex: false,
  ignoresCase: false,
  inSelection: false,
  wraps: false,
  matchesFullWord: false,
  literal: false,
  ignoresDiacritics: false,
  ignoresWidth: false,
  dotMatchesLineSeparators: false,
  anchorsMatchLines: false,
  usesUnicodeBoundaries: false,
  unescapesReplacement: false,
}

function opts(over: Partial<FindOptions> = {}): FindOptions {
  return { ...base, ...over }
}

function ranges(matches: FindMatch[]): [number, number][] {
  return matches.map((m) => [m.from, m.to])
}

function applyChanges(
  text: string,
  changes: { from: number; to: number; insert: string }[],
): string {
  let out = ''
  let last = 0
  for (const change of changes) {
    out += text.slice(last, change.from) + change.insert
    last = change.to
  }
  return out + text.slice(last)
}

describe('foldForSearch', () => {
  it('is the identity when no option is set', () => {
    const { folded, toOriginal } = foldForSearch('abc', {
      ignoresDiacritics: false, ignoresWidth: false, ignoresCase: false,
    })
    expect(folded).toBe('abc')
    expect(toOriginal(0)).toBe(0)
    expect(toOriginal(2)).toBe(2)
    expect(toOriginal(3)).toBe(3)
    expect(toOriginal(99)).toBe(3)
  })

  it('maps indices across the İ case-fold expansion', () => {
    const { folded, toOriginal } = foldForSearch('İstanbul', {
      ignoresDiacritics: false, ignoresWidth: false, ignoresCase: true,
    })
    expect(folded).toBe('i̇stanbul') // İ lowercases to i + combining dot
    expect(folded).toHaveLength(9)
    expect(toOriginal(0)).toBe(0)
    expect(toOriginal(1)).toBe(0) // still inside İ's fold
    expect(toOriginal(2)).toBe(1) // the s
    expect(toOriginal(9)).toBe(8) // text end
  })

  it('strips diacritics, both composed and decomposed', () => {
    const composed = foldForSearch('café', {
      ignoresDiacritics: true, ignoresWidth: false, ignoresCase: false,
    })
    expect(composed.folded).toBe('cafe')
    expect(composed.toOriginal(4)).toBe(4)

    const decomposed = foldForSearch('café', {
      ignoresDiacritics: true, ignoresWidth: false, ignoresCase: false,
    })
    expect(decomposed.folded).toBe('cafe')
    expect(decomposed.toOriginal(3)).toBe(3)
    expect(decomposed.toOriginal(4)).toBe(5) // the end skips the stripped mark
  })

  it('folds widths: fullwidth ASCII, ideographic space, halfwidth katakana', () => {
    const on = { ignoresDiacritics: false, ignoresWidth: true, ignoresCase: false }
    expect(foldForSearch('ａｂｃ', on).folded).toBe('abc')
    expect(foldForSearch('　', on).folded).toBe(' ')
    expect(foldForSearch('ｱ', on).folded).toBe('ア')

    // ﾊ + ﾟ compose to a single パ spanning both original units
    const kana = foldForSearch('ﾊﾟ', on)
    expect(kana.folded).toBe('パ')
    expect(kana.toOriginal(0)).toBe(0)
    expect(kana.toOriginal(1)).toBe(2)
  })
})

describe('textual search', () => {
  it('finds literal occurrences case-sensitively by default', () => {
    const find = new TextFind('cat CAT Cat cat', 'cat', opts())
    expect(ranges(find.findAll())).toEqual([[0, 3], [12, 15]])
  })

  it('reports groups[0] as the whole match', () => {
    const match = new TextFind('a cat', 'cat', opts()).findAll()[0]
    expect(match).toBeDefined()
    expect(match?.groups).toEqual([{ from: 2, to: 5 }])
  })

  it('ignores case', () => {
    const find = new TextFind('cat CAT Cat', 'cat', opts({ ignoresCase: true }))
    expect(ranges(find.findAll())).toEqual([[0, 3], [4, 7], [8, 11]])
  })

  it('handles the İ case-fold expansion (matches map to original offsets)', () => {
    const text = 'İstanbul i̇stanbul'
    const find = new TextFind(text, 'İstanbul', opts({ ignoresCase: true }))
    expect(ranges(find.findAll())).toEqual([[0, 8], [9, 18]])

    // replaceAll must cover the decomposed grapheme entirely
    const { changes, count } = find.replaceAll('X')
    expect(count).toBe(2)
    expect(applyChanges(text, changes)).toBe('X X')
  })

  it('does not match the bare i inside İ’s case fold', () => {
    const find = new TextFind('İ', 'i', opts({ ignoresCase: true }))
    expect(find.findAll()).toEqual([])
  })

  it('handles ß / ẞ (simple case folding, not full folding)', () => {
    expect(ranges(new TextFind('STRAẞE', 'straße', opts({ ignoresCase: true })).findAll()))
      .toEqual([[0, 6]])
    // deviation from ICU full case folding: ß does not equal ss
    expect(new TextFind('straße', 'strasse', opts({ ignoresCase: true })).findAll()).toEqual([])
  })

  it('ignores diacritics in both needle and text', () => {
    const on = opts({ ignoresDiacritics: true })
    const text = 'café café'
    expect(ranges(new TextFind(text, 'cafe', on).findAll())).toEqual([[0, 4], [5, 10]])
    expect(ranges(new TextFind('cafe', 'café', on).findAll())).toEqual([[0, 4]])
  })

  it('never leaves a dangling combining mark after replacement', () => {
    const text = 'café café'
    const find = new TextFind(text, 'cafe', opts({ ignoresDiacritics: true }))
    const { changes, count } = find.replaceAll('tea')
    expect(count).toBe(2)
    expect(applyChanges(text, changes)).toBe('tea tea')
  })

  it('ignores width', () => {
    const on = opts({ ignoresWidth: true })
    expect(ranges(new TextFind('ａｂｃ abc', 'abc', on).findAll())).toEqual([[0, 3], [4, 7]])
    expect(ranges(new TextFind('Ａ', 'A', on).findAll())).toEqual([[0, 1]])
    expect(new TextFind('Ａ', 'a', on).findAll()).toEqual([]) // still case-sensitive
    expect(ranges(new TextFind('Ａ', 'a', opts({ ignoresWidth: true, ignoresCase: true })).findAll()))
      .toEqual([[0, 1]])
  })

  it('matches halfwidth and fullwidth katakana with voicing marks', () => {
    const on = opts({ ignoresWidth: true })
    expect(ranges(new TextFind('ﾊﾟﾋﾟ', 'パ', on).findAll())).toEqual([[0, 2]])
    expect(ranges(new TextFind('ﾊﾟﾋﾟ', 'ピ', on).findAll())).toEqual([[2, 4]])
    expect(ranges(new TextFind('パ', 'ﾊﾟ', on).findAll())).toEqual([[0, 1]])
  })

  it('matches full words only', () => {
    const on = opts({ matchesFullWord: true })
    expect(ranges(new TextFind('foobar foo barfoo', 'foo', on).findAll())).toEqual([[7, 10]])
    expect(ranges(new TextFind('(foo)', 'foo', on).findAll())).toEqual([[1, 4]])
    // rejected matches advance past their end, as in CotEditor
    expect(ranges(new TextFind('foofoo foo', 'foo', on).findAll())).toEqual([[7, 10]])
  })

  it('combines full word with case-insensitivity', () => {
    const on = opts({ matchesFullWord: true, ignoresCase: true })
    expect(ranges(new TextFind('Foo foobar FOO', 'foo', on).findAll())).toEqual([[0, 3], [11, 14]])
  })

  it('returns no matches for an empty find string', () => {
    const find = new TextFind('abc', '', opts())
    expect(find.findAll()).toEqual([])
    expect(find.findNext(0, true)).toBeNull()
    expect(find.replaceAll('x')).toEqual({ changes: [], count: 0 })
  })
})

describe('scopes (find in selection)', () => {
  it('finds only inside the scopes', () => {
    const find = new TextFind('aaa aaa aaa', 'aaa', opts({ inSelection: true }), [
      { from: 4, to: 11 },
    ])
    expect(ranges(find.findAll())).toEqual([[4, 7], [8, 11]])
  })

  it('excludes matches straddling a scope edge', () => {
    const find = new TextFind('aaa aaa aaa', 'aaa', opts({ inSelection: true }), [
      { from: 2, to: 7 },
    ])
    expect(ranges(find.findAll())).toEqual([[4, 7]])
  })

  it('merges overlapping scope edges without duplicating matches', () => {
    const find = new TextFind('aaa aaa aaa', 'aaa', opts({ inSelection: true }), [
      { from: 0, to: 5 },
      { from: 3, to: 11 },
    ])
    expect(ranges(find.findAll())).toEqual([[0, 3], [4, 7], [8, 11]])
  })

  it('merges touching scopes so a match may span their shared edge', () => {
    const find = new TextFind('abcd', 'bc', opts({ inSelection: true }), [
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ])
    expect(ranges(find.findAll())).toEqual([[1, 3]])
  })

  it('returns nothing when all selection scopes are empty', () => {
    const find = new TextFind('aaa', 'a', opts({ inSelection: true }), [{ from: 1, to: 1 }])
    expect(find.findAll()).toEqual([])
  })

  it('ignores the scopes argument when not searching in selection', () => {
    const find = new TextFind('aaa', 'a', opts(), [{ from: 0, to: 1 }])
    expect(ranges(find.findAll())).toEqual([[0, 1], [1, 2], [2, 3]])
  })

  it('replaces only inside the scopes', () => {
    const text = 'aaa aaa'
    const find = new TextFind(text, 'aaa', opts({ inSelection: true }), [{ from: 4, to: 7 }])
    const { changes, count } = find.replaceAll('b')
    expect(count).toBe(1)
    expect(applyChanges(text, changes)).toBe('aaa b')
  })
})

describe('findNext', () => {
  const catFind = (over: Partial<FindOptions> = {}) =>
    new TextFind('cat dog cat', 'cat', opts(over))

  it('finds the next match forward', () => {
    const result = catFind().findNext(3, true)
    expect(result).toEqual({
      match: { from: 8, to: 11, groups: [{ from: 8, to: 11 }] },
      wrapped: false,
    })
  })

  it('wraps around forward when enabled', () => {
    expect(catFind().findNext(11, true)).toBeNull()
    const wrapped = catFind({ wraps: true }).findNext(11, true)
    expect(wrapped?.match.from).toBe(0)
    expect(wrapped?.wrapped).toBe(true)
  })

  it('finds the previous match backward', () => {
    const result = catFind().findNext(8, false)
    expect(result?.match.from).toBe(0)
    expect(result?.wrapped).toBe(false)
  })

  it('wraps around backward when enabled', () => {
    expect(catFind().findNext(2, false)).toBeNull()
    const wrapped = catFind({ wraps: true }).findNext(2, false)
    expect(wrapped?.match.from).toBe(8)
    expect(wrapped?.wrapped).toBe(true)
  })

  it('wraps back to the single match itself', () => {
    const find = new TextFind('cat', 'cat', opts({ wraps: true }))
    expect(find.findNext(3, true)).toEqual({
      match: { from: 0, to: 3, groups: [{ from: 0, to: 3 }] },
      wrapped: true,
    })
  })

  it('returns the first/last match when searching in selection', () => {
    const find = new TextFind('a a a', 'a', opts({ inSelection: true }), [{ from: 2, to: 5 }])
    expect(find.findNext(5, true)?.match.from).toBe(2)
    expect(find.findNext(0, false)?.match.from).toBe(4)
  })

  it('returns null when there is no match at all', () => {
    expect(new TextFind('abc', 'z', opts({ wraps: true })).findNext(0, true)).toBeNull()
  })

  it('skips a zero-length match at the start index unless includingCurrent', () => {
    const find = new TextFind('bb', 'a*', opts({ usesRegex: true }))
    expect(ranges(find.findAll())).toEqual([[0, 0], [1, 1], [2, 2]])
    expect(find.findNext(1, true, true)?.match.from).toBe(1)
    expect(find.findNext(1, true, false)?.match.from).toBe(2)
    expect(find.findNext(1, false)?.match.to).toBe(0)
  })
})

describe('regular expression search', () => {
  it('reports capture group ranges (null for non-participating groups)', () => {
    const find = new TextFind('John Smith', '(\\w+) (\\w+)', opts({ usesRegex: true }))
    const matches = find.findAll()
    expect(matches).toHaveLength(1)
    expect(matches[0]?.groups).toEqual([
      { from: 0, to: 10 },
      { from: 0, to: 4 },
      { from: 5, to: 10 },
    ])

    const alt = new TextFind('b', '(a)|(b)', opts({ usesRegex: true })).findAll()
    expect(alt[0]?.groups).toEqual([{ from: 0, to: 1 }, null, { from: 0, to: 1 }])
  })

  it('substitutes $0..$9 and $$ in the replacement template', () => {
    const find = new TextFind('John Smith', '(\\w+) (\\w+)', opts({ usesRegex: true }))
    const match = find.findAll()[0] as FindMatch
    expect(find.replacementText(match, '$2, $1')).toBe('Smith, John')
    expect(find.replacementText(match, '$0!')).toBe('John Smith!')
    expect(find.replacementText(match, '$$1')).toBe('$1')
    expect(find.replacementText(match, '$9')).toBe('$9') // beyond the pattern's groups
    expect(find.replacementText(match, 'x$')).toBe('x$')

    const alt = new TextFind('b', '(a)|(b)', opts({ usesRegex: true }))
    const altMatch = alt.findAll()[0] as FindMatch
    expect(alt.replacementText(altMatch, '[$1][$2]')).toBe('[][b]') // null group -> empty
  })

  it('unescapes the template before substitution when the option is set', () => {
    const on = new TextFind('John Smith', '(\\w+) (\\w+)', opts({
      usesRegex: true, unescapesReplacement: true,
    }))
    const match = on.findAll()[0] as FindMatch
    expect(on.replacementText(match, '$1\\n$2')).toBe('John\nSmith')
    expect(on.replacementText(match, '$1\\t')).toBe('John\t')

    const off = new TextFind('John Smith', '(\\w+) (\\w+)', opts({ usesRegex: true }))
    expect(off.replacementText(match, '$1\\n')).toBe('John\\n')
  })

  it('uses the template verbatim in textual mode', () => {
    const find = new TextFind('cat', 'cat', opts())
    const match = find.findAll()[0] as FindMatch
    expect(find.replacementText(match, '$1\\n')).toBe('$1\\n')

    const unescaping = new TextFind('cat', 'cat', opts({ unescapesReplacement: true }))
    expect(unescaping.replacementText(match, 'a\\tb')).toBe('a\tb')
  })

  it('replaces all with per-match group substitution', () => {
    const text = 'a1 b2'
    const find = new TextFind(text, '([a-z])(\\d)', opts({ usesRegex: true }))
    const { changes, count } = find.replaceAll('$2$1')
    expect(count).toBe(2)
    expect(applyChanges(text, changes)).toBe('1a 2b')
  })

  it('guards zero-length matches (a*) without hanging', () => {
    const text = 'abcaa'
    const find = new TextFind(text, 'a*', opts({ usesRegex: true }))
    expect(ranges(find.findAll())).toEqual([[0, 1], [1, 1], [2, 2], [3, 5], [5, 5]])
    const { changes, count } = find.replaceAll('-')
    expect(count).toBe(5)
    expect(applyChanges(text, changes)).toBe(text.replace(/a*/g, '-'))
  })

  it('honors dotMatchesLineSeparators', () => {
    expect(new TextFind('a\nc', 'a.c', opts({ usesRegex: true })).findAll()).toEqual([])
    expect(ranges(new TextFind('a\nc', 'a.c', opts({
      usesRegex: true, dotMatchesLineSeparators: true,
    })).findAll())).toEqual([[0, 3]])
  })

  it('honors anchorsMatchLines', () => {
    expect(new TextFind('a\nc', '^c', opts({ usesRegex: true })).findAll()).toEqual([])
    expect(ranges(new TextFind('a\nc', '^c', opts({
      usesRegex: true, anchorsMatchLines: true,
    })).findAll())).toEqual([[2, 3]])
  })

  it('ignores case in regex mode', () => {
    expect(ranges(new TextFind('Cat cat', 'cat', opts({
      usesRegex: true, ignoresCase: true,
    })).findAll())).toEqual([[0, 3], [4, 7]])
  })

  it('filters matches to the scopes but keeps transparent bounds for lookarounds', () => {
    // whole-text matching: 34 straddles the scope edge and is excluded entirely
    const scoped = new TextFind('12 34 56', '\\d+', opts({
      usesRegex: true, inSelection: true,
    }), [{ from: 4, to: 8 }])
    expect(ranges(scoped.findAll())).toEqual([[6, 8]])

    // the lookbehind sees the x before the scope start
    const lookbehind = new TextFind('xy xy', '(?<=x)y', opts({
      usesRegex: true, inSelection: true,
    }), [{ from: 1, to: 5 }])
    expect(ranges(lookbehind.findAll())).toEqual([[1, 2], [4, 5]])
  })

  it('does not apply matchesFullWord in regex mode (textual-only, as in CotEditor)', () => {
    expect(ranges(new TextFind('foobar', 'foo', opts({
      usesRegex: true, matchesFullWord: true,
    })).findAll())).toEqual([[0, 3]])
  })

  it('throws RegexCompileError for an invalid pattern', () => {
    expect(() => new TextFind('x', '(', opts({ usesRegex: true }))).toThrow(RegexCompileError)
  })
})

describe('replaceAll (textual)', () => {
  it('replaces every occurrence and counts them', () => {
    const text = 'cat CAT Cat'
    const find = new TextFind(text, 'cat', opts({ ignoresCase: true }))
    const { changes, count } = find.replaceAll('dog')
    expect(count).toBe(3)
    expect(applyChanges(text, changes)).toBe('dog dog dog')
    expect(changes).toEqual([
      { from: 0, to: 3, insert: 'dog' },
      { from: 4, to: 7, insert: 'dog' },
      { from: 8, to: 11, insert: 'dog' },
    ])
  })

  it('unescapes the textual replacement when the option is set', () => {
    const find = new TextFind('a', 'a', opts({ unescapesReplacement: true }))
    const { changes } = find.replaceAll('\\t')
    expect(changes).toEqual([{ from: 0, to: 1, insert: '\t' }])
  })
})

describe('unescapeReplacement', () => {
  it('resolves the supported escapes', () => {
    expect(unescapeReplacement('a\\tb\\n\\r')).toBe('a\tb\n\r')
    expect(unescapeReplacement('\\0\\"\\\'')).toBe('\0"\'')
  })

  it('consumes backslashes sequentially', () => {
    expect(unescapeReplacement('a\\\\tb')).toBe('a\\tb') // \\ then a plain t
  })

  it('keeps unknown escapes verbatim', () => {
    expect(unescapeReplacement('\\q')).toBe('\\q')
  })
})
