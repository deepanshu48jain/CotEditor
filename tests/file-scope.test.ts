import { describe, expect, it } from 'vitest'
import {
  evaluateCondition,
  fileMatchesScope,
} from '../src/shared/find/fileScope'
import type {
  FileScope,
  FileScopeCondition,
  FileScopePredicate,
  FileScopeSubject,
  FileScopeTarget,
} from '../src/shared/find/fileScope'

function target(over: Partial<FileScopeTarget> = {}): FileScopeTarget {
  return {
    name: 'Readme.md',
    extension: 'md',
    relativePath: 'docs/Readme.md',
    ...over,
  }
}

function cond(
  subject: FileScopeSubject,
  predicate: FileScopePredicate,
  value: string,
): FileScopeCondition {
  return { subject, predicate, value }
}

function scope(matchAll: boolean, conditions: FileScopeCondition[]): FileScope {
  return { name: 'Scope', matchAll, conditions }
}

describe('evaluateCondition — subjects', () => {
  it('tests the file name', () => {
    expect(evaluateCondition(cond('fileName', 'is', 'Readme.md'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'is', 'Other.md'), target())).toBe(false)
  })

  it('tests the extension', () => {
    expect(evaluateCondition(cond('extension', 'is', 'md'), target())).toBe(true)
    expect(evaluateCondition(cond('extension', 'is', 'txt'), target())).toBe(false)
  })

  it('tests the relative path', () => {
    expect(evaluateCondition(cond('path', 'beginsWith', 'docs/'), target())).toBe(true)
    expect(evaluateCondition(cond('path', 'beginsWith', 'src/'), target())).toBe(false)
  })
})

describe('evaluateCondition — predicates', () => {
  it('is / isNot', () => {
    expect(evaluateCondition(cond('fileName', 'is', 'Readme.md'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'isNot', 'Readme.md'), target())).toBe(false)
    expect(evaluateCondition(cond('fileName', 'isNot', 'Other.md'), target())).toBe(true)
  })

  it('contains', () => {
    expect(evaluateCondition(cond('fileName', 'contains', 'adme'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'contains', 'zzz'), target())).toBe(false)
  })

  it('beginsWith / endsWith', () => {
    expect(evaluateCondition(cond('fileName', 'beginsWith', 'Read'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'beginsWith', 'me'), target())).toBe(false)
    expect(evaluateCondition(cond('fileName', 'endsWith', '.md'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'endsWith', '.txt'), target())).toBe(false)
  })

  it('matchesRegex', () => {
    expect(evaluateCondition(cond('fileName', 'matchesRegex', '^Read.+\\.md$'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'matchesRegex', '^\\d+$'), target())).toBe(false)
  })
})

describe('evaluateCondition — regex safety', () => {
  it('an invalid regex evaluates to false and never throws', () => {
    expect(() =>
      evaluateCondition(cond('fileName', 'matchesRegex', '('), target()),
    ).not.toThrow()
    expect(evaluateCondition(cond('fileName', 'matchesRegex', '('), target())).toBe(false)
    expect(evaluateCondition(cond('extension', 'matchesRegex', '[a-'), target())).toBe(false)
  })

  it('regex honors its own case sensitivity (not forced case-insensitive)', () => {
    // a lowercase pattern must NOT match the capitalized name (unlike the other predicates)
    expect(evaluateCondition(cond('fileName', 'matchesRegex', 'readme'), target())).toBe(false)
    expect(evaluateCondition(cond('fileName', 'matchesRegex', 'Readme'), target())).toBe(true)
  })
})

describe('evaluateCondition — extension dot normalization', () => {
  it('accepts the file extension with or without a leading dot', () => {
    expect(evaluateCondition(cond('extension', 'is', 'md'), target({ extension: '.md' }))).toBe(true)
    expect(evaluateCondition(cond('extension', 'is', 'md'), target({ extension: 'md' }))).toBe(true)
  })

  it('accepts the condition value with or without a leading dot', () => {
    expect(evaluateCondition(cond('extension', 'is', '.md'), target({ extension: 'md' }))).toBe(true)
    expect(evaluateCondition(cond('extension', 'is', '.md'), target({ extension: '.md' }))).toBe(true)
  })
})

describe('evaluateCondition — case-insensitivity (Windows)', () => {
  it('non-regex comparisons ignore case on both sides', () => {
    expect(evaluateCondition(cond('fileName', 'is', 'README.MD'), target())).toBe(true)
    expect(evaluateCondition(cond('extension', 'is', 'MD'), target())).toBe(true)
    expect(evaluateCondition(cond('fileName', 'contains', 'README'), target())).toBe(true)
    expect(evaluateCondition(cond('path', 'beginsWith', 'DOCS/'), target())).toBe(true)
  })
})

describe('evaluateCondition — path separators', () => {
  it('accepts either slash style in the target and the value', () => {
    expect(
      evaluateCondition(cond('path', 'beginsWith', 'docs/'), target({ relativePath: 'docs\\Readme.md' })),
    ).toBe(true)
    expect(
      evaluateCondition(cond('path', 'beginsWith', 'docs\\'), target({ relativePath: 'docs/Readme.md' })),
    ).toBe(true)
  })
})

describe('fileMatchesScope — matchAll vs any', () => {
  const passes = cond('extension', 'is', 'md')
  const fails = cond('fileName', 'is', 'nope.txt')

  it('matchAll = true requires every condition', () => {
    expect(fileMatchesScope(scope(true, [passes]), target())).toBe(true)
    expect(fileMatchesScope(scope(true, [passes, fails]), target())).toBe(false)
  })

  it('matchAll = false requires at least one', () => {
    expect(fileMatchesScope(scope(false, [fails, passes]), target())).toBe(true)
    expect(fileMatchesScope(scope(false, [fails]), target())).toBe(false)
  })
})

describe('fileMatchesScope — empty conditions', () => {
  it('matches every file regardless of matchAll', () => {
    expect(fileMatchesScope(scope(true, []), target())).toBe(true)
    expect(fileMatchesScope(scope(false, []), target())).toBe(true)
    expect(fileMatchesScope(scope(false, []), target({ name: 'anything.xyz' }))).toBe(true)
  })
})
