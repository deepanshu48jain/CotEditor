/**
 * The text-find engine — a faithful port of CotEditor's `TextFind.swift`
 * (Packages/EditorCore/Sources/TextFind).
 *
 * Textual mode reimplements the relevant `String.CompareOptions` on top of an
 * index-mapped *fold* of the text (see {@link foldForSearch}): the text is
 * split into chunks (one code point plus its following combining marks, or one
 * code point exactly in literal mode) and every chunk is folded
 * width → diacritics → case. Searching happens with plain `indexOf` over the
 * folded string; matches are mapped back to original UTF-16 offsets through
 * the per-unit index map and must align to chunk boundaries so that a match
 * can never split a surrogate pair or stop between a base character and its
 * combining marks (e.g. the `i` inside `İ`'s case fold `i̇`).
 *
 * Regex mode compiles the ICU pattern via `compileICURegex` and — like
 * CotEditor, which enumerates with `.withTransparentBounds` — always runs the
 * regex over the *whole* text so that lookarounds and `\b` can see beyond the
 * scope edges; matches are then filtered to those fully inside a scope.
 *
 * Documented deviations from the original:
 * - `usesUnicodeBoundaries` (ICU `UREGEX_UWORD`) has no JS equivalent; the
 *   pattern is left as-is, so `\b` keeps JavaScript's ASCII word semantics.
 * - Case folding uses `toLowerCase()` per chunk (as the fold map requires),
 *   not ICU full case folding: `ß` matches `ẞ` but not `ss`/`SS`.
 * - Non-literal canonical equivalence (composed `é` vs `e`+U+0301) is only
 *   emulated when `ignoresDiacritics` is on; NSString's non-literal search
 *   also treats them as equal without any option.
 * - `matchesFullWord` applies to textual mode only (as in CotEditor, where
 *   only `Mode.textual` carries the flag).
 */

import { compileICURegex } from '@shared/syntax/regexTranslate'
import type { FindMatch, FindOptions, Scope } from './types'

// MARK: Folding

/** The option subset that affects {@link foldForSearch}. */
export interface FoldForSearchOptions {
  ignoresDiacritics: boolean
  ignoresWidth: boolean
  ignoresCase: boolean
}

interface FoldOptions extends FoldForSearchOptions {
  /**
   * Literal (scalar-level) chunking: one chunk per code point. Otherwise
   * following combining marks are absorbed into their base chunk
   * (grapheme-level approximation of NSString search).
   */
  literal?: boolean
}

interface Fold {
  folded: string
  /**
   * For each folded UTF-16 unit, the original offset of the start of the
   * source chunk that produced it, or `null` for the identity fold.
   */
  map: number[] | null
  originalLength: number
}

/** Any combining mark (absorbed into the preceding chunk). */
const MARK = /^\p{M}$/u
/** Marks stripped by the diacritic fold (`Mn` — nonspacing marks after NFD). */
const NONSPACING_MARKS = /\p{Mn}+/gu
/** Combining kana voicing marks (U+3099/U+309A) produced by the width fold of ﾞ / ﾟ. */
const KANA_VOICING_MARKS = new Set(['゙', '゚'])

/** Whether the width fold applies to the code point (per CotEditor's port spec). */
function isWidthFoldable(cp: number): boolean {
  return cp === 0x3000 || (cp >= 0xff00 && cp <= 0xffef)
}

function codePointSize(cp: number): number {
  return cp > 0xffff ? 2 : 1
}

/** Builds the index-mapped fold of `text` for textual searching. */
function buildFold(text: string, options: FoldOptions): Fold {
  const { ignoresDiacritics, ignoresWidth, ignoresCase } = options
  const literal = options.literal === true
  if (literal && !ignoresDiacritics && !ignoresWidth && !ignoresCase) {
    // identity fold: plain UTF-16 substring search
    return { folded: text, map: null, originalLength: text.length }
  }

  const pieceTexts: string[] = []
  const pieceStarts: number[] = []
  let i = 0
  while (i < text.length) {
    const cp = text.codePointAt(i) ?? 0
    let size = codePointSize(cp)
    if (!literal) {
      // absorb following combining marks into this chunk
      let j = i + size
      while (j < text.length) {
        const mcp = text.codePointAt(j) ?? 0
        if (!MARK.test(String.fromCodePoint(mcp))) break
        j += codePointSize(mcp)
      }
      size = j - i
    }
    let piece = text.slice(i, i + size)
    if (ignoresWidth && isWidthFoldable(cp)) piece = piece.normalize('NFKC')
    if (ignoresDiacritics && piece.length > 0) {
      piece = piece.normalize('NFD').replace(NONSPACING_MARKS, '')
    }
    if (ignoresCase && piece.length > 0) piece = piece.toLowerCase()
    // compose a width-folded halfwidth voicing mark into the preceding kana
    // (ﾊ + ﾟ -> パ), the way ICU's width transform does
    if (piece.length === 1 && KANA_VOICING_MARKS.has(piece)) {
      const prevIndex = pieceTexts.length - 1
      const prev = prevIndex >= 0 ? pieceTexts[prevIndex] ?? '' : ''
      if (prev.length > 0) {
        const composed = (prev + piece).normalize('NFC')
        if (composed.length === prev.length) {
          pieceTexts[prevIndex] = composed
          piece = ''
        }
      }
    }
    pieceTexts.push(piece)
    pieceStarts.push(i)
    i += size
  }

  const map: number[] = []
  let folded = ''
  for (let p = 0; p < pieceTexts.length; p += 1) {
    const piece = pieceTexts[p] ?? ''
    const start = pieceStarts[p] ?? 0
    for (let k = 0; k < piece.length; k += 1) map.push(start)
    folded += piece
  }
  return { folded, map, originalLength: text.length }
}

/**
 * The index-mapped fold used for textual search: `folded` is the text with the
 * width / diacritic / case folds applied, and `toOriginal` maps an index in
 * the folded string back to the original UTF-16 offset of the chunk that
 * produced it (`folded.length` maps to the text end).
 */
export function foldForSearch(
  text: string,
  options: FoldForSearchOptions,
): { folded: string; toOriginal: (foldedIndex: number) => number } {
  const { folded, map, originalLength } = buildFold(text, options)
  const toOriginal = (foldedIndex: number): number => {
    if (foldedIndex >= folded.length) return originalLength
    if (foldedIndex < 0) return 0
    if (map === null) return foldedIndex
    return map[foldedIndex] ?? originalLength
  }
  return { folded, toOriginal }
}

// MARK: Replacement templates

const UNESCAPES: Record<string, string> = {
  '0': '\0',
  t: '\t',
  n: '\n',
  r: '\r',
  '"': '"',
  "'": "'",
  '\\': '\\',
}

/**
 * Port of `String.unescaped` (StringUtils/String+Escaping.swift): resolves the
 * backslash escapes `\0` `\t` `\n` `\r` `\"` `\'` `\\`; anything else is kept
 * verbatim. Applied to the replacement template *before* `$n` substitution.
 */
export function unescapeReplacement(template: string): string {
  return template.replace(/\\([0tnr"'\\])/g, (_, ch: string) => UNESCAPES[ch] ?? ch)
}

/** Substitutes `$0`…`$9` (and the `$$` escape) from the match's groups. */
function substituteTemplate(template: string, match: FindMatch, text: string): string {
  let out = ''
  let i = 0
  while (i < template.length) {
    const ch = template.charAt(i)
    if (ch !== '$') {
      out += ch
      i += 1
      continue
    }
    const next = template.charAt(i + 1)
    if (next === '$') {
      out += '$'
      i += 2
      continue
    }
    if (next >= '0' && next <= '9') {
      const range = match.groups[next.charCodeAt(0) - 0x30]
      if (range === undefined) {
        out += ch + next // group index beyond the pattern's groups: keep literal
      } else if (range !== null) {
        out += text.slice(range.from, range.to)
      }
      i += 2
      continue
    }
    out += '$'
    i += 1
  }
  return out
}

// MARK: Helpers

/** First index in `[0, count)` for which `predicate` is true (it must be monotonic). */
function lowerBound(count: number, predicate: (index: number) => boolean): number {
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (predicate(mid)) hi = mid
    else lo = mid + 1
  }
  return lo
}

/** Clamps, sorts and merges overlapping/touching scopes; drops empty ones. */
function normalizeScopes(scopes: Scope[], length: number): Scope[] {
  const clamped = scopes
    .map((scope) => {
      const a = Math.max(0, Math.min(scope.from, length))
      const b = Math.max(0, Math.min(scope.to, length))
      return a <= b ? { from: a, to: b } : { from: b, to: a }
    })
    .filter((scope) => scope.to > scope.from)
    .sort((a, b) => a.from - b.from || a.to - b.to)
  const merged: Scope[] = []
  for (const scope of clamped) {
    const last = merged[merged.length - 1]
    if (last !== undefined && scope.from <= last.to) {
      if (scope.to > last.to) last.to = scope.to
    } else {
      merged.push({ from: scope.from, to: scope.to })
    }
  }
  return merged
}

const WORD_CHAR = /[\p{L}\p{N}_]/u

function isWordCodePoint(cp: number | undefined): boolean {
  return cp !== undefined && WORD_CHAR.test(String.fromCodePoint(cp))
}

/** The code point ending at `index` (handling surrogate pairs), if any. */
function codePointBefore(text: string, index: number): number | undefined {
  if (index <= 0 || index > text.length) return undefined
  const trail = text.charCodeAt(index - 1)
  if (trail >= 0xdc00 && trail <= 0xdfff && index >= 2) {
    const lead = text.charCodeAt(index - 2)
    if (lead >= 0xd800 && lead <= 0xdbff) {
      return ((lead - 0xd800) << 10) + (trail - 0xdc00) + 0x10000
    }
  }
  return trail
}

// MARK: TextFind

/**
 * An immutable snapshot of one search: the text, the find string and the
 * options. Matches are computed lazily and cached; create a new instance when
 * any input changes.
 */
export class TextFind {
  readonly text: string
  readonly pattern: string
  readonly options: FindOptions
  /** Normalized (clamped, sorted, merged) search scopes. */
  readonly scopes: Scope[]

  private readonly regex: RegExp | null
  private cachedMatches: FindMatch[] | null = null

  /**
   * - `scopes`: the selected ranges when `options.inSelection`; ignored (the
   *   whole text is searched) otherwise.
   *
   * @throws {RegexCompileError} when `usesRegex` and the pattern is invalid.
   */
  constructor(text: string, pattern: string, options: FindOptions, scopes?: Scope[]) {
    this.text = text
    this.pattern = pattern
    this.options = options
    this.scopes = options.inSelection
      ? normalizeScopes(scopes ?? [], text.length)
      : [{ from: 0, to: text.length }]
    this.regex = options.usesRegex && pattern.length > 0
      ? compileICURegex(pattern, {
          ignoreCase: options.ignoresCase,
          dotAll: options.dotMatchesLineSeparators,
          anchorsMatchLines: options.anchorsMatchLines,
          global: true,
        })
      : null
  }

  /**
   * All matches in the scopes, in ascending order. The array is cached — do
   * not mutate it.
   */
  findAll(): FindMatch[] {
    if (this.cachedMatches === null) {
      this.cachedMatches = this.options.usesRegex
        ? this.computeRegexMatches()
        : this.computeTextualMatches()
    }
    return this.cachedMatches
  }

  /**
   * The nearest match from `fromIndex` — port of `find(in:forward:…)`.
   *
   * Forward search returns the first match starting at or after `fromIndex`
   * (pass the selection end, or the selection start with `includingCurrent`);
   * backward search returns the last match ending at or before it. When
   * `includingCurrent` is false, a zero-length match exactly at `fromIndex`
   * is skipped (the equivalent of CotEditor skipping the match equal to the
   * selection). In-selection search always returns the first/last match, as
   * in the original.
   */
  findNext(
    fromIndex: number,
    forward: boolean,
    includingCurrent = false,
  ): { match: FindMatch; wrapped: boolean } | null {
    const matches = this.findAll()
    const first = matches[0]
    const last = matches[matches.length - 1]
    if (first === undefined || last === undefined) return null

    if (this.options.inSelection) {
      return { match: forward ? first : last, wrapped: false }
    }

    if (forward) {
      let index = lowerBound(matches.length, (i) => (matches[i] as FindMatch).from >= fromIndex)
      const candidate = matches[index]
      if (
        !includingCurrent && candidate !== undefined
        && candidate.from === fromIndex && candidate.to === fromIndex
      ) {
        index += 1
      }
      const found = matches[index]
      if (found !== undefined) return { match: found, wrapped: false }
    } else {
      let index = lowerBound(matches.length, (i) => (matches[i] as FindMatch).to > fromIndex) - 1
      const candidate = matches[index]
      if (
        !includingCurrent && candidate !== undefined
        && candidate.from === fromIndex && candidate.to === fromIndex
      ) {
        index -= 1
      }
      const found = index >= 0 ? matches[index] : undefined
      if (found !== undefined) return { match: found, wrapped: false }
    }

    if (!this.options.wraps) return null
    return { match: forward ? first : last, wrapped: true }
  }

  /**
   * The replacement text for `match`. In regex mode the template's `$0`…`$9`
   * and `$$` are substituted from the match's groups; in textual mode the
   * template is used verbatim. In both, `unescapesReplacement` first resolves
   * `\n` `\t` `\r` `\\` … escapes in the template.
   */
  replacementText(match: FindMatch, template: string): string {
    const resolved = this.options.unescapesReplacement ? unescapeReplacement(template) : template
    if (!this.options.usesRegex) return resolved
    return substituteTemplate(resolved, match, this.text)
  }

  /**
   * Replaces all matches in the scopes. Returns the (ascending,
   * non-overlapping) changes to dispatch as one transaction, and the number
   * of replaced matches.
   */
  replaceAll(template: string): { changes: { from: number; to: number; insert: string }[]; count: number } {
    const matches = this.findAll()
    const changes: { from: number; to: number; insert: string }[] = []
    if (this.options.usesRegex) {
      for (const match of matches) {
        changes.push({ from: match.from, to: match.to, insert: this.replacementText(match, template) })
      }
    } else {
      // textual replacement text is match-independent: resolve it once
      const first = matches[0]
      const insert = first === undefined ? '' : this.replacementText(first, template)
      for (const match of matches) {
        changes.push({ from: match.from, to: match.to, insert })
      }
    }
    return { changes, count: matches.length }
  }

  // MARK: Private

  private computeRegexMatches(): FindMatch[] {
    const out: FindMatch[] = []
    const regex = this.regex
    if (regex === null) return out
    const scopes = this.scopes
    let scopeIndex = 0
    regex.lastIndex = 0
    // run over the whole text (transparent bounds), filter to scope containment
    for (const m of this.text.matchAll(regex)) {
      const from = m.index ?? 0
      const to = from + (m[0] ?? '').length
      while (scopeIndex < scopes.length && (scopes[scopeIndex] as Scope).to < to) scopeIndex += 1
      const scope = scopes[scopeIndex]
      if (scope === undefined) break
      if (scope.from > from) continue // straddles a scope edge or lies in a gap
      out.push({ from, to, groups: buildGroups(m, from, to) })
    }
    return out
  }

  private computeTextualMatches(): FindMatch[] {
    const out: FindMatch[] = []
    const foldOptions: FoldOptions = {
      ignoresDiacritics: this.options.ignoresDiacritics,
      ignoresWidth: this.options.ignoresWidth,
      ignoresCase: this.options.ignoresCase,
      literal: this.options.literal,
    }
    const needle = buildFold(this.pattern, foldOptions).folded
    if (needle.length === 0) return out
    const { folded, map } = buildFold(this.text, foldOptions)
    const originalLength = this.text.length

    const toOriginal = (k: number): number => {
      if (k >= folded.length) return originalLength
      if (map === null) return k
      return map[k] ?? originalLength
    }
    const isChunkBoundary = (k: number): boolean => {
      if (map === null || k <= 0 || k >= folded.length) return true
      return map[k] !== map[k - 1]
    }

    for (const scope of this.scopes) {
      let pos = map === null
        ? scope.from
        : lowerBound(map.length, (k) => (map[k] ?? Number.MAX_SAFE_INTEGER) >= scope.from)
      for (;;) {
        const start = folded.indexOf(needle, pos)
        if (start < 0) break
        const end = start + needle.length
        if (!isChunkBoundary(start) || !isChunkBoundary(end)) {
          pos = start + 1 // fold artifact (e.g. inside İ's `i̇`): try the next unit
          continue
        }
        const from = toOriginal(start)
        const to = toOriginal(end)
        if (from < scope.from) {
          pos = start + 1
          continue
        }
        if (to > scope.to) break // later matches only end later
        if (this.options.matchesFullWord && !this.isFullWord(from, to)) {
          pos = end // CotEditor advances past rejected matches too
          continue
        }
        out.push({ from, to, groups: [{ from, to }] })
        pos = end
      }
    }
    return out
  }

  /** Port of the `^\b.+\b$` full-word check (with transparent bounds). */
  private isFullWord(from: number, to: number): boolean {
    if (from >= to) return false
    const startBoundary = isWordCodePoint(codePointBefore(this.text, from))
      !== isWordCodePoint(this.text.codePointAt(from))
    if (!startBoundary) return false
    return isWordCodePoint(codePointBefore(this.text, to))
      !== isWordCodePoint(this.text.codePointAt(to))
  }
}

function buildGroups(
  m: RegExpMatchArray,
  from: number,
  to: number,
): ({ from: number; to: number } | null)[] {
  const indices = m.indices
  const groups: ({ from: number; to: number } | null)[] = []
  for (let g = 0; g < m.length; g += 1) {
    const range = indices?.[g]
    if (range !== undefined) groups.push({ from: range[0], to: range[1] })
    else groups.push(g === 0 ? { from, to } : null)
  }
  return groups
}
