import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import type { Settings } from '@shared/settings/types'

/**
 * Selection-instance highlighting, ported from CotEditor's
 * `highlightInstance`: after a short delay, every other whole-word occurrence of
 * the current word-like selection is given a rounded background so matches stand
 * out. The highlight is debounced by `selectionInstanceHighlightDelay` seconds
 * and cleared the moment the selection (or document) changes.
 */

export interface InstanceHighlightConfig {
  getSettings: () => Settings
}

/** Selection is only mirrored when it is a single, whole word-like token. */
const WORD_LIKE = /^[\p{L}\p{N}_$]+$/u
const WORD_CHAR = '\\p{L}\\p{N}_$'

/** Replaces the set of instance-highlight decorations. */
const setInstances = StateEffect.define<readonly { from: number; to: number }[]>()

const instanceMark = Decoration.mark({ class: 'cm-cot-instance' })

const instanceField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none
  },
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setInstances)) {
        return Decoration.set(
          effect.value.map((range) => instanceMark.range(range.from, range.to)),
          true,
        )
      }
    }
    // any selection or document change invalidates the highlight in-transaction,
    // so the plugin never has to dispatch a clear synchronously during update()
    if (tr.selection || tr.docChanged) return Decoration.none
    return value.map(tr.changes)
  },
  provide: (field) => EditorView.decorations.from(field),
})

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** All whole-word matches of `word`, excluding the one at the active selection. */
function findInstances(
  text: string,
  word: string,
  exclude: { from: number; to: number },
): { from: number; to: number }[] {
  const regex = new RegExp(`(?<![${WORD_CHAR}])${escapeRegExp(word)}(?![${WORD_CHAR}])`, 'gu')
  const ranges: { from: number; to: number }[] = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    const from = match.index
    const to = from + match[0].length
    if (from === exclude.from && to === exclude.to) continue
    ranges.push({ from, to })
  }
  return ranges
}

export function instanceHighlight(config: InstanceHighlightConfig): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      private timer = 0

      constructor(private readonly view: EditorView) {}

      update(update: ViewUpdate): void {
        if (!update.docChanged && !update.selectionSet) return

        // the field self-clears on selection/doc change (see instanceField);
        // here we only cancel any pending highlight and reschedule
        this.clearTimer()

        const settings = config.getSettings()
        if (!settings.highlightSelectionInstance) return

        const sel = update.state.selection
        if (sel.ranges.length !== 1) return
        const range = sel.main
        if (range.empty) return

        const word = update.state.doc.sliceString(range.from, range.to)
        if (!WORD_LIKE.test(word)) return

        const delay = Math.max(0, settings.selectionInstanceHighlightDelay) * 1000
        const view = this.view
        const target = { from: range.from, to: range.to }
        this.timer = window.setTimeout(() => {
          this.timer = 0
          const text = view.state.doc.toString()
          this.dispatch(findInstances(text, word, target))
        }, delay)
      }

      private dispatch(ranges: readonly { from: number; to: number }[]): void {
        try {
          this.view.dispatch({ effects: setInstances.of(ranges) })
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

      destroy(): void {
        this.clearTimer()
      }
    },
  )

  return [instanceField, plugin]
}
