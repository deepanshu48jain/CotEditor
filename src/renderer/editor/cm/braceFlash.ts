import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { matchBrackets } from '@codemirror/language'
import type { Settings } from '@shared/settings/types'

/**
 * Transient matching-bracket flash, ported from CotEditor's
 * `highlightMatchingSymbol` (`showFindIndicator`): rather than a persistent
 * highlight, the matching bracket flashes briefly (~300 ms) whenever the caret
 * lands just after — or just before — a bracket, then fades.
 *
 * The flash lives in its own decoration field toggled by {@link setFlash}; a
 * view plugin watches selection / document changes, finds the match with
 * `matchBrackets`, and schedules the show/hide transactions (dispatching outside
 * the update via a microtask, since a plugin may not dispatch synchronously).
 */

export interface BraceFlashConfig {
  getSettings: () => Settings
}

const FLASH_DURATION_MS = 300
const BRACKETS = '()[]{}'

/** Sets (or clears, with `null`) the single flashed bracket range. */
const setFlash = StateEffect.define<{ from: number; to: number } | null>()

const flashMark = Decoration.mark({ class: 'cm-cot-brace-flash' })

const flashField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none
  },
  update(value, tr) {
    let next = value.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setFlash)) {
        next = effect.value ? Decoration.set([flashMark.range(effect.value.from, effect.value.to)]) : Decoration.none
      }
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** The matching-bracket range to flash for the current caret, or `null`. */
function flashTarget(state: EditorView['state']): { from: number; to: number } | null {
  const sel = state.selection.main
  if (!sel.empty) return null
  const pos = sel.head

  // prefer the bracket just before the caret (e.g. right after typing `}`)
  let match = pos > 0 ? matchBrackets(state, pos, -1, { brackets: BRACKETS }) : null
  if (!match || !match.matched || !match.end) {
    match = pos < state.doc.length ? matchBrackets(state, pos, 1, { brackets: BRACKETS }) : null
  }
  if (match && match.matched && match.end) return { from: match.end.from, to: match.end.to }
  return null
}

export function braceFlash(config: BraceFlashConfig): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      private timer = 0
      private lastKey: string | null = null

      constructor(private readonly view: EditorView) {}

      update(update: ViewUpdate): void {
        if (!config.getSettings().highlightBraces) {
          this.reset()
          return
        }
        if (!update.docChanged && !update.selectionSet) return

        const target = flashTarget(update.state)
        const key = target ? `${target.from}:${target.to}` : null
        if (key === this.lastKey) return
        this.lastKey = key
        if (!target) return

        this.clearTimer()
        const view = this.view
        void Promise.resolve().then(() => this.dispatch(view, target))
        this.timer = window.setTimeout(() => {
          this.timer = 0
          this.dispatch(view, null)
        }, FLASH_DURATION_MS)
      }

      private dispatch(view: EditorView, value: { from: number; to: number } | null): void {
        try {
          view.dispatch({ effects: setFlash.of(value) })
        } catch {
          // view may have been torn down between scheduling and firing
        }
      }

      private clearTimer(): void {
        if (this.timer !== 0) {
          clearTimeout(this.timer)
          this.timer = 0
        }
      }

      private reset(): void {
        this.clearTimer()
        if (this.lastKey !== null) {
          this.lastKey = null
          const view = this.view
          void Promise.resolve().then(() => this.dispatch(view, null))
        }
      }

      destroy(): void {
        this.clearTimer()
      }
    },
  )

  return [flashField, plugin]
}
