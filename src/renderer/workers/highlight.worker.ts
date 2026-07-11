import Parser from 'web-tree-sitter'
import { buildHighlightParser, buildOutlineParser } from '@shared/syntax/highlightParser'
import type {
  HighlightParser,
  MergedHighlight,
  OutlineItem,
  OutlineParser,
} from '@shared/syntax/highlightParser'
import type { Syntax } from '@shared/syntax/model'
import { classifyTree, type ClassifyCursor } from '@shared/syntax/treeSitter/classify'
import {
  collectInjectionHosts,
  mergeInjectionSpans,
  type InjectionNode,
} from '@shared/syntax/treeSitter/injection'
import {
  appliedLength,
  computeTreeEdits,
  type ChangedRange,
} from '@shared/syntax/treeSitter/incremental'
import { TREE_SITTER_INJECTIONS } from '@shared/syntax/treeSitter/languages'
import { extractOutline } from '@shared/syntax/treeSitter/outline'
import type { OutlineQueryMatch } from '@shared/syntax/treeSitter/outlineCore'

/**
 * Module worker running the syntax parsers off the UI thread — the renderer
 * counterpart of CotEditor's `SyntaxParser` background tasks.
 *
 * Protocol: the {@link SyntaxController} posts either a highlight request
 * ({seq, syntax, text, from?, to?}) or an outline request ({seq, kind:'outline',
 * syntax, text}); each is answered with the same `seq` so the consumer can drop
 * stale replies. Compiled parsers are cached per `syntax.name` (the definition
 * is immutable for a given name), so re-parsing a document only re-runs the
 * regexes — it never recompiles them.
 */

/** Highlight request: parse `[from, to)` (defaults to the whole text). */
export interface HighlightRequest {
  seq: number
  kind?: 'highlight'
  syntax: Syntax
  text: string
  from?: number
  to?: number
}

/** Outline (jump-bar) request over the whole text. */
export interface OutlineRequest {
  seq: number
  kind: 'outline'
  syntax: Syntax
  text: string
}

/**
 * Tree-sitter highlight request. The first request for a grammar carries the
 * engine (`coreWasm`) and grammar (`grammarWasm`) bytes; both are cached in
 * the worker afterwards. Falls back to an empty reply with `tsFailed` when
 * the engine cannot initialize, letting the controller re-run via regex.
 */
export interface TreeSitterRequest {
  seq: number
  kind: 'tree-sitter'
  /** grammar module name, e.g. 'javascript' */
  module: string
  text: string
  from?: number
  to?: number
  coreWasm?: ArrayBuffer
  grammarWasm?: ArrayBuffer
  /** injected grammar's bytes (first request only), e.g. markdown_inline for markdown */
  injectionWasm?: ArrayBuffer
  /**
   * Changed ranges between the previous request's text and this one, for
   * incremental re-parsing against the worker's cached tree. `[]` means the
   * text is unchanged (viewport-only refresh: re-classify without parsing);
   * `undefined` forces a fresh full parse.
   */
  edits?: ChangedRange[]
}

/**
 * Tree-sitter outline request: runs the grammar's `outline.scm` query over the
 * parse tree (reusing the cached highlight tree when its text matches). The
 * first request for a module carries the query source; WASM payloads follow
 * the same first-request convention as {@link TreeSitterRequest}.
 */
export interface TreeSitterOutlineRequest {
  seq: number
  kind: 'ts-outline'
  /** grammar module name, e.g. 'markdown' */
  module: string
  text: string
  /** the outline.scm source (first request per module only) */
  querySource?: string
  coreWasm?: ArrayBuffer
  grammarWasm?: ArrayBuffer
  /**
   * The injected grammar's bytes (first request only). Shipped here too so
   * every grammar the worker will ever host is loaded before its first query
   * is compiled — web-tree-sitter 0.20.8 can corrupt later parses when a
   * grammar loads after query allocations.
   */
  injectionWasm?: ArrayBuffer
}

export type HighlightInMessage =
  | HighlightRequest
  | OutlineRequest
  | TreeSitterRequest
  | TreeSitterOutlineRequest

export interface HighlightReply {
  seq: number
  spans: MergedHighlight[]
  /** the tree-sitter engine failed for this request; the caller should retry with regex */
  tsFailed?: boolean
}

export interface OutlineReply {
  seq: number
  outline: OutlineItem[]
  /** the tree-sitter outline failed for this request; the caller should retry with regex */
  tsFailed?: boolean
}

export type HighlightOutMessage = HighlightReply | OutlineReply

/** minimal worker-scope surface; avoids depending on DOM-vs-WebWorker lib resolution */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (message: unknown) => void
}

const highlightParsers = new Map<string, HighlightParser>()
const outlineParsers = new Map<string, OutlineParser>()

function highlightParserFor(syntax: Syntax): HighlightParser {
  let parser = highlightParsers.get(syntax.name)
  if (parser === undefined) {
    parser = buildHighlightParser(syntax)
    highlightParsers.set(syntax.name, parser)
  }
  return parser
}

function outlineParserFor(syntax: Syntax): OutlineParser {
  let parser = outlineParsers.get(syntax.name)
  if (parser === undefined) {
    parser = buildOutlineParser(syntax)
    outlineParsers.set(syntax.name, parser)
  }
  return parser
}

// ---- tree-sitter engine (lazy; per-worker = per-document) ----------------------

let parserInit: Promise<void> | null = null
const languages = new Map<string, Parser.Language>()
let tsParser: Parser | null = null

/**
 * The previous request's tree and text, kept for incremental re-parsing
 * (`tree.edit()` + parse-with-old-tree costs O(edit), not O(document)) and
 * for parse-free re-classification when only the viewport moved. One entry —
 * the worker serves a single document, which has one syntax at a time.
 */
let treeCache: { module: string; tree: Parser.Tree; text: string } | null = null

async function ensureEngine(coreWasm: ArrayBuffer | undefined): Promise<Parser> {
  if (tsParser) return tsParser
  parserInit ??= Parser.init(
    coreWasm !== undefined ? { wasmBinary: coreWasm } : undefined,
  )
  await parserInit
  tsParser = new Parser()
  return tsParser
}

/** load (or return the cached) grammar for a module */
async function ensureLanguage(
  module: string,
  grammarWasm: ArrayBuffer | undefined,
): Promise<Parser.Language> {
  let language = languages.get(module)
  if (!language) {
    if (grammarWasm === undefined) throw new Error('grammar bytes missing')
    language = await Parser.Language.load(new Uint8Array(grammarWasm))
    languages.set(module, language)
  }
  return language
}

/** compiled outline.scm queries, cached per module */
const outlineQueries = new Map<string, Parser.Query>()

async function runTreeSitterOutline(message: TreeSitterOutlineRequest): Promise<OutlineReply> {
  try {
    const parser = await ensureEngine(message.coreWasm)
    const language = await ensureLanguage(message.module, message.grammarWasm)
    // load the injection grammar BEFORE compiling any query (see injectionWasm doc)
    const injection = TREE_SITTER_INJECTIONS[message.module]
    if (injection && !languages.has(injection.module)) {
      await ensureLanguage(injection.module, message.injectionWasm)
    }
    let query = outlineQueries.get(message.module)
    if (!query) {
      if (message.querySource === undefined) throw new Error('outline query source missing')
      query = language.query(message.querySource) // throws on grammar/query mismatch
      outlineQueries.set(message.module, query)
    }

    // reuse the highlight pass's tree when it parsed this exact text; otherwise
    // parse a throwaway tree so the incremental cache stays consistent
    let tree: Parser.Tree
    let temporary = false
    if (
      treeCache !== null &&
      treeCache.module === message.module &&
      treeCache.text === message.text
    ) {
      tree = treeCache.tree
    } else {
      parser.setLanguage(language)
      const parsed = parser.parse(message.text)
      if (!parsed) throw new Error('parse failed')
      tree = parsed
      temporary = true
    }
    try {
      const matches = query.matches(tree.rootNode) as unknown as OutlineQueryMatch[]
      const outline = extractOutline(matches, message.text, message.module)
      return { seq: message.seq, outline }
    } finally {
      if (temporary) tree.delete()
    }
  } catch {
    return { seq: message.seq, outline: [], tsFailed: true }
  }
}

/** parse the request's text: incrementally against the cache when possible */
function parseWithCache(parser: Parser, message: TreeSitterRequest): Parser.Tree {
  const cached =
    message.edits !== undefined &&
    treeCache !== null &&
    treeCache.module === message.module &&
    appliedLength(treeCache.text.length, message.edits) === message.text.length
      ? treeCache
      : null

  let tree: Parser.Tree
  if (cached && message.edits!.length === 0) {
    tree = cached.tree // text unchanged: viewport-only refresh
  } else if (cached) {
    for (const edit of computeTreeEdits(cached.text, message.text, message.edits!)) {
      cached.tree.edit(edit)
    }
    tree = parser.parse(message.text, cached.tree)
    if (!tree) throw new Error('parse failed')
    cached.tree.delete()
  } else {
    tree = parser.parse(message.text)
    if (!tree) throw new Error('parse failed')
    if (treeCache !== null) treeCache.tree.delete()
  }
  treeCache = { module: message.module, tree, text: message.text }
  return tree
}

async function runTreeSitter(message: TreeSitterRequest): Promise<HighlightReply> {
  try {
    const parser = await ensureEngine(message.coreWasm)
    const language = await ensureLanguage(message.module, message.grammarWasm)
    const injection = TREE_SITTER_INJECTIONS[message.module]
    if (injection && !languages.has(injection.module)) {
      if (message.injectionWasm === undefined) throw new Error('injection grammar bytes missing')
      languages.set(
        injection.module,
        await Parser.Language.load(new Uint8Array(message.injectionWasm)),
      )
    }
    parser.setLanguage(language)
    const tree = parseWithCache(parser, message)
    const from = message.from ?? 0
    const to = message.to ?? message.text.length
    let spans = classifyTree(tree.walk() as unknown as ClassifyCursor, from, to, message.module)
    if (injection) {
      // second pass: re-parse each host node's text with the injected grammar
      const inlineLanguage = languages.get(injection.module)!
      const hosts = collectInjectionHosts(
        tree.rootNode as unknown as InjectionNode,
        injection,
        message.text,
        from,
        to,
      )
      const injected: MergedHighlight[] = []
      parser.setLanguage(inlineLanguage)
      for (const host of hosts) {
        const hostTree = parser.parse(host.text)
        if (!hostTree) continue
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
      spans = mergeInjectionSpans(spans, injected)
    }
    return { seq: message.seq, spans }
  } catch {
    // drop the cache: after a failure its tree may not match the document
    if (treeCache !== null) {
      try {
        treeCache.tree.delete()
      } catch {
        /* engine state is unknown after a failure */
      }
      treeCache = null
    }
    return { seq: message.seq, spans: [], tsFailed: true }
  }
}

scope.onmessage = (event: MessageEvent) => {
  const message = event.data as HighlightInMessage

  if (message.kind === 'outline') {
    const outline = outlineParserFor(message.syntax).parse(message.text)
    scope.postMessage({ seq: message.seq, outline } satisfies OutlineReply)
    return
  }

  if (message.kind === 'ts-outline') {
    void runTreeSitterOutline(message).then((reply) =>
      scope.postMessage(reply satisfies OutlineReply),
    )
    return
  }

  if (message.kind === 'tree-sitter') {
    void runTreeSitter(message).then((reply) => scope.postMessage(reply satisfies HighlightReply))
    return
  }

  const spans = highlightParserFor(message.syntax).parse(message.text, message.from, message.to)
  scope.postMessage({ seq: message.seq, spans } satisfies HighlightReply)
}
