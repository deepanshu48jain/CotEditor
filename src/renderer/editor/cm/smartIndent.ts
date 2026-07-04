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
  /** `symbolPair` also drives smart outdent; the others only smart indent. */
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

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whether `token` sits immediately before `pos` (ports `matches(token:before:)`). */
export function matchesBefore(text: string, pos: number, token: string, ignoreCase: boolean): boolean {
  if (pos <= 0 || token.length === 0) return false
  const flags = ignoreCase ? 'iu' : 'u'
  if (WORD_BOUNDARY.test(token[0]!)) {
    // word-like token: require a non-word char (or start) before it
    const regex = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(token)}$`, flags)
    return regex.test(text.slice(0, pos))
  }
  const start = pos - token.length
  if (start < 0) return false
  const slice = text.slice(start, pos)
  return ignoreCase ? slice.toLowerCase() === token.toLowerCase() : slice === token
}

/** Whether `token` sits immediately after `pos` (ports `matches(token:after:)`). */
export function matchesAfter(text: string, pos: number, token: string, ignoreCase: boolean): boolean {
  if (pos >= text.length || token.length === 0) return false
  const flags = ignoreCase ? 'iu' : 'u'
  if (WORD_BOUNDARY.test(token[token.length - 1]!)) {
    const regex = new RegExp(`^${escapeRegExp(token)}(?![\\p{L}\\p{N}_])`, flags)
    return regex.test(text.slice(pos))
  }
  const slice = text.slice(pos, pos + token.length)
  return ignoreCase ? slice.toLowerCase() === token.toLowerCase() : slice === token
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

/** The result of {@link computeNewlineIndent}. */
export interface NewlineIndent {
  /** Full string to insert in place of the selection (always starts with the break). */
  insert: string
  /** Caret offset from the insertion start after the change. */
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

/** Visual indent level of the line containing `pos` (ports `indentLevel(at:)`). */
function indentLevelAt(view: EditorView, pos: number, tabWidth: number): number {
  const line = view.state.doc.lineAt(pos)
  const indent = /^[ \t]*/.exec(line.text)![0]
  let tabs = 0
  for (const ch of indent) if (ch === '\t') tabs += 1
  return tabs + Math.floor((indent.length - tabs) / tabWidth)
}

/** Scans backward for the opener that matches a just-typed closing symbol. */
function findOpenerIndex(text: string, pos: number, open: string, close: string): number | null {
  let depth = 0
  for (let i = pos - 1; i >= 0; i -= 1) {
    const ch = text[i]
    if (ch === close) depth += 1
    else if (ch === open) {
      if (depth === 0) return i
      depth -= 1
    }
  }
  return null
}

/**
 * Smart outdent input handler: when a closing symbol is typed as the only
 * non-whitespace character on its line, drop the line's indentation to match
 * the opener before inserting the symbol. Returns `false` (letting the symbol
 * insert normally) whenever no adjustment is warranted, so it composes with the
 * auto-pairing input handler placed ahead of it.
 */
function smartOutdent(view: EditorView, from: number, to: number, insert: string, config: SmartIndentConfig): boolean {
  const settings = config.getSettings()
  if (!settings.autoIndent) return false
  if (from !== to || insert.length !== 1) return false

  const tokens = toIndentTokens(config.getSyntax()?.indentation?.blockDelimiters ?? [])
  const pair = tokens.find((token) => token.kind === 'symbolPair' && token.end === insert)
  if (!pair || pair.end === undefined) return false

  const state = view.state
  const line = state.doc.lineAt(from)
  const before = state.doc.sliceString(line.from, from)
  const after = state.doc.sliceString(to, line.to)
  // the line so far must be pure indentation and nothing may follow on it
  if (!/^[ \t]+$/.test(before) || after.length > 0) return false

  const text = state.doc.toString()
  const openerIndex = findOpenerIndex(text, from, pair.begin, pair.end)
  if (openerIndex === null) return false

  const tabWidth = Math.max(1, settings.tabWidth)
  const desiredLevel = indentLevelAt(view, openerIndex, tabWidth)
  const currentLevel = indentLevelAt(view, from, tabWidth)
  if (currentLevel - desiredLevel <= 0) return false

  const openerLine = state.doc.lineAt(openerIndex)
  const openerIndent = /^[ \t]*/.exec(openerLine.text)![0]
  const replacement = openerIndent + insert

  view.dispatch({
    changes: { from: line.from, to: from, insert: replacement },
    selection: EditorSelection.cursor(line.from + replacement.length),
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
