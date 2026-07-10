import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Parser from 'web-tree-sitter'
import { classifyTree, type ClassifyCursor } from '../src/shared/syntax/treeSitter/classify'
import { TREE_SITTER_LANGUAGES } from '../src/shared/syntax/treeSitter/languages'

const resourceDir = resolve(__dirname, '..', 'resources', 'tree-sitter')

let parser: Parser
const languages = new Map<string, Parser.Language>()

async function languageFor(module: string): Promise<Parser.Language> {
  let language = languages.get(module)
  if (!language) {
    const bytes = readFileSync(join(resourceDir, `tree-sitter-${module}.wasm`))
    language = await Parser.Language.load(new Uint8Array(bytes))
    languages.set(module, language)
  }
  return language
}

async function classify(module: string, source: string) {
  parser.setLanguage(await languageFor(module))
  const tree = parser.parse(source)!
  try {
    return classifyTree(tree.walk() as unknown as ClassifyCursor, 0, source.length, module)
  } finally {
    tree.delete()
  }
}

beforeAll(async () => {
  const core = readFileSync(join(resourceDir, 'tree-sitter.wasm'))
  await Parser.init({ wasmBinary: core.buffer })
  parser = new Parser()
})

describe('classifyTree', () => {
  it('classifies JavaScript keywords, strings, comments, and numbers', async () => {
    const source = 'const n = 42 // answer\nfunction greet() { return "hi" }\n'
    const spans = await classify('javascript', source)
    const at = (text: string) => {
      const from = source.indexOf(text)
      return spans.find((s) => s.from <= from && s.to >= from + text.length)
    }
    expect(at('const')?.type).toBe('keywords')
    expect(at('function')?.type).toBe('keywords')
    expect(at('return')?.type).toBe('keywords')
    expect(at('42')?.type).toBe('numbers')
    expect(at('// answer')?.type).toBe('comments')
    expect(at('"hi"')?.type).toBe('strings')
    expect(at('greet')?.type).toBe('commands') // function name
  })

  it('emits sorted, non-overlapping spans', async () => {
    const source = 'let s = `a ${1 + 2} b`\nclass Point {}\n'
    const spans = await classify('javascript', source)
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i]!.from).toBeGreaterThanOrEqual(spans[i - 1]!.to)
    }
    expect(spans.length).toBeGreaterThan(0)
  })

  it('classifies Python defs and strings', async () => {
    const source = 'def add(a, b):\n    return a + b  # sum\n\nname = "world"\n'
    const spans = await classify('python', source)
    const at = (text: string) => {
      const from = source.indexOf(text)
      return spans.find((s) => s.from <= from && s.to >= from + text.length)
    }
    expect(at('def')?.type).toBe('keywords')
    expect(at('add')?.type).toBe('commands')
    expect(at('# sum')?.type).toBe('comments')
    expect(at('"world"')?.type).toBe('strings')
  })

  it('classifies Rust types and numbers', async () => {
    const source = 'fn main() { let x: u32 = 7; }\n'
    const spans = await classify('rust', source)
    const at = (text: string) => {
      const from = source.indexOf(text)
      return spans.find((s) => s.from <= from && s.to >= from + text.length)
    }
    expect(at('fn')?.type).toBe('keywords')
    expect(at('u32')?.type).toBe('types')
    expect(at('7')?.type).toBe('numbers')
  })

  it('respects the requested window', async () => {
    const source = 'const a = 1\nconst b = 2\nconst c = 3\n'
    const secondLine = source.indexOf('const b')
    const spans = await classify('javascript', source)
    const windowed = spans.filter((s) => s.from >= secondLine && s.to <= secondLine + 11)
    // re-classify with a window and compare coverage
    parser.setLanguage(await languageFor('javascript'))
    const tree = parser.parse(source)!
    const windowSpans = classifyTree(
      tree.walk() as unknown as ClassifyCursor,
      secondLine,
      secondLine + 11,
    )
    tree.delete()
    expect(windowSpans.length).toBeGreaterThan(0)
    expect(windowSpans.every((s) => s.from >= secondLine && s.to <= secondLine + 11)).toBe(true)
    expect(windowSpans.length).toBeLessThanOrEqual(windowed.length + 2)
  })

  it('classifies LaTeX commands, math, and comments (self-built grammar)', async () => {
    const source =
      '\\documentclass{article}\n% preamble\n\\begin{document}\nLet $x^2 + 1$ hold.\n\\textbf{Bold}\n\\end{document}\n'
    const spans = await classify('latex', source)
    const at = (text: string) => {
      const from = source.indexOf(text)
      return spans.find((s) => s.from <= from && s.to >= from + text.length)
    }
    expect(at('\\documentclass')?.type).toBe('commands')
    expect(at('\\textbf')?.type).toBe('commands')
    expect(at('% preamble')?.type).toBe('comments')
    expect(at('$x^2 + 1$')?.type).toBe('values')
  })

  it('classifies Makefile targets, variables, and comments (self-built grammar)', async () => {
    const source = '# build\nCC = gcc\n\nall: main.o\n\techo $(CC) $@\n\nifeq ($(CC),gcc)\nendif\n'
    const spans = await classify('make', source)
    const at = (text: string) => {
      const from = source.indexOf(text)
      return spans.find((s) => s.from <= from && s.to >= from + text.length)
    }
    expect(at('# build')?.type).toBe('comments')
    expect(at('all')?.type).toBe('keywords') // target
    expect(at('$(CC)')?.type).toBe('variables')
    expect(at('ifeq')?.type).toBe('keywords')
  })

  it('has a bundled grammar for every mapped language', () => {
    for (const module of new Set(Object.values(TREE_SITTER_LANGUAGES))) {
      expect(() => readFileSync(join(resourceDir, `tree-sitter-${module}.wasm`))).not.toThrow()
    }
  })
})
