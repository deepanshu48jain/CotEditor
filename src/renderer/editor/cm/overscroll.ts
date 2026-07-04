import { type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

/**
 * CotEditor's overscroll: adds bottom padding to the content equal to
 * `rate` × the visible editor height (rate 0…1), so the last line can be scrolled
 * up toward the top of the viewport.
 *
 * The padding is written directly onto `.cm-content` and re-measured on geometry
 * changes. It only writes when the value actually changes, so it never feeds a
 * measure loop.
 */
export function overscroll(rate: number): Extension {
  const clamped = Math.max(0, Math.min(1, rate))
  if (clamped === 0) return []
  return ViewPlugin.fromClass(
    class {
      private readonly view: EditorView
      private last = -1

      constructor(view: EditorView) {
        this.view = view
        this.apply(view)
      }

      update(update: ViewUpdate): void {
        if (update.geometryChanged) this.apply(update.view)
      }

      private apply(view: EditorView): void {
        const pad = Math.round(clamped * view.scrollDOM.clientHeight)
        if (pad === this.last) return
        this.last = pad
        view.contentDOM.style.paddingBottom = `${pad}px`
      }

      destroy(): void {
        this.view.contentDOM.style.paddingBottom = ''
      }
    },
  )
}
