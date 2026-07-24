import { describe, expect, it } from 'vitest'
import {
  applyMultipleReplace,
  defaultMultipleReplaceSettings,
  emptyMultipleReplaceDefinition,
  findAllMultipleReplace,
  MultipleReplaceParseError,
  parseMultipleReplace,
  parseMultipleReplaceImport,
  serializeMultipleReplace,
  serializeMultipleReplaceTsv,
  validateMultipleReplace,
  type MultipleReplaceDefinition,
  type Replacement,
} from '@shared/find/multipleReplace'

/** hand-written `.cotrpl` fixture matching the upstream Codable output exactly */
const FIXTURE = `{
  "replacements": [
    {
      "findString": "cat",
      "replacementString": "dog"
    },
    {
      "findString": "dog(s?)",
      "replacementString": "wolf$1",
      "usesRegularExpression": true,
      "description": "regexify"
    },
    {
      "findString": "WOLF",
      "replacementString": "fox",
      "ignoresCase": true,
      "isEnabled": false
    }
  ],
  "settings": {
    "textualOptions": 0,
    "regexOptions": 16,
    "matchesFullWord": false,
    "unescapesReplacementString": true
  }
}`

function definition(
  replacements: Replacement[],
  settings = defaultMultipleReplaceSettings(),
): MultipleReplaceDefinition {
  return { replacements, settings }
}

describe('cotrpl codec', () => {
  it('parses the fixture', () => {
    const def = parseMultipleReplace(FIXTURE)
    expect(def.replacements).toHaveLength(3)
    expect(def.replacements[0]).toEqual({
      findString: 'cat',
      replacementString: 'dog',
      usesRegularExpression: false,
      ignoresCase: false,
      isEnabled: true,
    })
    expect(def.replacements[1]).toEqual({
      findString: 'dog(s?)',
      replacementString: 'wolf$1',
      usesRegularExpression: true,
      ignoresCase: false,
      isEnabled: true,
      description: 'regexify',
    })
    expect(def.replacements[2]).toEqual({
      findString: 'WOLF',
      replacementString: 'fox',
      usesRegularExpression: false,
      ignoresCase: true,
      isEnabled: false,
    })
    expect(def.settings).toEqual({
      textualOptions: 0,
      regexOptions: 16,
      matchesFullWord: false,
      unescapesReplacementString: true,
    })
  })

  it('round-trips the fixture byte-for-key', () => {
    const def = parseMultipleReplace(FIXTURE)
    const reserialized = serializeMultipleReplace(def)
    expect(JSON.parse(reserialized)).toEqual(JSON.parse(FIXTURE))
    // and the round-trip is stable
    expect(serializeMultipleReplace(parseMultipleReplace(reserialized))).toBe(reserialized)
  })

  it('omits rule flags at their defaults, like the upstream encoder', () => {
    const json = serializeMultipleReplace(
      definition([{ findString: 'foo', replacementString: 'bar', isEnabled: true }]),
    )
    const rule = (JSON.parse(json) as { replacements: Record<string, unknown>[] })
      .replacements[0] as Record<string, unknown>
    // upstream `replacementEncodingDefaults`: only the two strings survive
    expect(Object.keys(rule).sort()).toEqual(['findString', 'replacementString'])
  })

  it('writes isEnabled only when false and the flags only when true', () => {
    const json = serializeMultipleReplace(
      definition([
        {
          findString: 'foo',
          replacementString: 'bar',
          usesRegularExpression: true,
          ignoresCase: true,
          isEnabled: false,
          description: 'desc',
        },
      ]),
    )
    const rule = (JSON.parse(json) as { replacements: Record<string, unknown>[] })
      .replacements[0] as Record<string, unknown>
    expect(rule).toEqual({
      findString: 'foo',
      replacementString: 'bar',
      usesRegularExpression: true,
      ignoresCase: true,
      isEnabled: false,
      description: 'desc',
    })
  })

  it('always writes all four settings keys (raw bitmask passthrough)', () => {
    const json = serializeMultipleReplace({
      replacements: [],
      settings: { textualOptions: 129, regexOptions: 17, matchesFullWord: true },
    })
    const settings = (JSON.parse(json) as { settings: Record<string, unknown> }).settings
    expect(settings).toEqual({
      textualOptions: 129,
      regexOptions: 17,
      matchesFullWord: true,
      unescapesReplacementString: true, // model default when unset
    })
  })

  it('applies the upstream decoding defaults', () => {
    const def = parseMultipleReplace(`{
      "replacements": [{ "findString": "foo", "replacementString": "bar" }],
      "settings": { "textualOptions": 0, "regexOptions": 0 }
    }`)
    expect(def.replacements[0]?.usesRegularExpression).toBe(false)
    expect(def.replacements[0]?.ignoresCase).toBe(false)
    expect(def.replacements[0]?.isEnabled).toBe(true)
    expect(def.replacements[0]?.description).toBeUndefined()
    expect(def.settings.matchesFullWord).toBe(false)
    // Swift: decodeIfPresent ?? false
    expect(def.settings.unescapesReplacementString).toBe(false)
  })

  it('rejects structurally invalid JSON', () => {
    expect(() => parseMultipleReplace('not json')).toThrow(MultipleReplaceParseError)
    expect(() => parseMultipleReplace('{}')).toThrow(MultipleReplaceParseError)
    expect(() => parseMultipleReplace('{ "replacements": [], "settings": {} }')).toThrow(
      MultipleReplaceParseError,
    )
    expect(() =>
      parseMultipleReplace(
        '{ "replacements": [{ "findString": 1, "replacementString": "x" }], "settings": { "textualOptions": 0, "regexOptions": 0 } }',
      ),
    ).toThrow(MultipleReplaceParseError)
  })
})

describe('multiple-replace import', () => {
  it('imports a complete .cotrpl JSON definition without changing its settings', () => {
    const imported = parseMultipleReplaceImport(FIXTURE)
    expect(imported.format).toBe('definition')
    expect(imported.definition).toEqual(parseMultipleReplace(FIXTURE))
  })

  it('imports a JSON array of rules with the default shared settings', () => {
    const imported = parseMultipleReplaceImport(
      '[{"findString":"cat","replacementString":"dog","ignoresCase":true}]',
    )
    expect(imported.format).toBe('rules-json')
    expect(imported.definition).toEqual(
      definition([{ findString: 'cat', replacementString: 'dog', ignoresCase: true, usesRegularExpression: false, isEnabled: true }]),
    )
  })

  it('imports a JSON replacement wrapper without requiring saved-definition settings', () => {
    const imported = parseMultipleReplaceImport(
      '{"replacements":[{"findString":"one","replacementString":"two"}]}',
    )
    expect(imported.format).toBe('rules-json')
    expect(imported.definition.replacements).toEqual([
      { findString: 'one', replacementString: 'two', usesRegularExpression: false, ignoresCase: false, isEnabled: true },
    ])
  })

  it('imports BOM-prefixed CRLF TSV, skips a conventional header, and keeps empty replacement cells', () => {
    const imported = parseMultipleReplaceImport(
      '\uFEFFFind String\tReplacement String\r\ncat\tdog\r\nremove\t\r\n\r\n',
    )
    expect(imported.format).toBe('tsv')
    expect(imported.definition.replacements).toEqual([
      { findString: 'cat', replacementString: 'dog', isEnabled: true },
      { findString: 'remove', replacementString: '', isEnabled: true },
    ])
  })

  it('skips the header even when blank lines precede it', () => {
    const imported = parseMultipleReplaceImport('\n\nFind String\tReplacement String\ncat\tdog\n')
    expect(imported.definition.replacements).toEqual([
      { findString: 'cat', replacementString: 'dog', isEnabled: true },
    ])
  })

  it('keeps a header-looking row that appears after data has started', () => {
    const imported = parseMultipleReplaceImport('cat\tdog\nFind String\tReplacement String\n')
    expect(imported.definition.replacements).toEqual([
      { findString: 'cat', replacementString: 'dog', isEnabled: true },
      { findString: 'Find String', replacementString: 'Replacement String', isEnabled: true },
    ])
  })

  it('rejects malformed JSON and TSV rows rather than dropping data', () => {
    expect(() => parseMultipleReplaceImport('[{')).toThrow(/not valid JSON/i)
    expect(() => parseMultipleReplaceImport('find\treplace\textra')).toThrow(/row 1/i)
    expect(() => parseMultipleReplaceImport('find only')).toThrow(/row 1/i)
  })
})

describe('multiple-replace TSV export', () => {
  it('serializes rules as headerless find\\treplace rows in import column order', () => {
    const { tsv, exported, skipped } = serializeMultipleReplaceTsv(
      definition([
        { findString: 'cat', replacementString: 'dog' },
        { findString: 'remove', replacementString: '' },
      ]),
    )
    expect(tsv).toBe('cat\tdog\nremove\t')
    expect(exported).toBe(2)
    expect(skipped).toBe(0)
  })

  it('round-trips export -> parseMultipleReplaceImport (rules become enabled rows)', () => {
    const def = definition([
      { findString: 'cat', replacementString: 'dog', usesRegularExpression: true },
      { findString: 'foo', replacementString: 'bar', isEnabled: false },
    ])
    const { tsv } = serializeMultipleReplaceTsv(def)
    const imported = parseMultipleReplaceImport(tsv)
    expect(imported.format).toBe('tsv')
    // the two-column format is lossy: only the strings survive, all enabled
    expect(imported.definition.replacements).toEqual([
      { findString: 'cat', replacementString: 'dog', isEnabled: true },
      { findString: 'foo', replacementString: 'bar', isEnabled: true },
    ])
  })

  it('skips rows whose strings hold a tab or newline and counts them as a warning', () => {
    const { tsv, exported, skipped } = serializeMultipleReplaceTsv(
      definition([
        { findString: 'ok', replacementString: 'fine' },
        { findString: 'has\ttab', replacementString: 'x' },
        { findString: 'y', replacementString: 'has\nnewline' },
        { findString: 'z', replacementString: 'has\r' },
      ]),
    )
    expect(exported).toBe(1)
    expect(skipped).toBe(3)
    expect(tsv).toBe('ok\tfine')
    // what survives still round-trips cleanly
    expect(parseMultipleReplaceImport(tsv).definition.replacements).toEqual([
      { findString: 'ok', replacementString: 'fine', isEnabled: true },
    ])
  })

  it('exports an empty definition to an empty string with zero counts', () => {
    expect(serializeMultipleReplaceTsv(emptyMultipleReplaceDefinition())).toEqual({
      tsv: '',
      exported: 0,
      skipped: 0,
    })
  })
})

describe('applyMultipleReplace', () => {
  it('applies rules sequentially: rule 2 sees the output of rule 1', () => {
    const def = definition([
      { findString: 'cat', replacementString: 'dog' },
      { findString: 'dog', replacementString: 'wolf' },
    ])
    const result = applyMultipleReplace('cat dog', def)
    // "cat" -> "dog" first, then BOTH dogs -> wolf
    expect(result.text).toBe('wolf wolf')
    expect(result.perRule).toEqual([1, 2])
    expect(result.count).toBe(3)
  })

  it('replaces the whole fixture pipeline over the intermediate text', () => {
    const def = parseMultipleReplace(FIXTURE)
    const result = applyMultipleReplace('cats and dogs and a cat', def)
    // rule 1: cat->dog (textual, also inside "cats")
    //   -> 'dogs and dogs and a dog'
    // rule 2: dog(s?)->wolf$1 (regex) -> 'wolfs and wolfs and a wolf'
    // rule 3 (WOLF->fox) is disabled
    expect(result.text).toBe('wolfs and wolfs and a wolf')
    expect(result.perRule).toEqual([2, 3, 0])
    expect(result.count).toBe(5)
  })

  it('skips disabled rules', () => {
    const def = definition([
      { findString: 'a', replacementString: 'b', isEnabled: false },
      { findString: 'aa', replacementString: 'c' },
    ])
    const result = applyMultipleReplace('aa', def)
    expect(result.text).toBe('c')
    expect(result.perRule).toEqual([0, 1])
    expect(result.count).toBe(1)
  })

  it('skips invalid regex rules silently and keeps applying the rest', () => {
    const def = definition([
      { findString: '[', replacementString: 'x', usesRegularExpression: true },
      { findString: 'b', replacementString: 'y' },
    ])
    const result = applyMultipleReplace('ab[', def)
    expect(result.text).toBe('ay[')
    expect(result.perRule).toEqual([0, 1])
    expect(result.count).toBe(1)
  })

  it('skips rules with an empty find string', () => {
    const def = definition([{ findString: '', replacementString: 'x' }])
    const result = applyMultipleReplace('abc', def)
    expect(result.text).toBe('abc')
    expect(result.perRule).toEqual([0])
    expect(result.count).toBe(0)
  })

  it('honors per-rule ignoresCase in textual mode', () => {
    const def = definition([{ findString: 'WOLF', replacementString: 'fox', ignoresCase: true }])
    const result = applyMultipleReplace('wolf Wolf WOLF', def)
    expect(result.text).toBe('fox fox fox')
    expect(result.count).toBe(3)
  })

  it('anchors match lines by default in regex mode (regexOptions 16)', () => {
    const def = definition([
      { findString: '^b', replacementString: 'X', usesRegularExpression: true },
    ])
    expect(def.settings.regexOptions).toBe(16)
    const result = applyMultipleReplace('b\nb\nab', def)
    expect(result.text).toBe('X\nX\nab')
    expect(result.count).toBe(2)
  })

  it('unescapes the replacement template when the setting is on', () => {
    const on = definition([{ findString: '-', replacementString: '\\n' }])
    expect(on.settings.unescapesReplacementString).toBe(true)
    expect(applyMultipleReplace('a-b', on).text).toBe('a\nb')

    const off = definition([{ findString: '-', replacementString: '\\n' }], {
      ...defaultMultipleReplaceSettings(),
      unescapesReplacementString: false,
    })
    expect(applyMultipleReplace('a-b', off).text).toBe('a\\nb')
  })

  it('honors matchesFullWord from the settings in textual mode', () => {
    const def = definition([{ findString: 'cat', replacementString: 'dog' }], {
      ...defaultMultipleReplaceSettings(),
      matchesFullWord: true,
    })
    const result = applyMultipleReplace('cat cats concat', def)
    expect(result.text).toBe('dog cats concat')
    expect(result.count).toBe(1)
  })

  it('substitutes capture groups in regex replacements', () => {
    const def = definition([
      { findString: '(\\w+)@(\\w+)', replacementString: '$2 at $1', usesRegularExpression: true },
    ])
    expect(applyMultipleReplace('user@host', def).text).toBe('host at user')
  })

  it('does nothing for an empty definition', () => {
    const result = applyMultipleReplace('abc', emptyMultipleReplaceDefinition())
    expect(result).toEqual({ text: 'abc', count: 0, perRule: [] })
  })
})

describe('findAllMultipleReplace', () => {
  it('finds every enabled rule over the ORIGINAL text', () => {
    const def = definition([
      { findString: 'cat', replacementString: 'dog' },
      { findString: 'dog', replacementString: 'wolf' },
      { findString: 'x', replacementString: 'y', isEnabled: false },
    ])
    const result = findAllMultipleReplace('cat dog x', def)
    // unlike apply, rule 2 does NOT see rule 1's output: one match each
    expect(result.perRule).toEqual([1, 1, 0])
    expect(result.ranges).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 7 },
    ])
  })

  it('skips invalid regex rules', () => {
    const def = definition([
      { findString: '(', replacementString: 'x', usesRegularExpression: true },
    ])
    expect(findAllMultipleReplace('(', def)).toEqual({ ranges: [], perRule: [0] })
  })
})

describe('validateMultipleReplace', () => {
  it('reports per-rule errors and null for valid rules', () => {
    const def = definition([
      { findString: 'ok', replacementString: 'x' },
      { findString: '', replacementString: 'x' },
      { findString: '[', replacementString: 'x', usesRegularExpression: true },
      { findString: '[', replacementString: 'x' }, // textual: "[" is fine
      { findString: '\\d+', replacementString: 'x', usesRegularExpression: true },
    ])
    const errors = validateMultipleReplace(def)
    expect(errors).toHaveLength(5)
    expect(errors[0]).toBeNull()
    expect(errors[1]).toBe('Empty find string')
    expect(errors[2]).toMatch(/invalid regular expression/i)
    expect(errors[3]).toBeNull()
    expect(errors[4]).toBeNull()
  })
})
