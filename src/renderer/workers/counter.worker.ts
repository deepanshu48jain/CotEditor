import {
  columnAt,
  countLines,
  countGraphemes,
  countSelectedGraphemes,
  countSelectedLines,
  countSelectedWords,
  countWords,
  graphemeLocation,
  lineNumberAt,
  type CharRange,
} from '@shared/text/counting'

/**
 * Module worker running the expensive grapheme/word/line math off the UI
 * thread — the Task.detached counterpart of CotEditor's EditorCounter.swift.
 *
 * Protocol: the consumer posts either a doc replacement ({seq, docText}) or a
 * count request ({seq, selection, need}); only requests are answered, with
 * {seq, counts}. The consumer drops replies whose seq is not its latest, so
 * stale answers racing a newer request are ignored (EditorCounter cancels its
 * in-flight Tasks instead). Doc-wide numbers are cached per docText — like
 * EditorCounter, which only recomputes `entire` counts on content change —
 * while selection-dependent ones are recomputed per request.
 */

export interface CounterSelection {
  ranges: CharRange[]
  /** UTF-16 offset of the primary cursor head */
  mainHead: number
}

/** which counts the consumer currently displays (EditorCounter.Types) */
export interface CounterNeed {
  chars: boolean
  words: boolean
  lines: boolean
  location: boolean
  line: boolean
  column: boolean
}

/** replaces the cached document text and invalidates doc-wide counts */
export interface CounterDocMessage {
  seq: number
  docText: string
}

export interface CounterRequestMessage {
  seq: number
  selection: CounterSelection | null
  need: CounterNeed
}

export type CounterInMessage = CounterDocMessage | CounterRequestMessage

export interface CounterCounts {
  /** whole-doc line count (EditorCounter: lines.entire) */
  lines?: number
  /** whole-doc grapheme count (characters.entire) */
  chars?: number
  /** whole-doc word count (words.entire) */
  words?: number
  /** grapheme offset of the primary head from the doc start (location) */
  location?: number
  /** 1-based line of the primary head (line) */
  line?: number
  /** 1-based grapheme column of the primary head (column; Swift's is 0-based) */
  column?: number
  /** lines touched by the selection (lines.selected) */
  selLines?: number
  /** selected graphemes (characters.selected) */
  selChars?: number
  /** selected words (words.selected) */
  selWords?: number
}

export interface CounterReply {
  seq: number
  counts: CounterCounts
}

/** minimal worker-scope surface; avoids depending on DOM-vs-WebWorker lib resolution */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: (message: unknown) => void
}

let docText = ''
/** doc-wide numbers cached until the next docText message (null = not computed yet) */
let cachedLines: number | null = null
let cachedChars: number | null = null
let cachedWords: number | null = null

scope.onmessage = (event: MessageEvent) => {
  const message = event.data as CounterInMessage

  if ('docText' in message) {
    docText = message.docText
    cachedLines = null
    cachedChars = null
    cachedWords = null
    return
  }

  const { seq, selection, need } = message
  const counts: CounterCounts = {}

  if (need.lines) {
    cachedLines ??= countLines(docText)
    counts.lines = cachedLines
  }
  if (need.chars) {
    cachedChars ??= countGraphemes(docText)
    counts.chars = cachedChars
  }
  if (need.words) {
    cachedWords ??= countWords(docText)
    counts.words = cachedWords
  }

  if (selection) {
    if (need.lines) counts.selLines = countSelectedLines(docText, selection.ranges)
    if (need.chars) counts.selChars = countSelectedGraphemes(docText, selection.ranges)
    if (need.words) counts.selWords = countSelectedWords(docText, selection.ranges)
    if (need.location) counts.location = graphemeLocation(docText, selection.mainHead)
    if (need.line) counts.line = lineNumberAt(docText, selection.mainHead)
    if (need.column) counts.column = columnAt(docText, selection.mainHead)
  }

  scope.postMessage({ seq, counts } satisfies CounterReply)
}
