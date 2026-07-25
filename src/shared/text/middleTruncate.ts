/**
 * Middle truncation of a single-line label (AppKit:
 * `NSLineBreakMode.byTruncatingMiddle`, which upstream's file-browser cell sets
 * on its filename text field). CSS `text-overflow: ellipsis` can only truncate
 * at the end, so the head/tail split has to be computed from measured text.
 *
 * Kept free of the DOM so the split can be unit-tested with a synthetic
 * measurer; the renderer supplies a canvas-backed one.
 */

/** measures the rendered width of a string, in CSS pixels */
export type TextMeasurer = (text: string) => number

export const ELLIPSIS = '…'

/**
 * Fit `text` into `maxWidth`, dropping characters from the middle and joining
 * the surviving head and tail with an ellipsis — `Configurations` becomes
 * `Config…tions` rather than `Configurati…`.
 *
 * The kept head is never shorter than the kept tail (AppKit splits at the
 * midpoint and favors the head by a character on odd counts), and at least one
 * character of each end survives as long as `head…tail` fits at all; below that
 * the bare ellipsis is returned, which the caller clips with CSS.
 */
export function middleTruncate(text: string, maxWidth: number, measure: TextMeasurer): string {
  if (text.length === 0) return text
  if (!(maxWidth > 0)) return ELLIPSIS
  if (measure(text) <= maxWidth) return text

  // operate on code points so surrogate pairs are never split in half
  const chars = Array.from(text)
  if (chars.length <= 2) return ELLIPSIS

  const build = (kept: number): string => {
    const head = Math.ceil(kept / 2)
    const tail = kept - head
    return chars.slice(0, head).join('') + ELLIPSIS + (tail > 0 ? chars.slice(chars.length - tail).join('') : '')
  }

  // binary search the largest number of kept characters that still fits
  let low = 2 // one character each side
  let high = chars.length - 1 // one character dropped at minimum
  if (measure(build(low)) > maxWidth) return ELLIPSIS
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (measure(build(mid)) <= maxWidth) low = mid
    else high = mid - 1
  }
  return build(low)
}

/**
 * Wrap a measurer in a memo table. Widths only depend on the string and the
 * font, so a cache keyed by the font string can be reused for every row: a
 * binary search over one name costs ~log2(n) misses and none afterwards.
 */
export function memoizeMeasurer(measure: (font: string, text: string) => number): {
  measurer: (font: string) => TextMeasurer
  clear: () => void
} {
  const caches = new Map<string, Map<string, number>>()
  return {
    measurer: (font: string) => {
      let cache = caches.get(font)
      if (!cache) {
        cache = new Map()
        caches.set(font, cache)
      }
      const table = cache
      return (text: string) => {
        const hit = table.get(text)
        if (hit !== undefined) return hit
        const width = measure(font, text)
        table.set(text, width)
        return width
      }
    },
    clear: () => caches.clear(),
  }
}
