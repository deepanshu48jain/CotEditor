import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  compileICURegex,
  RegexCompileError,
  translateICURegex,
  translateWithFlags,
} from '@shared/syntax/regexTranslate'

/**
 * Patterns that no flag set can compile and that we knowingly tolerate. Kept
 * exported so callers can skip them explicitly. Empty means every bundled
 * pattern compiles — which is the CI gate below.
 */
export const REGEX_COMPILE_ALLOWLIST: readonly string[] = []

describe('translateICURegex — individual rules', () => {
  it('rewrites \\R to a Unicode line-break alternation', () => {
    const re = compileICURegex('a\\Rb', { anchorsMatchLines: true })
    expect(re.test('a\nb')).toBe(true)
    expect(re.test('a\r\nb')).toBe(true)
    expect(re.test('a b')).toBe(true)
    expect(re.test('axb')).toBe(false)
    // \r\n must be consumed as a single break, not two
    expect('a\r\nb'.replace(compileICURegex('\\R', { global: true }), '.')).toBe('a.b')
  })

  it('quantifies a translated \\R (\\R{2,}, \\R+, \\R?)', () => {
    expect(compileICURegex('\\R{2,}').test('\n\n')).toBe(true)
    expect(compileICURegex('\\R{2,}').test('\n')).toBe(false)
    expect(compileICURegex('x\\R+y').test('x\n\n\ny')).toBe(true)
  })

  it('rewrites \\h / \\H (horizontal whitespace)', () => {
    const h = compileICURegex('\\h')
    expect(h.test('\t')).toBe(true)
    expect(h.test(' ')).toBe(true)
    expect(h.test(' ')).toBe(true)
    expect(h.test('　')).toBe(true)
    expect(h.test('\n')).toBe(false)
    expect(h.test('x')).toBe(false)
    const H = compileICURegex('\\H')
    expect(H.test('x')).toBe(true)
    expect(H.test('\t')).toBe(false)
  })

  it('rewrites \\v / \\V (ICU vertical whitespace is a class, not U+000B only)', () => {
    const v = compileICURegex('\\v')
    expect(v.test('\n')).toBe(true)
    expect(v.test('')).toBe(true)
    expect(v.test('\f')).toBe(true)
    expect(v.test('\r')).toBe(true)
    expect(v.test(' ')).toBe(false)
    expect(v.test('\t')).toBe(false)
    expect(compileICURegex('\\V').test('x')).toBe(true)
    expect(compileICURegex('\\V').test('\n')).toBe(false)
  })

  it('rewrites POSIX classes inside a character class', () => {
    expect(compileICURegex('[[:alpha:]]').test('q')).toBe(true)
    expect(compileICURegex('[[:alpha:]]').test('7')).toBe(false)
    expect(compileICURegex('[[:digit:]]').test('7')).toBe(true)
    expect(compileICURegex('[[:digit:]]').test('q')).toBe(false)
    const alnum = compileICURegex('^[[:alnum:]_-]+$')
    expect(alnum.test('Ab9_-')).toBe(true)
    expect(alnum.test('Ab9 ')).toBe(false)
    expect(compileICURegex('[[:space:]]').test(' ')).toBe(true)
    expect(compileICURegex('[[:xdigit:]]').test('f')).toBe(true)
    expect(compileICURegex('[[:xdigit:]]').test('g')).toBe(false)
    // negated POSIX
    expect(compileICURegex('[[:^alpha:]]').test('7')).toBe(true)
    expect(compileICURegex('[[:^alpha:]]').test('q')).toBe(false)
    // POSIX mixed with other members and escapes, as the real data uses it
    const dtd = compileICURegex('[[:alnum:]_\\-.:]+')
    expect(dtd.test('ns:name-1.x')).toBe(true)
  })

  it('extracts leading inline flags (?i) (?s) (?m) (?is)', () => {
    expect(translateWithFlags('(?i)abc')).toEqual({ source: 'abc', inlineFlags: 'i' })
    expect(translateWithFlags('(?is)a.b').inlineFlags).toBe('is')
    expect(translateWithFlags('(?i)(?s)x').inlineFlags).toBe('is')
    // (?i) forces case-insensitivity even without an ignoreCase option
    expect(compileICURegex('(?i)ABC').test('abc')).toBe(true)
    // (?s) makes dot span line breaks
    expect(compileICURegex('(?s)a.b').test('a\nb')).toBe(true)
    expect(compileICURegex('a.b').test('a\nb')).toBe(false)
  })

  it('leaves scoped inline groups (?i:...) intact (V8 Pattern Modifiers)', () => {
    expect(translateICURegex('(?i:abc)def')).toContain('(?i:abc)')
    const re = compileICURegex('(?i:abc)def')
    expect(re.test('ABCdef')).toBe(true)
    expect(re.test('ABCDEF')).toBe(false)
  })

  it('emulates possessive quantifiers atomically (a*+ a++ a?+ a{n,}+)', () => {
    // compiles and matches the obvious cases
    expect(compileICURegex('a++b').test('aaab')).toBe(true)
    expect(compileICURegex('[0-9]*+\\.[0-9]++').test('12.34')).toBe(true)
    expect(compileICURegex('"[^"\\r\\n]++"').test('"hello"')).toBe(true)
    // atomicity: a++ consumes every 'a', so a trailing 'a' can never match
    expect(compileICURegex('a++a').test('aaaa')).toBe(false)
    // …whereas the ordinary greedy form does match
    expect(compileICURegex('a+a').test('aa')).toBe(true)
    // possessive on a {n,}+ backreference (reStructuredText outline shape)
    const rest = compileICURegex('([-=])\\1{2,}+')
    expect(rest.test('====')).toBe(true)
  })

  it('emulates atomic groups (?>...)', () => {
    expect(compileICURegex('\\s".*?"(?>:)').test(' "x":')).toBe(true)
    // atomic group refuses to give back, mirroring possessive behaviour
    expect(compileICURegex('(?>a+)a').test('aaaa')).toBe(false)
    expect(compileICURegex('(?>ab)c').test('abc')).toBe(true)
  })

  it('maps \\A -> ^ and \\z / \\Z -> $', () => {
    expect(translateICURegex('\\Aabc\\z')).toBe('^abc$')
    expect(translateICURegex('x\\Z')).toBe('x$')
    const re = compileICURegex('\\Aabc\\z', { anchorsMatchLines: true })
    expect(re.test('abc')).toBe(true)
    // \A inside a lookbehind, as Kotlin uses it
    expect(compileICURegex('(?<=\\s|\\A)@x', { anchorsMatchLines: true }).test('@x')).toBe(true)
  })

  it('rewrites \\X (grapheme cluster) and \\x{...} -> \\u{...}', () => {
    expect(translateICURegex('\\x{1F600}')).toBe('\\u{1F600}')
    expect(compileICURegex('\\x{1F600}').test('\u{1F600}')).toBe(true)
    // \X matches a base char plus its combining marks as one unit ('e' + U+0301)
    expect(compileICURegex('^\\X$').test('é')).toBe(true)
  })

  it('preserves lookbehind, named groups and backreferences untouched', () => {
    expect(translateICURegex('(?<=x)y')).toBe('(?<=x)y')
    expect(translateICURegex('(?<year>\\d{4})-\\k<year>')).toBe('(?<year>\\d{4})-\\k<year>')
    expect(compileICURegex('(a)(b)\\2').test('abb')).toBe(true)
  })

  it('keeps lone braces/brackets u-safe', () => {
    // a literal `{` that is not a quantifier must still compile under u
    expect(() => compileICURegex('a{b')).not.toThrow()
    expect(compileICURegex('a{b').test('a{b')).toBe(true)
    // `]` outside a class (Markdown uses `(?<=])`)
    expect(compileICURegex('(?<=])x').test(']x')).toBe(true)
  })

  it('throws RegexCompileError when nothing compiles', () => {
    let thrown: unknown
    try {
      compileICURegex('(')
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(RegexCompileError)
    expect((thrown as RegexCompileError).pattern).toBe('(')
  })
})

// --- CI GATE: every bundled pattern must translate + compile ---------------

interface HighlightEntry {
  begin?: string
  end?: string
  regularExpression?: boolean
  ignoreCase?: boolean
  isMultiline?: boolean
}
interface OutlineEntry {
  pattern?: string
  ignoreCase?: boolean
}

interface Failure {
  syntax: string
  file: string
  role: string
  pattern: string
  message: string
}

const syntaxesDir = join(__dirname, '..', 'resources', 'syntaxes')

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function collectFailures(): { failures: Failure[]; compiled: number } {
  const failures: Failure[] = []
  let compiled = 0
  const dirs = readdirSync(syntaxesDir).filter((n) => n.endsWith('.cotsyntax'))

  const attempt = (
    syntax: string,
    file: string,
    role: string,
    pattern: string,
    opts: Parameters<typeof compileICURegex>[1],
  ): void => {
    if (typeof pattern !== 'string' || pattern.length === 0) return
    compiled += 1
    try {
      compileICURegex(pattern, opts)
    } catch (error) {
      if (REGEX_COMPILE_ALLOWLIST.includes(pattern)) return
      failures.push({
        syntax,
        file,
        role,
        pattern,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  for (const dir of dirs) {
    const highlightsPath = join(syntaxesDir, dir, 'Regex', 'Highlights.json')
    let highlights: Record<string, HighlightEntry[]> | undefined
    try {
      highlights = readJson(highlightsPath) as Record<string, HighlightEntry[]>
    } catch {
      highlights = undefined
    }
    if (highlights) {
      for (const [term, entries] of Object.entries(highlights)) {
        for (const entry of entries) {
          if (entry.regularExpression !== true) continue
          const opts = {
            anchorsMatchLines: true,
            ignoreCase: entry.ignoreCase === true,
            multiline: entry.isMultiline === true,
          }
          if (typeof entry.begin === 'string') {
            attempt(dir, 'Highlights.json', `${term} begin`, entry.begin, opts)
          }
          if (typeof entry.end === 'string') {
            attempt(dir, 'Highlights.json', `${term} end`, entry.end, opts)
          }
        }
      }
    }

    const outlinesPath = join(syntaxesDir, dir, 'Regex', 'Outlines.json')
    let outlines: OutlineEntry[] | undefined
    try {
      outlines = readJson(outlinesPath) as OutlineEntry[]
    } catch {
      outlines = undefined
    }
    if (outlines) {
      for (const entry of outlines) {
        attempt(dir, 'Outlines.json', 'pattern', entry.pattern ?? '', {
          anchorsMatchLines: true,
          ignoreCase: entry.ignoreCase === true,
        })
      }
    }
  }

  return { failures, compiled }
}

describe('every bundled ICU pattern compiles (CI gate)', () => {
  it('translates + compiles all Highlights.json / Outlines.json patterns', () => {
    const { failures, compiled } = collectFailures()

    // sanity: we actually exercised a big pile of patterns
    expect(compiled).toBeGreaterThan(3000)

    if (failures.length > 0) {
      const report = failures
        .map((f) => `  ${f.syntax} ${f.file} [${f.role}]: ${JSON.stringify(f.pattern)}\n      ${f.message}`)
        .join('\n')
      // surface every failing pattern with its syntax + reason
      throw new Error(`${failures.length} pattern(s) failed to compile:\n${report}`)
    }

    expect(failures).toHaveLength(0)
  })
})
