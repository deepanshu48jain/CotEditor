/**
 * Line ending detection and conversion (ports LineEnding.swift semantics).
 * The editor buffer is always LF-normalized; the document's LineEnding is
 * reapplied on save.
 */

import { LINE_ENDING_CHARS, type LineEnding } from '@shared/documents/types'

/** any of the six line endings (LF, CR, CRLF, NEL, LS, PS); CRLF before the lone CR */
const ANY_LINE_ENDING = /\r\n|[\n\r\u0085\u2028\u2029]/
const NON_LF_LINE_ENDINGS = /\r\n|[\r\u0085\u2028\u2029]/g

const CHAR_TO_LINE_ENDING = new Map<string, LineEnding>(
  (Object.entries(LINE_ENDING_CHARS) as [LineEnding, string][]).map(([le, chars]) => [chars, le]),
)

/** the line ending of the first line break in the text; fallback when there is none */
export function detectLineEnding(text: string, fallback: LineEnding): LineEnding {
  const match = ANY_LINE_ENDING.exec(text)
  if (!match) return fallback
  return CHAR_TO_LINE_ENDING.get(match[0]) ?? fallback
}

/** converts all six line-ending forms to LF */
export function normalizeToLF(text: string): string {
  return text.replace(NON_LF_LINE_ENDINGS, '\n')
}

/** converts LF-normalized text to the given line ending */
export function denormalize(text: string, lineEnding: LineEnding): string {
  if (lineEnding === 'lf') return text
  return text.replace(/\n/g, LINE_ENDING_CHARS[lineEnding])
}
