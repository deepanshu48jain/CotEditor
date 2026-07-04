import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

/**
 * Editor decorations for the text finder: `.cm-cot-find-match` marks every
 * match (Highlight All / Find All / incremental search) and
 * `.cm-cot-find-current` marks the current one (the stand-in for CotEditor's
 * bouncing find indicator). The field ships inert in every pane (registered in
 * `buildPaneExtensions`) and is driven by the effects below; highlights
 * persist across selection changes and are mapped through document edits until
 * explicitly replaced or cleared (Find > Remove Highlights).
 */

export interface FindHighlightRange {
  from: number
  to: number
}

/** Replaces the set of all-match highlight decorations. */
export const setFindMatchHighlights = StateEffect.define<readonly FindHighlightRange[]>()

/** Replaces (or clears, with null) the current-match decoration. */
export const setCurrentFindMatch = StateEffect.define<FindHighlightRange | null>()

/** Removes every find decoration. */
export const clearFindHighlightsEffect = StateEffect.define<null>()

const matchMark = Decoration.mark({ class: 'cm-cot-find-match' })
const currentMark = Decoration.mark({ class: 'cm-cot-find-current' })

interface FindHighlightState {
  matches: DecorationSet
  current: DecorationSet
}

const findHighlightField = StateField.define<FindHighlightState>({
  create() {
    return { matches: Decoration.none, current: Decoration.none }
  },
  update(value, tr) {
    let matches = tr.docChanged ? value.matches.map(tr.changes) : value.matches
    let current = tr.docChanged ? value.current.map(tr.changes) : value.current
    for (const effect of tr.effects) {
      if (effect.is(setFindMatchHighlights)) {
        matches = Decoration.set(
          effect.value
            .filter((range) => range.to > range.from)
            .map((range) => matchMark.range(range.from, range.to)),
          true,
        )
      } else if (effect.is(setCurrentFindMatch)) {
        const range = effect.value
        current =
          range !== null && range.to > range.from
            ? Decoration.set([currentMark.range(range.from, range.to)])
            : Decoration.none
      } else if (effect.is(clearFindHighlightsEffect)) {
        matches = Decoration.none
        current = Decoration.none
      }
    }
    if (matches === value.matches && current === value.current) return value
    return { matches, current }
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.matches),
    EditorView.decorations.from(field, (value) => value.current),
  ],
})

const findHighlightTheme = EditorView.baseTheme({
  '.cm-cot-find-match': {
    backgroundColor: 'var(--editor-highlight, rgba(255, 214, 0, 0.35))',
    borderRadius: '2px',
  },
  '.cm-cot-find-current': {
    backgroundColor: 'var(--editor-find-current, rgba(255, 174, 0, 0.55))',
    borderRadius: '2px',
    outline: '1px solid rgba(0, 0, 0, 0.15)',
  },
})

/** Register once per pane (inert while no highlights are set). */
export const findHighlightExtension: Extension = [findHighlightField, findHighlightTheme]

/** Replaces the all-match highlights (optionally the current one with them). */
export function dispatchFindHighlights(
  view: EditorView,
  ranges: readonly FindHighlightRange[],
  current: FindHighlightRange | null = null,
): void {
  view.dispatch({
    effects: [setFindMatchHighlights.of(ranges), setCurrentFindMatch.of(current)],
  })
}

/** Removes every find decoration from the view. */
export function clearFindHighlights(view: EditorView): void {
  view.dispatch({ effects: clearFindHighlightsEffect.of(null) })
}
