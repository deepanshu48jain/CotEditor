import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import type { SyntaxTermType } from '@shared/syntax/model'

/**
 * The CodeMirror decoration layer for syntax highlighting.
 *
 * A single {@link StateField} holds the current {@link DecorationSet}. New parse
 * results arrive as a {@link setHighlights} effect carrying prioritized,
 * non-overlapping spans (the merged output of the highlight parser). Between
 * parses the field maps its decorations through document changes so highlights
 * track edits until the next parse replaces them — the {@link SyntaxController}
 * pre-maps freshly parsed spans through the edits that landed while its worker
 * was busy, so the hand-off is seamless.
 *
 * Each span's class is `cm-cot-<type>`; the color comes from the theme's
 * `--cot-<type>` CSS variable via the stylesheet from `syntaxHighlightCss()`.
 */

/** One highlighted range: the same shape as the parser's `MergedHighlight`. */
export interface HighlightSpan {
  from: number
  to: number
  type: SyntaxTermType
}

/** Replaces the whole decoration set with a freshly parsed batch of spans. */
export const setHighlights = StateEffect.define<readonly HighlightSpan[]>()

/** One reusable mark decoration per term type (classes are stable). */
const markCache = new Map<string, Decoration>()

function markFor(type: string): Decoration {
  let mark = markCache.get(type)
  if (mark === undefined) {
    mark = Decoration.mark({ class: `cm-cot-${type}` })
    markCache.set(type, mark)
  }
  return mark
}

function buildDecorations(spans: readonly HighlightSpan[]): DecorationSet {
  const ranges = []
  for (const span of spans) {
    // mark decorations may not be empty; the parser can emit zero-width spans
    if (span.to <= span.from) continue
    ranges.push(markFor(span.type).range(span.from, span.to))
  }
  // spans arrive sorted by `from`, but sort defensively (Decoration.set requires it)
  return Decoration.set(ranges, true)
}

export const highlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none
  },
  update(decorations, tr) {
    let next = decorations.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setHighlights)) next = buildDecorations(effect.value)
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** The extension to add to a pane to render syntax highlights. */
export const highlightExtension: Extension = highlightField

/** Pushes a new batch of parsed spans into a view. */
export function dispatchHighlights(view: EditorView, spans: readonly HighlightSpan[]): void {
  view.dispatch({ effects: setHighlights.of(spans) })
}
