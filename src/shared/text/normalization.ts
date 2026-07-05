/**
 * Unicode normalization forms, ported from CotEditor's
 * `String+Normalization.swift` (Packages/EditorCore/Sources/StringUtils).
 *
 * Documented deviations from the original:
 * - `nfkcCasefold` uses `toLocaleLowerCase('und')` where Foundation performs
 *   full Unicode case folding (`.folding(options: .caseInsensitive)`); the
 *   results differ for the few full-folding characters (e.g. U+00DF sharp s
 *   stays as-is here instead of folding to "ss").
 * - `modifiedNFD` re-implements the HFS+ (TN1150) rule — canonical
 *   decomposition except in U+2000-2FFF, U+F900-FAFF and U+2F800-2FAFF —
 *   with the runtime's current Unicode tables instead of the frozen
 *   Unicode 3.2 tables used by `CFStringGetFileSystemRepresentation`.
 * - `modifiedNFC` ports the Swift implementation's explicit exclusion
 *   character list verbatim.
 */

export type UnicodeNormalizationForm =
  | 'nfd'
  | 'nfc'
  | 'nfkd'
  | 'nfkc'
  | 'nfkcCasefold'
  | 'modifiedNFD'
  | 'modifiedNFC'

export const standardNormalizationForms: readonly UnicodeNormalizationForm[] = [
  'nfd',
  'nfc',
  'nfkd',
  'nfkc',
  'nfkcCasefold',
]

export const modifiedNormalizationForms: readonly UnicodeNormalizationForm[] = [
  'modifiedNFD',
  'modifiedNFC',
]

/** `String.normalizing(in:)` */
export function normalizeUnicode(text: string, form: UnicodeNormalizationForm): string {
  switch (form) {
    case 'nfd':
      return text.normalize('NFD')
    case 'nfc':
      return text.normalize('NFC')
    case 'nfkd':
      return text.normalize('NFKD')
    case 'nfkc':
      return text.normalize('NFKC')
    case 'nfkcCasefold':
      return nfkcCasefold(text)
    case 'modifiedNFD':
      return modifiedNFD(text)
    case 'modifiedNFC':
      return modifiedNFC(text)
  }
}

const DEFAULT_IGNORABLES = /\p{Default_Ignorable_Code_Point}+/gu

/**
 * `precomposedStringWithCompatibilityMappingWithCaseFold` — NFKC_Casefold:
 * strip default-ignorable code points, NFKC, case-fold, NFC, strip again.
 */
function nfkcCasefold(text: string): string {
  return text
    .replace(DEFAULT_IGNORABLES, '')
    .normalize('NFKC')
    .toLocaleLowerCase('und')
    .normalize('NFC')
    .replace(DEFAULT_IGNORABLES, '')
}

const HFS_PLUS_DECOMPOSABLE = new RegExp(
  '[^\\u2000-\\u2fff\\uf900-\\ufaff\\u{2f800}-\\u{2faff}]+',
  'gu',
)

/**
 * `decomposedStringWithHFSPlusMapping` — Apple Modified NFD: canonical
 * decomposition except for U+2000-2FFF, U+F900-FAFF, U+2F800-2FAFF.
 */
function modifiedNFD(text: string): string {
  return text.replace(HFS_PLUS_DECOMPOSABLE, (run) => run.normalize('NFD'))
}

/**
 * The composition-exclusion characters of Apple Modified NFC, verbatim from
 * `precomposedStringWithHFSPlusMapping`.
 */
const HFS_PLUS_EXCLUSIONS =
  '\\u0340\\u0341\\u0343\\u0344\\u0374\\u037e\\u0387\\u0958-\\u095f' +
  '\\u09dc\\u09dd\\u09df\\u0a33\\u0a36\\u0a59-\\u0a5b\\u0a5e\\u0b5c\\u0b5d' +
  '\\u0f43\\u0f4d\\u0f52\\u0f57\\u0f5c\\u0f69\\u0f73\\u0f75\\u0f76\\u0f78' +
  '\\u0f81\\u0f93\\u0f9d\\u0fa2\\u0fa7\\u0fac\\u0fb9' +
  '\\u1f71\\u1f73\\u1f75\\u1f77\\u1f79\\u1f7b\\u1f7d\\u1fbb\\u1fbe' +
  '\\u1fc9\\u1fcb\\u1fd3\\u1fdb\\u1fe3\\u1feb\\u1fee\\u1fef\\u1ff9\\u1ffb\\u1ffd' +
  '\\u2000\\u2001\\u2126\\u212a\\u212b\\u2329\\u232a\\u2adc' +
  '\\uf900-\\ufa0d\\ufa10\\ufa12\\ufa15-\\ufa1e\\ufa20\\ufa22\\ufa25\\ufa26' +
  '\\ufa2a-\\ufa6d\\ufa70-\\ufad9' +
  '\\ufb1d\\ufb1f\\ufb2a-\\ufb36\\ufb38-\\ufb3c\\ufb3e\\ufb40\\ufb41' +
  '\\ufb43\\ufb44\\ufb46-\\ufb4e' +
  '\\u{1d15e}-\\u{1d164}\\u{1d1bb}-\\u{1d1c0}\\u{2f800}-\\u{2fa1d}'

const HFS_PLUS_COMPOSABLE = new RegExp(`[^${HFS_PLUS_EXCLUSIONS}]+`, 'gu')

/** `precomposedStringWithHFSPlusMapping` — Apple Modified NFC. */
function modifiedNFC(text: string): string {
  return text.replace(HFS_PLUS_COMPOSABLE, (run) => run.normalize('NFC'))
}
