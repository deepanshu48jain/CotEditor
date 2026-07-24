import type { EditorView } from '@codemirror/view'
import type { PrintSpan } from '@shared/text/printHtml'
import { highlightField } from './highlightField'

/**
 * The whole-document syntax spans from a view's decoration set, as flat
 * `{ from, to, type }` records (offsets into the document text, sorted,
 * non-overlapping). Shared by File > Print and Copy as Rich Text.
 *
 * A view without the highlight field (plain text) yields no spans.
 */
export function collectHighlightSpans(view: EditorView | null): PrintSpan[] {
  if (!view) return []
  const spans: PrintSpan[] = []
  try {
    const decorations = view.state.field(highlightField)
    const iter = decorations.iter()
    while (iter.value !== null) {
      const className = (iter.value.spec as { class?: string }).class ?? ''
      const match = /cm-cot-([a-z]+)/.exec(className)
      if (match?.[1]) spans.push({ from: iter.from, to: iter.to, type: match[1] })
      iter.next()
    }
  } catch {
    // view without the highlight field (plain text): no colored spans
  }
  return spans
}
