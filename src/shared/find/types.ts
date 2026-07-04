/**
 * Shared types for the text-find engine — the port of CotEditor's
 * `TextFind.swift` (Packages/EditorCore/Sources/TextFind).
 */

/**
 * The settable options for a text search, mirroring the union of
 * `TextFind.Mode.textual(options:fullWord:)` and
 * `.regularExpression(options:unescapesReplacement:)` plus the `inSelection` /
 * wrap flags CotEditor keeps beside the mode.
 */
export interface FindOptions {
  /** Search with a regular expression instead of textual comparison. */
  usesRegex: boolean
  /** `String.CompareOptions.caseInsensitive` / ICU `.caseInsensitive`. */
  ignoresCase: boolean
  /** Restrict the search to the given scopes (the selected ranges). */
  inSelection: boolean
  /** Wrap around the document end when finding the next/previous match. */
  wraps: boolean
  /** Textual mode only: matches must be whole words (`^\b.+\b$` port). */
  matchesFullWord: boolean
  /** Textual mode: compare exact scalar sequences (`.literal`). */
  literal: boolean
  /** Textual mode: `.diacriticInsensitive` — é matches e. */
  ignoresDiacritics: boolean
  /** Textual mode: `.widthInsensitive` — ａ matches a, ｱ matches ア. */
  ignoresWidth: boolean
  /** Regex mode: `.` also matches line separators (ICU `.dotMatchesLineSeparators`). */
  dotMatchesLineSeparators: boolean
  /** Regex mode: `^` / `$` match at line boundaries (ICU `.anchorsMatchLines`). */
  anchorsMatchLines: boolean
  /** Regex mode: ICU `.useUnicodeWordBoundaries` (approximated; see textFind.ts). */
  usesUnicodeBoundaries: boolean
  /** Regex mode: unescape `\n` `\t` `\r` `\\` … in the replacement template. */
  unescapesReplacement: boolean
}

/**
 * A single match. `groups[0]` is always the whole match; the following entries
 * are the capture groups in order, `null` for groups that did not participate.
 */
export interface FindMatch {
  from: number
  to: number
  groups: ({ from: number; to: number } | null)[]
}

/** A search scope — a selected range when searching in selection. */
export interface Scope {
  from: number
  to: number
}
