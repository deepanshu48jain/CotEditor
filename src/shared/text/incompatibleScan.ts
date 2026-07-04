/**
 * Pure incompatible-character scan (ports IncompatibleCharacter.swift semantics).
 *
 * The heavy lifting — deciding which characters cannot round-trip through a
 * target encoding — is done by the main-side codec (`textCodec.lossyCheck`),
 * because only the main process owns the encoding tables. This module turns that
 * codec output into inspector rows: it resolves each offending character's
 * 1-based line/column from the text and, given a round-trip helper, the string
 * it converts to under the encoding.
 */

/** the shape produced by the main codec's `lossyCheck` (kept structural to avoid a main import) */
export interface LossyChar {
  /** the offending character (a full Unicode code point) */
  char: string
  /** its UTF-16 offset in the source text */
  index: number
}

/** a single incompatible-character row for the Warnings inspector */
export interface IncompatibleCharacterItem {
  /** 1-based line number */
  line: number
  /** 1-based column (UTF-16 units from the line start) */
  column: number
  /** UTF-16 character index in the (LF-normalized) text */
  index: number
  /** the incompatible character */
  char: string
  /** what it becomes after a lossy round-trip; empty when it cannot be produced */
  converted: string
}

/**
 * Resolves line/column (and optional conversion) for each incompatible character.
 *
 * @param text        The text the offsets refer to (should be LF-normalized so
 *                    the offsets match the editor buffer).
 * @param lossyChars  The offending characters from `textCodec.lossyCheck`.
 * @param roundTrip   Optional helper returning the lossy round-trip of a single
 *                    character (encode then decode), or `null` when it fails.
 */
export function scanIncompatibleCharacters(
  text: string,
  lossyChars: readonly LossyChar[],
  roundTrip?: (char: string) => string | null,
): IncompatibleCharacterItem[] {
  if (lossyChars.length === 0) return []

  // single ascending pass over the text, counting LF line breaks
  const sorted = [...lossyChars].sort((a, b) => a.index - b.index)
  const items: IncompatibleCharacterItem[] = []
  let cursor = 0
  let line = 1
  let lineStart = 0
  for (const { char, index } of sorted) {
    while (cursor < index && cursor < text.length) {
      if (text.charCodeAt(cursor) === 0x0a) {
        line += 1
        lineStart = cursor + 1
      }
      cursor += 1
    }
    const converted = roundTrip ? (roundTrip(char) ?? '') : ''
    items.push({ line, column: index - lineStart + 1, index, char, converted })
  }
  return items
}
