import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Parser from 'web-tree-sitter'
import { extractOutline } from '../../src/shared/syntax/treeSitter/outline'
import type { OutlineQueryMatch } from '../../src/shared/syntax/treeSitter/outlineCore'
import type { OutlineItem } from '../../src/shared/syntax/highlightParser'

/**
 * Shared harness for the tree-sitter outline tests, mirroring the highlight
 * worker's ts-outline pipeline over the real WASMs.
 *
 * The outline tests are split across several test files ON PURPOSE: vitest
 * isolates each file in its own process, which mirrors the app's one-grammar-
 * per-worker rule. web-tree-sitter 0.20.8 silently corrupts parse trees once
 * many grammars share one engine instance and queries interleave with grammar
 * loads (see SyntaxController.ensureSingleModuleWorker) — piling every
 * language into one test process reproduces exactly that corruption and makes
 * the assertions flaky. Keep each file to a handful of languages, and keep a
 * language's load, query, and parses contiguous.
 */

const resourceDir = resolve(__dirname, '..', '..', 'resources', 'tree-sitter')

let parser: Parser | null = null
const languages = new Map<string, Parser.Language>()
const queries = new Map<string, Parser.Query>()

export async function initHarness(): Promise<void> {
  if (parser) return
  await Parser.init()
  parser = new Parser()
}

export async function languageFor(module: string): Promise<Parser.Language> {
  let language = languages.get(module)
  if (!language) {
    const bytes = readFileSync(join(resourceDir, `tree-sitter-${module}.wasm`))
    language = await Parser.Language.load(new Uint8Array(bytes))
    languages.set(module, language)
  }
  return language
}

export async function queryFor(module: string): Promise<Parser.Query> {
  let query = queries.get(module)
  if (!query) {
    const source = readFileSync(join(resourceDir, 'queries', `${module}.scm`), 'utf8')
    query = (await languageFor(module)).query(source)
    queries.set(module, query)
  }
  return query
}

/** the worker's ts-outline pipeline: parse + query + extract */
export async function outlineFor(module: string, source: string): Promise<OutlineItem[]> {
  await initHarness()
  parser!.setLanguage(await languageFor(module))
  const query = await queryFor(module)
  const tree = parser!.parse(source)!
  try {
    const matches = query.matches(tree.rootNode) as unknown as OutlineQueryMatch[]
    return extractOutline(matches, source, module)
  } finally {
    tree.delete()
  }
}

/** raw parse access (the ruby crash test needs it) */
export async function parseWith(module: string, source: string): Promise<Parser.Tree> {
  await initHarness()
  parser!.setLanguage(await languageFor(module))
  return parser!.parse(source)!
}
