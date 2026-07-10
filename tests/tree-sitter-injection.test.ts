import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Parser from 'web-tree-sitter'
import { classifyTree, type ClassifyCursor } from '../src/shared/syntax/treeSitter/classify'
import {
  collectInjectionHosts,
  mergeInjectionSpans,
  type InjectionNode,
} from '../src/shared/syntax/treeSitter/injection'
import { TREE_SITTER_INJECTIONS } from '../src/shared/syntax/treeSitter/languages'
import type { MergedHighlight } from '../src/shared/syntax/highlightParser'

/**
 * End-to-end test of the Markdown block + inline grammar injection: mirrors
 * the highlight worker's two-phase tree-sitter pass over the real WASMs.
 */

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

/** the worker's markdown pipeline: block classify + inline injection + merge */
async function highlightMarkdown(source: string): Promise<MergedHighlight[]> {
  const injection = TREE_SITTER_INJECTIONS['markdown']!
  parser.setLanguage(await languageFor('markdown'))
  const tree = parser.parse(source)!
  try {
    const blockSpans = classifyTree(
      tree.walk() as unknown as ClassifyCursor,
      0,
      source.length,
      'markdown',
    )
    const hosts = collectInjectionHosts(
      tree.rootNode as unknown as InjectionNode,
      injection,
      source,
      0,
      source.length,
    )
    const injected: MergedHighlight[] = []
    parser.setLanguage(await languageFor(injection.module))
    for (const host of hosts) {
      const hostTree = parser.parse(host.text)!
      try {
        for (const span of classifyTree(
          hostTree.walk() as unknown as ClassifyCursor,
          0,
          host.text.length,
          injection.module,
        )) {
          injected.push({ from: span.from + host.start, to: span.to + host.start, type: span.type })
        }
      } finally {
        hostTree.delete()
      }
    }
    return mergeInjectionSpans(blockSpans, injected)
  } finally {
    tree.delete()
  }
}

function spanAt(source: string, spans: MergedHighlight[], text: string) {
  const from = source.indexOf(text)
  expect(from, `fixture must contain ${JSON.stringify(text)}`).toBeGreaterThanOrEqual(0)
  return spans.find((s) => s.from <= from && s.to >= from + text.length)
}

beforeAll(async () => {
  const core = readFileSync(join(resourceDir, 'tree-sitter.wasm'))
  await Parser.init({ wasmBinary: core.buffer })
  parser = new Parser()
})

describe('markdown injection pipeline', () => {
  it('colors block structure like the bundled regex syntax', async () => {
    const source = [
      '# Title',
      '',
      'Some paragraph.',
      '',
      '```js',
      'const x = 1',
      '```',
      '',
      '---',
      '',
      '    indented code',
      '',
    ].join('\n')
    const spans = await highlightMarkdown(source)
    expect(spanAt(source, spans, '# Title')?.type).toBe('types')
    expect(spanAt(source, spans, 'const x = 1')?.type).toBe('strings')
    expect(spanAt(source, spans, '---')?.type).toBe('keywords')
    expect(spanAt(source, spans, 'indented code')?.type).toBe('strings')
    expect(spanAt(source, spans, 'Some paragraph.')).toBeUndefined()
  })

  it('injects inline emphasis, code spans, and links into paragraphs', async () => {
    const source = 'Mix of *italic*, **bold**, `code`, and [text](https://example.com) here.\n'
    const spans = await highlightMarkdown(source)
    expect(spanAt(source, spans, '*italic*')?.type).toBe('attributes')
    expect(spanAt(source, spans, '**bold**')?.type).toBe('commands')
    expect(spanAt(source, spans, '`code`')?.type).toBe('strings')
    expect(spanAt(source, spans, 'text')?.type).toBe('values')
    expect(spanAt(source, spans, 'https://example.com')?.type).toBe('characters')
  })

  it('keeps headings whole (no inline injection inside)', async () => {
    const source = '# Hello *world*\n\nBody with *emphasis*.\n'
    const spans = await highlightMarkdown(source)
    const heading = spanAt(source, spans, '# Hello *world*')
    expect(heading?.type).toBe('types')
    // the emphasis in the body is injected, the one in the heading is not
    const bodyEmphasis = spanAt(source, spans, '*emphasis*')
    expect(bodyEmphasis?.type).toBe('attributes')
    expect(spans.filter((s) => s.type === 'attributes')).toHaveLength(1)
  })

  it('emits sorted, non-overlapping spans', async () => {
    const source = '# H\n\nA *b* **c** `d` [e](f)\n\n> quoted *deep*\n'
    const spans = await highlightMarkdown(source)
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i]!.from).toBeGreaterThanOrEqual(spans[i - 1]!.to)
    }
    expect(spans.length).toBeGreaterThan(3)
  })

  it('blanks block continuations so quoted inline content still parses', async () => {
    const source = '> some *emphasis*\n> more text\n'
    const spans = await highlightMarkdown(source)
    expect(spanAt(source, spans, '*emphasis*')?.type).toBe('attributes')
  })
})

describe('mergeInjectionSpans', () => {
  it('interleaves and drops overlaps, first-start wins', () => {
    const base: MergedHighlight[] = [
      { from: 0, to: 4, type: 'types' },
      { from: 10, to: 14, type: 'strings' },
    ]
    const injected: MergedHighlight[] = [
      { from: 2, to: 6, type: 'attributes' }, // overlaps base[0]: dropped
      { from: 6, to: 9, type: 'commands' },
    ]
    expect(mergeInjectionSpans(base, injected)).toEqual([
      { from: 0, to: 4, type: 'types' },
      { from: 6, to: 9, type: 'commands' },
      { from: 10, to: 14, type: 'strings' },
    ])
  })

  it('handles empty inputs', () => {
    const spans: MergedHighlight[] = [{ from: 1, to: 2, type: 'keywords' }]
    expect(mergeInjectionSpans(spans, [])).toEqual(spans)
    expect(mergeInjectionSpans([], spans)).toEqual(spans)
    expect(mergeInjectionSpans([], [])).toEqual([])
  })
})
