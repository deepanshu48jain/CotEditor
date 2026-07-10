/**
 * Large-file performance benchmark for the shared engines: regex highlighting,
 * tree-sitter highlighting, find-all, and line sorting on a synthetic ~5 MB
 * source file. Reports wall-clock per operation. Run: tsx scripts/benchmark-large-file.ts
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import Parser from 'web-tree-sitter'
import { buildHighlightParser } from '../src/shared/syntax/highlightParser'
import { parseSyntaxPackage } from '../src/shared/syntax/load'
import { classifyTree, type ClassifyCursor } from '../src/shared/syntax/treeSitter/classify'
import { TextFind } from '../src/shared/find/textFind'
import { sortLinesAscending } from '../src/shared/text/lineProcessing'

const projectRoot = resolve(__dirname, '..')

/** ~5 MB of representative JavaScript */
function makeSource(targetBytes: number): string {
  const block = [
    'function process(items, options) {',
    '  const results = [] // accumulator',
    '  for (let i = 0; i < items.length; i++) {',
    '    const value = items[i] * 2 + 1',
    '    if (value > options.threshold) {',
    '      results.push({ index: i, value, label: "item-" + i })',
    '    }',
    '  }',
    '  return results.filter((r) => r.value !== 0)',
    '}',
    '',
  ].join('\n')
  let text = ''
  while (text.length < targetBytes) text += block
  return text
}

function time(label: string, fn: () => void): void {
  const start = performance.now()
  fn()
  const ms = performance.now() - start
  console.log(`  ${label.padEnd(28)} ${ms.toFixed(0).padStart(6)} ms`)
}

async function main() {
  const text = makeSource(5 * 1024 * 1024)
  console.log(`Benchmark source: ${(text.length / (1024 * 1024)).toFixed(1)} MB, ${text.split('\n').length} lines\n`)

  // load the JavaScript syntax for the regex engine
  const syntaxDir = join(projectRoot, 'resources', 'syntaxes', 'JavaScript.cotsyntax')
  const readOptional = (p: string) => {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      return undefined
    }
  }
  const syntax = parseSyntaxPackage('JavaScript', {
    info: readFileSync(join(syntaxDir, 'Info.json'), 'utf8'),
    edit: readOptional(join(syntaxDir, 'Edit.json')),
    highlights: readOptional(join(syntaxDir, 'Regex', 'Highlights.json')),
    outlines: readOptional(join(syntaxDir, 'Regex', 'Outlines.json')),
  })

  console.log('Highlighting:')
  const regexParser = buildHighlightParser(syntax)
  time('regex engine', () => {
    regexParser.parse(text)
  })

  const tsDir = join(projectRoot, 'resources', 'tree-sitter')
  await Parser.init({ wasmBinary: readFileSync(join(tsDir, 'tree-sitter.wasm')).buffer })
  const parser = new Parser()
  const language = await Parser.Language.load(new Uint8Array(readFileSync(join(tsDir, 'tree-sitter-javascript.wasm'))))
  parser.setLanguage(language)
  time('tree-sitter engine', () => {
    const tree = parser.parse(text)!
    classifyTree(tree.walk() as unknown as ClassifyCursor, 0, text.length)
    tree.delete()
  })

  console.log('\nFind:')
  time('find-all "results" (textual)', () => {
    new TextFind(text, 'results', {
      usesRegex: false,
      ignoresCase: false,
      inSelection: false,
      wraps: false,
      matchesFullWord: false,
      literal: false,
      ignoresDiacritics: false,
      ignoresWidth: false,
      dotMatchesLineSeparators: false,
      anchorsMatchLines: true,
      usesUnicodeBoundaries: false,
      unescapesReplacement: false,
    }).findAll()
  })
  time('find-all /\\bvalue\\b/ (regex)', () => {
    new TextFind(text, '\\bvalue\\b', {
      usesRegex: true,
      ignoresCase: false,
      inSelection: false,
      wraps: false,
      matchesFullWord: false,
      literal: false,
      ignoresDiacritics: false,
      ignoresWidth: false,
      dotMatchesLineSeparators: false,
      anchorsMatchLines: true,
      usesUnicodeBoundaries: false,
      unescapesReplacement: false,
    }).findAll()
  })

  console.log('\nLines:')
  time('sort all lines', () => {
    sortLinesAscending(text, [0, text.length])
  })
  console.log('')
}

void main()
