import { type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

/**
 * Draws CotEditor's single page guide: one faint vertical rule at `column`,
 * measured in the editor's monospaced character width from the text's left edge.
 *
 * A plain absolutely-positioned element is appended to the scroller (which is
 * `position: relative` in CM's base theme) and spans the full document height, so
 * it stays put as the view scrolls. Its x-position is re-measured on any geometry
 * change (font size, gutter width, wrapping) and it scrolls horizontally with the
 * text as a child of the scroll content.
 */
export function pageGuide(column: number): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly guide: HTMLElement
      private readonly view: EditorView

      constructor(view: EditorView) {
        this.view = view
        this.guide = document.createElement('div')
        this.guide.className = 'cm-cot-page-guide'
        this.guide.setAttribute('aria-hidden', 'true')
        view.scrollDOM.appendChild(this.guide)
        this.measure(view)
      }

      update(update: ViewUpdate): void {
        if (update.geometryChanged) this.measure(update.view)
      }

      private measure(view: EditorView): void {
        const charWidth = view.defaultCharacterWidth
        // .cm-content sits after the gutters; a .cm-line adds the base left inset
        const line = view.contentDOM.querySelector('.cm-line')
        const linePad = line ? parseFloat(getComputedStyle(line).paddingLeft) || 0 : 6
        const left = view.contentDOM.offsetLeft + linePad + column * charWidth
        this.guide.style.left = `${left}px`
        this.guide.style.height = `${view.contentHeight}px`
      }

      destroy(): void {
        this.guide.remove()
      }
    },
  )
}
