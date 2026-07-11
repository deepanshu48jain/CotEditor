import { EditorSelection, Prec, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { Settings } from '@shared/settings/types'
import type { IndentDelimiter, Syntax } from '@shared/syntax/model'

/**
 * Smart / automatic indentation, ported from CotEditor's `String+SmartIndenting`
 * and `EditorTextView`'s newline / closing-symbol handling.
 *
 * - On Enter, copies the current line's indentation. If the text just before the
 *   cursor ends with a block-opening delimiter (`{`, `:`, `then`…), one indent
 *   level is added; when a matching closing delimiter (`}`, `end`…) sits right
 *   after the cursor, the closer is pushed to its own line at the base indent.
 * - Typing a closing symbol (`}`) as the first non-whitespace character on a
 *   line drops the line's indentation to match its opener (smart outdent).
 *
 * All the decision logic lives in the pure {@link computeNewlineIndent} /
 * {@link detectIndentStyle} helpers so it can be unit-tested without a DOM.
 */

export interface SmartIndentConfig {
  getSyntax: () => Syntax | null
  getSettings: () => Settings
}

/** A block delimiter classified the way CotEditor's `IndentToken` enum does. */
export interface IndentToken {
  /** `symbolPair` denotes a one-character punctuation pair. */
  kind: 'symbolPair' | 'tokenPair' | 'beginToken'
  begin: string
  end?: string
  ignoreCase: boolean
}

const PUNCTUATION = /^\p{P}$/u
const WORD_BOUNDARY = /[\p{L}\p{N}_]/u

/**
 * Classifies syntax block delimiters into indent tokens, mirroring
 * `IndentToken.init(begin:end:ignoreCase:)`:
 * - no (or empty) end → `beginToken`
 * - single-punctuation begin and end → `symbolPair`
 * - otherwise → `tokenPair`
 */
export function toIndentTokens(delimiters: readonly IndentDelimiter[]): IndentToken[] {
  const tokens: IndentToken[] = []
  for (const delimiter of delimiters) {
    const begin = delimiter.begin.trim()
    const end = delimiter.end?.trim()
    const ignoreCase = delimiter.ignoreCase === true
    if (begin.length === 0) continue

    if (end === undefined || end.length === 0) {
      tokens.push({ kind: 'beginToken', begin, ignoreCase })
    } else if (begin.length === 1 && end.length === 1 && PUNCTUATION.test(begin) && PUNCTUATION.test(end)) {
      tokens.push({ kind: 'symbolPair', begin, end, ignoreCase: false })
    } else {
      tokens.push({ kind: 'tokenPair', begin, end, ignoreCase })
    }
  }
  return tokens
}

/** Whether `token` sits immediately before `pos` (ports `matches(token:before:)`). */
export function matchesBefore(text: string, pos: number, token: string, ignoreCase: boolean): boolean {
  const start = pos - token.length
  if (start < 0 || token.length === 0) return false
  const slice = text.slice(start, pos)
  if (!(ignoreCase ? slice.toLowerCase() === token.toLowerCase() : slice === token)) return false
  if (WORD_BOUNDARY.test(token[0]!)) {
    // word-like token: require a non-word char (or start) before it
    const previous = text[start - 1]
    if (previous !== undefined && WORD_BOUNDARY.test(previous)) return false
  }
  return true
}

/** Whether `token` sits immediately after `pos` (ports `matches(token:after:)`). */
export function matchesAfter(text: string, pos: number, token: string, ignoreCase: boolean): boolean {
  if (token.length === 0 || pos + token.length > text.length) return false
  const slice = text.slice(pos, pos + token.length)
  if (!(ignoreCase ? slice.toLowerCase() === token.toLowerCase() : slice === token)) return false
  if (WORD_BOUNDARY.test(token[token.length - 1]!)) {
    // word-like token: require a non-word char (or end) after it
    const next = text[pos + token.length]
    if (next !== undefined && WORD_BOUNDARY.test(next)) return false
  }
  return true
}

/**
 * Whether `token` occupies exactly `pos` with word boundaries on BOTH sides.
 * {@link matchesAfter} only guards the trailing boundary (its callers sit at
 * the cursor); scanning arbitrary offsets additionally needs the leading one so
 * `end` never matches inside `weekend`.
 */
function matchesAt(text: string, pos: number, token: string, ignoreCase: boolean): boolean {
  if (WORD_BOUNDARY.test(token[0]!) && pos > 0 && WORD_BOUNDARY.test(text[pos - 1]!)) return false
  return matchesAfter(text, pos, token, ignoreCase)
}

/** The leading run of spaces/tabs of the line that contains `pos`. */
function lineIndent(text: string, pos: number): string {
  let lineStart = pos
  while (lineStart > 0 && text[lineStart - 1] !== '\n' && text[lineStart - 1] !== '\r') {
    lineStart -= 1
  }
  const match = /^[ \t]*/.exec(text.slice(lineStart))
  return match ? match[0] : ''
}

function equalsToken(value: string, token: string, ignoreCase: boolean): boolean {
  return ignoreCase ? value.toLocaleLowerCase() === token.toLocaleLowerCase() : value === token
}

/** Visual indent level of a leading whitespace run (ports `indentLevel(at:)`). */
function indentLevel(indent: string, tabWidth: number): number {
  let tabs = 0
  for (const ch of indent) if (ch === '\t') tabs += 1
  return tabs + Math.floor((indent.length - tabs) / tabWidth)
}

/** The result of {@link computeNewlineIndent}. */
export interface NewlineIndent {
  /** Full string to insert in place of the selection (always starts with the break). */
  insert: string
  /** Caret offset from the insertion start after the change. */
  cursorOffset: number
}

/** The edit that brings a just-completed closing token back to its opener's indent. */
export interface SmartOutdentEdit {
  from: number
  to: number
  insert: string
  cursorOffset: number
}

/**
 * Computes the text to insert (line break plus indentation) when Enter is
 * pressed, assuming auto-indent is enabled. `posBefore`/`posAfter` bracket the
 * range being replaced (equal for a collapsed cursor).
 */
export function computeNewlineIndent(
  text: string,
  posBefore: number,
  posAfter: number,
  lineBreak: string,
  tokens: readonly IndentToken[],
  useSpaces: boolean,
  indentWidth: number,
): NewlineIndent {
  const base = lineIndent(text, posBefore)
  let indent = base
  let trailing = ''

  const opening = tokens.filter((token) => matchesBefore(text, posBefore, token.begin, token.ignoreCase))
  if (opening.length > 0) {
    const tab = useSpaces ? ' '.repeat(Math.max(1, indentWidth)) : '\t'
    const hasClosingAfter = opening.some(
      (token) => token.end !== undefined && matchesAfter(text, posAfter, token.end, token.ignoreCase),
    )
    indent = base + tab
    if (hasClosingAfter) trailing = lineBreak + base
  }

  return { insert: lineBreak + indent + trailing, cursorOffset: lineBreak.length + indent.length }
}

/** The detected indentation style of a document. */
export interface DetectedIndentStyle {
  useSpaces: boolean
  width: number
}

const DETECTION_MIN_LINES = 3
const DETECTION_MAX_LINES = 100

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/**
 * Detects the predominant indentation style of a document, porting
 * `String.detectedIndentStyle` (tab vs. two-or-more spaces over the first 100
 * lines, needing at least three indented lines and a 2:1 majority). Returns
 * `null` when the sample is inconclusive so the caller leaves the user's
 * setting untouched. `width` is the greatest-common-divisor of the leading
 * space runs (defaulting to 4), which recovers a 2- vs. 4-space step.
 */
export function detectIndentStyle(text: string): DetectedIndentStyle | null {
  if (text.length === 0) return null

  const lines = text.split(/\r\n|[\n\r\u2028\u2029]/)
  let tabCount = 0
  let spaceCount = 0
  let widthGcd = 0
  const limit = Math.min(lines.length, DETECTION_MAX_LINES)

  for (let i = 0; i < limit; i += 1) {
    const line = lines[i]!
    if (line.startsWith('\t')) {
      tabCount += 1
    } else if (line.startsWith('  ')) {
      spaceCount += 1
      const run = /^ +/.exec(line)![0].length
      widthGcd = gcd(widthGcd, run)
    }
  }

  if (Math.max(tabCount, spaceCount) < DETECTION_MIN_LINES) return null

  if (tabCount > spaceCount * 2) {
    return { useSpaces: false, width: widthGcd > 0 ? Math.min(widthGcd, 8) : 4 }
  }
  if (spaceCount > tabCount * 2) {
    return { useSpaces: true, width: widthGcd > 0 ? Math.min(widthGcd, 8) : 4 }
  }
  return null
}

/** Enter handler: plain newline when auto-indent is off, smart indent otherwise. */
function smartNewline(view: EditorView, config: SmartIndentConfig): boolean {
  const settings = config.getSettings()
  const state = view.state

  if (!settings.autoIndent) {
    // plain newline that copies nothing (CotEditor's non-auto-indent insertNewline)
    view.dispatch(state.replaceSelection(state.lineBreak), {
      scrollIntoView: true,
      userEvent: 'input',
    })
    return true
  }

  const tokens = toIndentTokens(config.getSyntax()?.indentation?.blockDelimiters ?? [])
  const useSpaces = settings.autoExpandTab
  const indentWidth = Math.max(1, settings.tabWidth)
  const text = state.doc.toString()

  const changes = state.changeByRange((range) => {
    const { insert, cursorOffset } = computeNewlineIndent(
      text,
      range.from,
      range.to,
      state.lineBreak,
      tokens,
      useSpaces,
      indentWidth,
    )
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.cursor(range.from + cursorOffset),
    }
  })

  view.dispatch(changes, { scrollIntoView: true, userEvent: 'input' })
  return true
}

/**
 * Finds the latest unmatched opener for `closer` before the current line.
 * A stack (rather than a per-pair backwards scan) matters for syntaxes such as
 * SQL, where both `BEGIN` and `CASE` share the same `END` token. Unmatched
 * openers of unrelated pairs above the cursor (say, a stray `[` inside a
 * string) are skipped rather than blocking the match.
 */
function findOpenerIndex(text: string, before: number, closer: string, tokens: readonly IndentToken[]): number | null {
  const pairs = tokens.filter((token): token is IndentToken & { end: string } => token.end !== undefined)
  const stack: { index: number; token: IndentToken & { end: string } }[] = []

  for (let i = 0; i < before; i += 1) {
    const closing = pairs.find(
      (token) => i + token.end.length <= before && matchesAt(text, i, token.end, token.ignoreCase),
    )
    if (closing !== undefined) {
      for (let candidate = stack.length - 1; candidate >= 0; candidate -= 1) {
        const opener = stack[candidate]!
        if (equalsToken(opener.token.end, closing.end, opener.token.ignoreCase || closing.ignoreCase)) {
          stack.splice(candidate, 1)
          break
        }
      }
      i += closing.end.length - 1
      continue
    }

    const opening = pairs.find(
      (token) => i + token.begin.length <= before && matchesAt(text, i, token.begin, token.ignoreCase),
    )
    if (opening !== undefined) {
      stack.push({ index: i, token: opening })
      i += opening.begin.length - 1
    }
  }

  for (let candidate = stack.length - 1; candidate >= 0; candidate -= 1) {
    const opener = stack[candidate]!
    if (equalsToken(closer, opener.token.end, opener.token.ignoreCase)) return opener.index
  }
  return null
}

/**
 * Computes the edit needed when a closer has just been completed on an otherwise
 * blank line. Unlike punctuation-only behavior, this also handles syntax-defined
 * word closers (`end`, `fi`, `done`, `END`, …) and nested pairs. `text`
 * deliberately excludes `insert`, matching CodeMirror's input-handler contract.
 */
export function computeSmartOutdent(
  text: string,
  from: number,
  to: number,
  insert: string,
  tokens: readonly IndentToken[],
  tabWidth = 4,
): SmartOutdentEdit | null {
  if (from !== to || insert.length === 0) return null

  let lineStart = from
  while (lineStart > 0 && text[lineStart - 1] !== '\n' && text[lineStart - 1] !== '\r') lineStart -= 1
  let lineEnd = from
  while (lineEnd < text.length && text[lineEnd] !== '\n' && text[lineEnd] !== '\r') lineEnd += 1
  if (text.slice(to, lineEnd).length > 0) return null

  const before = text.slice(lineStart, from)
  const match = /^([ \t]*)(.*)$/.exec(before)
  if (!match) return null
  const typedCloser = match[2]! + insert
  if (!tokens.some((token) => token.end !== undefined && equalsToken(typedCloser, token.end, token.ignoreCase))) {
    return null
  }

  const openerIndex = findOpenerIndex(text, lineStart, typedCloser, tokens)
  if (openerIndex === null) return null

  // like upstream, only ever REDUCE indentation: a closer typed at or below the
  // opener's visual level stays put (this also leaves equal-level lines alone
  // when they merely mix tabs and spaces differently)
  const openerIndent = lineIndent(text, openerIndex)
  if (indentLevel(match[1]!, tabWidth) <= indentLevel(openerIndent, tabWidth)) return null

  const replacement = openerIndent + typedCloser
  return { from: lineStart, to: from, insert: replacement, cursorOffset: replacement.length }
}

/**
 * Smart outdent input handler: when a closing symbol or syntax-defined closing
 * word is completed on its own line, drop that line to its matching opener.
 * Returns `false` (letting the input insert normally) whenever no adjustment is
 * warranted, so it composes with the auto-pairing handler placed ahead of it.
 */
function smartOutdent(view: EditorView, from: number, to: number, insert: string, config: SmartIndentConfig): boolean {
  const settings = config.getSettings()
  if (!settings.autoIndent) return false
  if (from !== to || insert.length === 0) return false

  // cheap line-local gates first: this handler fires on EVERY typed character,
  // so the document is only materialized once a real closer candidate exists
  const state = view.state
  const line = state.doc.lineAt(from)
  if (to !== line.to) return false
  const delimiters = config.getSyntax()?.indentation?.blockDelimiters
  if (!delimiters || delimiters.length === 0) return false
  const tokens = toIndentTokens(delimiters)
  const typedCloser = state.doc.sliceString(line.from, from).replace(/^[ \t]*/, '') + insert
  if (!tokens.some((token) => token.end !== undefined && equalsToken(typedCloser, token.end, token.ignoreCase))) {
    return false
  }

  const text = state.doc.toString()
  const edit = computeSmartOutdent(text, from, to, insert, tokens, Math.max(1, settings.tabWidth))
  if (edit === null) return false

  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: EditorSelection.cursor(edit.from + edit.cursorOffset),
    scrollIntoView: true,
    userEvent: 'input',
  })
  return true
}

/**
 * Builds the smart-indent extension.
 *
 * Precedence: the Enter binding is raised to {@link Prec.high} so it overrides
 * the default `insertNewlineAndIndent`; give the completion keymap a higher
 * precedence still (see `completionExtension`) so accept-on-Enter wins while the
 * completion popup is open. The outdent input handler is lowered to
 * {@link Prec.low} so the auto-pairing handler gets first refusal on a typed
 * closing symbol (type-over).
 */
export function smartIndent(config: SmartIndentConfig): Extension {
  return [
    Prec.high(keymap.of([{ key: 'Enter', run: (view) => smartNewline(view, config) }])),
    Prec.low(
      EditorView.inputHandler.of((view, from, to, insert) => smartOutdent(view, from, to, insert, config)),
    ),
  ]
}
