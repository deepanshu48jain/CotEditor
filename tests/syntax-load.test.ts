import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSyntaxPackage, type SyntaxPackageFiles } from '@shared/syntax/load'
import { parseOutlineKind } from '@shared/syntax/model'

const syntaxesDir = join(__dirname, '..', 'resources', 'syntaxes')

function readPackage(name: string): SyntaxPackageFiles {
  const dir = join(syntaxesDir, `${name}.cotsyntax`)
  const readOptional = (...parts: string[]): string | undefined => {
    const path = join(dir, ...parts)
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
  }
  const info = readOptional('Info.json')
  if (info === undefined) throw new Error(`missing Info.json for ${name}`)
  return {
    info,
    edit: readOptional('Edit.json'),
    completion: readOptional('Completion.json'),
    highlights: readOptional('Regex', 'Highlights.json'),
    outlines: readOptional('Regex', 'Outlines.json'),
  }
}

describe('parseSyntaxPackage: Diff (no Edit/Completion, code kind)', () => {
  const syntax = parseSyntaxPackage('Diff', readPackage('Diff'))

  it('carries name and kind from Info.json', () => {
    expect(syntax.name).toBe('Diff')
    expect(syntax.kind).toBe('code')
  })

  it('reads the fileMap extensions and defaults the other maps to empty arrays', () => {
    expect(syntax.extensions).toEqual(['diff', 'patch', 'dif'])
    expect(syntax.filenames).toEqual([])
    expect(syntax.interpreters).toEqual([])
  })

  it('defaults comment/delimiters/completions to empty when Edit and Completion are absent', () => {
    expect(syntax.comment).toEqual({ inlines: [], blocks: [] })
    expect(syntax.stringDelimiters).toEqual([])
    expect(syntax.characterDelimiters).toEqual([])
    expect(syntax.completions).toEqual([])
  })

  it('normalizes highlight rules keyed by term type', () => {
    expect(Object.keys(syntax.highlights).sort()).toEqual(
      ['characters', 'commands', 'keywords', 'numbers', 'values'].sort(),
    )
    const numbers = syntax.highlights.numbers ?? []
    expect(numbers[0]).toEqual({ begin: '^@@ ', end: ' @@', regularExpression: true })
    const keywords = syntax.highlights.keywords ?? []
    expect(keywords[0]).toEqual({ begin: '^-.*', regularExpression: true })
    // an end-less rule carries no `end` key
    expect(keywords[0]).not.toHaveProperty('end')
  })

  it('normalizes outlines and drops the description field', () => {
    expect(syntax.outlines).toHaveLength(3)
    expect(syntax.outlines[0]).toEqual({
      pattern: '(.+)(?=\\R\\=+[\\t ]*$)',
      template: '',
    })
    for (const outline of syntax.outlines) {
      expect(outline).not.toHaveProperty('description')
    }
  })
})

describe('parseSyntaxPackage: Ruby (Edit + Completion + Highlights + Outlines)', () => {
  const syntax = parseSyntaxPackage('Ruby', readPackage('Ruby'))

  it('reads the full fileMap', () => {
    expect(syntax.extensions).toEqual(['rb', 'erb'])
    expect(syntax.filenames).toEqual(['Gemfile'])
    expect(syntax.interpreters).toEqual(['ruby'])
  })

  it('normalizes comment delimiters from Edit.json', () => {
    expect(syntax.comment.inlines).toEqual([{ begin: '#' }])
    expect(syntax.comment.blocks).toEqual([{ begin: '=begin', end: '=end' }])
  })

  it('normalizes string delimiters including the single-char escape', () => {
    expect(syntax.stringDelimiters).toEqual([
      { begin: '"', end: '"', escapeCharacter: '\\' },
      { begin: "'", end: "'", escapeCharacter: '\\' },
      { begin: '`', end: '`', escapeCharacter: '\\' },
    ])
    expect(syntax.characterDelimiters).toEqual([])
  })

  it('reads completion words from the [{ text, type }] form as plain strings', () => {
    expect(syntax.completions.length).toBeGreaterThan(0)
    expect(syntax.completions.every((word) => typeof word === 'string')).toBe(true)
    expect(syntax.completions).toContain('$!')
  })
})

describe('parseSyntaxPackage: pure input and defaults', () => {
  it('defaults kind to general and every list to empty for a minimal Info.json', () => {
    const syntax = parseSyntaxPackage('Minimal', { info: '{}' })
    expect(syntax).toEqual({
      name: 'Minimal',
      kind: 'general',
      extensions: [],
      filenames: [],
      interpreters: [],
      highlights: {},
      outlines: [],
      comment: { inlines: [], blocks: [] },
      stringDelimiters: [],
      characterDelimiters: [],
      completions: [],
    })
  })

  it('accepts the plain-string form of Completion.json', () => {
    const syntax = parseSyntaxPackage('Words', {
      info: '{"kind":"code"}',
      completion: '["alpha","beta","gamma"]',
    })
    expect(syntax.completions).toEqual(['alpha', 'beta', 'gamma'])
  })

  it('decodes heading levels into kind + headingLevel', () => {
    const syntax = parseSyntaxPackage('Doc', {
      info: '{}',
      outlines: JSON.stringify([
        { pattern: '^# (.+)', template: '$1', kind: 'heading.1' },
        { pattern: '^## (.+)', template: '$1', kind: 'heading' },
        { pattern: '^X', template: '', kind: 'function' },
      ]),
    })
    expect(syntax.outlines[0]).toEqual({
      pattern: '^# (.+)',
      template: '$1',
      kind: 'heading',
      headingLevel: 1,
    })
    expect(syntax.outlines[1]).toEqual({ pattern: '^## (.+)', template: '$1', kind: 'heading' })
    expect(syntax.outlines[2]).toEqual({ pattern: '^X', template: '', kind: 'function' })
  })
})

describe('parseOutlineKind', () => {
  it('decodes base kinds', () => {
    expect(parseOutlineKind('container')).toEqual({ kind: 'container' })
    expect(parseOutlineKind('separator')).toEqual({ kind: 'separator' })
    expect(parseOutlineKind('heading')).toEqual({ kind: 'heading' })
  })

  it('decodes heading levels in range', () => {
    expect(parseOutlineKind('heading.1')).toEqual({ kind: 'heading', headingLevel: 1 })
    expect(parseOutlineKind('heading.7')).toEqual({ kind: 'heading', headingLevel: 7 })
  })

  it('rejects out-of-range or non-numeric heading levels', () => {
    expect(parseOutlineKind('heading.0')).toEqual({})
    expect(parseOutlineKind('heading.8')).toEqual({})
    expect(parseOutlineKind('heading.x')).toEqual({})
    expect(parseOutlineKind('heading.')).toEqual({})
  })

  it('ignores a suffix on non-heading kinds', () => {
    expect(parseOutlineKind('mark.foo')).toEqual({ kind: 'mark' })
  })

  it('returns empty for unknown or missing input', () => {
    expect(parseOutlineKind(undefined)).toEqual({})
    expect(parseOutlineKind('')).toEqual({})
    expect(parseOutlineKind('bogus')).toEqual({})
  })
})
