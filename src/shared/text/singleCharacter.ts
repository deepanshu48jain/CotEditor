/**
 * Whether `text` is exactly one user-perceived character (a single grapheme
 * cluster) — the condition for showing character details in the Document
 * inspector and the Inspect Character popover (Swift: `Character` count == 1).
 */
export function isSingleCharacter(text: string): boolean {
  if (text.length === 0 || text.length > 16) return false
  const segmenter = new Intl.Segmenter()
  const iterator = segmenter.segment(text)[Symbol.iterator]()
  const first = iterator.next()
  if (first.done) return false
  return iterator.next().done === true
}
