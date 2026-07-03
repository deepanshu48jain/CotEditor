/**
 * Keyword consolidation — faithful port of CotEditor
 * `Syntax+RegexParsers.consolidatingSimpleWords` and
 * `Syntax.Highlight(words:ignoreCase:)`.
 *
 * The model types live in `./model`; this module only owns the consolidation
 * logic, the shared `Span` tuple, and a small regex-escape helper.
 */

import type { HighlightRule } from './model'

/** A half-open character range `[from, to)` in UTF-16 code units. */
export type Span = [number, number]

/**
 * Escapes a string so it matches literally in a regular expression, mirroring
 * `NSRegularExpression.escapedPattern(for:)`.
 *
 * Notably this does NOT escape `]` or `-`; CotEditor escapes those separately
 * where they matter (inside a character class).
 */
export function escapeRegex(string: string): string {
  return string.replace(/[\\*?+[(){}^$|./]/g, (c) => '\\' + c)
}

/**
 * Consolidates simple word definitions into single regex patterns for performance.
 *
 * Non-regex, end-less highlights are grouped by `ignoreCase` into one regex each;
 * every other highlight is passed through (with an empty `end` normalised away).
 */
export function consolidatingSimpleWords(highlights: HighlightRule[]): HighlightRule[] {
  const result: HighlightRule[] = []
  const words: string[] = []
  const caseInsensitiveWords: string[] = []

  for (const highlight of highlights) {
    if (!highlight.begin) continue

    // treat an empty end the same as no end
    const end = highlight.end && highlight.end.length > 0 ? highlight.end : undefined
    const isRegularExpression = highlight.regularExpression === true

    if (!isRegularExpression && end === undefined) {
      if (highlight.ignoreCase) {
        caseInsensitiveWords.push(highlight.begin)
      } else {
        words.push(highlight.begin)
      }
    } else {
      result.push({ ...highlight, end })
    }
  }

  if (words.length > 0) {
    result.push(highlightFromWords(words, false))
  }
  if (caseInsensitiveWords.length > 0) {
    result.push(highlightFromWords(caseInsensitiveWords, true))
  }

  return result
}

/**
 * Builds a single regex highlight from simple words, considering non-word
 * characters around each word (word boundaries).
 */
export function highlightFromWords(words: string[], ignoreCase: boolean): HighlightRule {
  const rawBoundary = Array.from(
    new Set(
      ('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz' + words.join('')).split(''),
    ),
  )
    .sort()
    .join('')
    .replace(/\s/g, '')

  const boundary = escapeRegex(rawBoundary).replace(/]/g, '\\]').replace(/-/g, '\\-')

  const escapedWords = [...words]
    .sort()
    .reverse() // reverse to precede longer words in the alternation
    .map(escapeRegex)

  return {
    begin: `(?<![${boundary}])(?:${escapedWords.join('|')})(?![${boundary}])`,
    regularExpression: true,
    ignoreCase,
    isMultiline: false,
  }
}
