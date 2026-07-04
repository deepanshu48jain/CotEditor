import { type Extension, type Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'
import { leadingWhitespaceColumns } from './indentMetrics'

/**
 * Draws faint vertical indent guides at every `tabWidth`-column stop within a
 * line's leading whitespace (CotEditor's "Indent Guides"). Implemented as a line
 * decoration whose repeating-linear-gradient background paints a 1px rule at each
 * indent step, clipped to the width of that line's own indentation.
 *
 * `getTabWidth` is read on every rebuild, so the host should reconfigure (or
 * re-create) this extension when the tabWidth setting changes for an immediate
 * refresh; edits and scrolling refresh it automatically.
 */

/** cache keyed by `${cols}:${tabWidth}` so identical indents reuse one decoration */
const lineCache = new Map<string, Decoration>()

function guideLine(cols: number, tabWidth: number): Decoration {
  const key = `${cols}:${tabWidth}`
  let deco = lineCache.get(key)
  if (deco === undefined) {
    deco = Decoration.line({
      class: 'cm-cot-indent-guides',
      attributes: { style: `--cot-guide-width:${cols}ch;--cot-guide-step:${tabWidth}ch` },
    })
    lineCache.set(key, deco)
  }
  return deco
}

function buildDecorations(view: EditorView, tabWidth: number): DecorationSet {
  const deco: Range<Decoration>[] = []
  const { doc } = view.state
  for (const range of view.visibleRanges) {
    let pos = range.from
    while (pos <= range.to) {
      const line = doc.lineAt(pos)
      const cols = leadingWhitespaceColumns(line.text, tabWidth)
      // only worthwhile once there is at least one full indent level to mark
      if (cols >= tabWidth) deco.push(guideLine(cols, tabWidth).range(line.from))
      if (line.to > range.to) break
      pos = line.to + 1
    }
  }
  return Decoration.set(deco, true)
}

export function indentGuides(getTabWidth: () => number): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = buildDecorations(view, Math.max(1, Math.floor(getTabWidth())))
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged || update.geometryChanged) {
          this.decorations = buildDecorations(update.view, Math.max(1, Math.floor(getTabWidth())))
        }
      }
    },
    { decorations: (value) => value.decorations },
  )
}
