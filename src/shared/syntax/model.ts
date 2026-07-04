/**
 * The in-memory data model for a CotEditor syntax definition.
 *
 * These types mirror `Syntax.swift` from the macOS source, ported to the shared
 * UTF-16 world of JavaScript strings (no NSString offset conversion is needed).
 * A `Syntax` here is the *fully-normalized* form the loader produces: every
 * array is present (never `undefined`), so consumers never touch the raw,
 * partially-optional package JSON.
 */

/** The ten highlight term types, in definition order. */
export type SyntaxTermType =
  | 'keywords'
  | 'commands'
  | 'types'
  | 'attributes'
  | 'variables'
  | 'values'
  | 'numbers'
  | 'strings'
  | 'characters'
  | 'comments'

/**
 * The term types in priority order. This is the same order as CotEditor's
 * `SyntaxType` enum: later entries win when highlights overlap, so the reversed
 * order is highest-priority-first (`comments` beats `keywords`).
 */
export const TERM_TYPES: readonly SyntaxTermType[] = [
  'keywords',
  'commands',
  'types',
  'attributes',
  'variables',
  'values',
  'numbers',
  'strings',
  'characters',
  'comments',
]

/** A single highlight definition (a plain word/string or a regular expression). */
export interface HighlightRule {
  begin: string
  end?: string
  regularExpression?: boolean
  ignoreCase?: boolean
  isMultiline?: boolean
}

/** The base outline kinds. Heading levels are carried separately (see `OutlineRule.headingLevel`). */
export type OutlineKind = 'container' | 'value' | 'function' | 'title' | 'heading' | 'mark' | 'separator'

/**
 * An outline (jump-bar) extraction rule.
 *
 * `kind` is the base kind; for headings the numeric level (1...7) is stored in
 * `headingLevel`. The raw package encodes headings as the string `heading.<n>`;
 * use {@link parseOutlineKind} to decode such a string.
 */
export interface OutlineRule {
  pattern: string
  template: string
  ignoreCase?: boolean
  kind?: OutlineKind
  headingLevel?: number
}

const OUTLINE_KINDS: readonly OutlineKind[] = [
  'container',
  'value',
  'function',
  'title',
  'heading',
  'mark',
  'separator',
]

const HEADING_LEVEL_MIN = 1
const HEADING_LEVEL_MAX = 7

/**
 * Decodes a raw outline-kind string into its base kind and optional heading level.
 *
 * Ports `Syntax.Outline.Kind.init?(rawValue:)`: the token before the first `.`
 * selects the base kind; for `heading.<n>` the level must be an integer in
 * `1...7` or the whole value is treated as unknown (returns `{}`). Non-heading
 * kinds ignore anything after the dot.
 */
export function parseOutlineKind(raw?: string): { kind?: OutlineKind; headingLevel?: number } {
  if (raw === undefined) return {}

  const dotIndex = raw.indexOf('.')
  const token = dotIndex === -1 ? raw : raw.slice(0, dotIndex)
  const rest = dotIndex === -1 ? undefined : raw.slice(dotIndex + 1)

  if (!OUTLINE_KINDS.includes(token as OutlineKind)) return {}
  const kind = token as OutlineKind

  if (kind === 'heading' && rest !== undefined) {
    if (!/^[+-]?\d+$/.test(rest)) return {}
    const level = parseInt(rest, 10)
    if (level < HEADING_LEVEL_MIN || level > HEADING_LEVEL_MAX) return {}
    return { kind, headingLevel: level }
  }

  return { kind }
}

/** A paired string/character delimiter (e.g. a quote pair or a heredoc). */
export interface PairDelimiter {
  begin: string
  end: string
  prefixes?: string[]
  isMultiline?: boolean
  escapeCharacter?: string
}

/** The comment delimiters of a syntax. */
export interface CommentDelimiters {
  inlines: { begin: string; leadingOnly?: boolean }[]
  blocks: { begin: string; end: string; isNestable?: boolean }[]
}

/**
 * A single indentation block delimiter (ports `Syntax.Indentation.BlockDelimiter`).
 *
 * `begin` opens an indent block (e.g. `{` or `:`); the optional `end` closes it
 * (e.g. `}`). A begin without an end only increases indent on newline; a
 * single-punctuation begin/end pair (`{`/`}`) additionally drives smart outdent.
 */
export interface IndentDelimiter {
  begin: string
  end?: string
  ignoreCase?: boolean
}

/** Smart-indent behavior for a syntax (ports `Syntax.Indentation`). */
export interface Indentation {
  blockDelimiters: IndentDelimiter[]
}

/**
 * A fully-normalized syntax definition, assembled by the loader from a
 * `.cotsyntax` package. All list-valued fields default to empty arrays.
 */
export interface Syntax {
  name: string
  kind: 'general' | 'code'
  extensions: string[]
  filenames: string[]
  interpreters: string[]
  highlights: Partial<Record<SyntaxTermType, HighlightRule[]>>
  outlines: OutlineRule[]
  comment: CommentDelimiters
  stringDelimiters: PairDelimiter[]
  characterDelimiters: PairDelimiter[]
  completions: string[]
  /**
   * Smart-indent block delimiters. Optional so existing `Syntax` builders stay
   * valid; the loader fills it whenever `Edit.json` declares `indentation`.
   * Consumers should read `syntax.indentation?.blockDelimiters ?? []`.
   */
  indentation?: Indentation
}
