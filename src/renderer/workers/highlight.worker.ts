import { buildHighlightParser, buildOutlineParser } from '@shared/syntax/highlightParser'
import type {
  HighlightParser,
  MergedHighlight,
  OutlineItem,
  OutlineParser,
} from '@shared/syntax/highlightParser'
import type { Syntax } from '@shared/syntax/model'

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

export type HighlightInMessage = HighlightRequest | OutlineRequest

export interface HighlightReply {
  seq: number
  spans: MergedHighlight[]
}

export interface OutlineReply {
  seq: number
  outline: OutlineItem[]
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

scope.onmessage = (event: MessageEvent) => {
  const message = event.data as HighlightInMessage

  if (message.kind === 'outline') {
    const outline = outlineParserFor(message.syntax).parse(message.text)
    scope.postMessage({ seq: message.seq, outline } satisfies OutlineReply)
    return
  }

  const spans = highlightParserFor(message.syntax).parse(message.text, message.from, message.to)
  scope.postMessage({ seq: message.seq, spans } satisfies HighlightReply)
}
