/**
 * Pure, DOM-free helpers for measuring leading indentation.
 *
 * Shared by the indent-guides and hanging-indent decorations. Kept free of any
 * CodeMirror import so they can be unit-tested headlessly (tests/invisibles.test.ts).
 */

/** The run of SPACE / HORIZONTAL TAB characters at the start of `text`. */
export function leadingWhitespace(text: string): string {
  let i = 0
  while (i < text.length) {
    const code = text.charCodeAt(i)
    if (code === 0x20 || code === 0x09) i += 1
    else break
  }
  return text.slice(0, i)
}

/**
 * Visual column width of the leading whitespace of `text`, expanding tabs to the
 * next `tabWidth` stop (matching CotEditor's indent measurement). Stops at the
 * first non-indent character.
 */
export function leadingWhitespaceColumns(text: string, tabWidth: number): number {
  const width = Math.max(1, Math.floor(tabWidth))
  let col = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0x09) col += width - (col % width)
    else if (code === 0x20) col += 1
    else break
  }
  return col
}
