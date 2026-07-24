/**
 * Advanced character-count preparation and unit counting, ported from
 * CotEditor's CharacterCountOptions / `StringProtocol.count(options:)`
 * (Packages/EditorCore/StringUtils). The document is first reduced according
 * to the ignore options, optionally normalized, then measured in the
 * configured unit. Byte counting is not done here — it needs the encoder in
 * the main process (Invoke.textByteCount) — so `countByUnit` returns null for
 * the 'byte' unit and the caller handles it.
 */

import { countGraphemes } from './counting'
import { normalizeUnicode } from './normalization'
import type { UnicodeNormalizationForm as NormalizationForm } from './normalization'
import type { CharacterCountUnit, UnicodeNormalizationForm } from '../settings/types'

export interface PrepareCountOptions {
  countIgnoresNewlines: boolean
  countIgnoresWhitespaces: boolean
  countTreatsConsecutiveWhitespaceAsSingle: boolean
  countNormalizes: boolean
  countNormalizationForm: UnicodeNormalizationForm
}

/**
 * The settings form key is `'nfkcCaseFold'` (capital F) while the
 * normalization module spells it `'nfkcCasefold'`; every other form name is
 * identical, so map only the mismatched one.
 */
function toNormalizationForm(form: UnicodeNormalizationForm): NormalizationForm {
  return form === 'nfkcCaseFold' ? 'nfkcCasefold' : form
}

/** newline set of Swift's `\R` (CR, LF, CRLF, NEL, VT, FF, LS, PS) */
const NEWLINES = new RegExp('[\\n\\r\\u0085\\u000b\\u000c\\u2028\\u2029]', 'g')
/** Cocoa `.whitespaces`: tab plus the Zs category (space separators) */
const HORIZONTAL_WHITESPACE = /[\t\p{Zs}]/gu
const CONSECUTIVE_WHITESPACE = /\s+/gu

/**
 * Reduce `text` for counting, applying (in order) ignore-newlines,
 * ignore-whitespace, collapse-consecutive-whitespace, then normalization.
 * Collapsing is skipped when whitespace is already stripped (matching the
 * Swift `!ignoresWhitespaces` guard, so leftover newlines are not turned into
 * spaces).
 */
export function prepareCountText(text: string, opts: PrepareCountOptions): string {
  let result = text
  if (opts.countIgnoresNewlines) result = result.replace(NEWLINES, '')
  if (opts.countIgnoresWhitespaces) {
    result = result.replace(HORIZONTAL_WHITESPACE, '')
  } else if (opts.countTreatsConsecutiveWhitespaceAsSingle) {
    result = result.replace(CONSECUTIVE_WHITESPACE, ' ')
  }
  if (opts.countNormalizes) {
    result = normalizeUnicode(result, toNormalizationForm(opts.countNormalizationForm))
  }
  return result
}

/**
 * Count `text` in the configured unit. Grapheme clusters use the shared
 * segmenter, Unicode scalars are code points, UTF-16 is the code-unit length.
 * Returns null for 'byte' — that count is produced in the main process.
 */
export function countByUnit(text: string, unit: CharacterCountUnit): number | null {
  switch (unit) {
    case 'graphemeCluster':
      return countGraphemes(text)
    case 'unicodeScalar':
      return [...text].length
    case 'utf16':
      return text.length
    case 'byte':
      return null
  }
}
