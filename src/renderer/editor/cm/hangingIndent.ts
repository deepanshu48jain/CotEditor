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
 * CotEditor's hanging indent: soft-wrapped continuation rows are indented to the
 * first row's leading-whitespace width plus `width` extra columns.
 *
 * Realised as a line decoration setting `padding-left` = base inset + indent and a
 * matching negative `text-indent`, so the first visual row is unshifted while the
 * wrapped rows hang at the indent. The base inset comes from the `--cot-line-pad`
 * CSS variable (see editor-decorations.css) so it stays aligned with the gutter
 * and coexists with the indent-guides background on the same line.
 *
 * `config.tabWidth` and `config.width` are captured at construction; reconfigure
 * (or re-create) the extension when either setting changes.
 */

/** cache keyed by column count so identical indents reuse one line decoration */
const lineCache = new Map<number, Decoration>()

function indentLine(cols: number): Decoration {
  let deco = lineCache.get(cols)
  if (deco === undefined) {
    deco = Decoration.line({
      class: 'cm-cot-hanging-indent',
      attributes: {
        style: `padding-left:calc(var(--cot-line-pad) + ${cols}ch);text-indent:calc(-1 * ${cols}ch)`,
      },
    })
    lineCache.set(cols, deco)
  }
  return deco
}

function buildDecorations(view: EditorView, tabWidth: number, extra: number): DecorationSet {
  const deco: Range<Decoration>[] = []
  const { doc } = view.state
  for (const range of view.visibleRanges) {
    let pos = range.from
    while (pos <= range.to) {
      const line = doc.lineAt(pos)
      const cols = leadingWhitespaceColumns(line.text, tabWidth) + extra
      if (cols > 0 && line.length > 0) deco.push(indentLine(cols).range(line.from))
      if (line.to > range.to) break
      pos = line.to + 1
    }
  }
  return Decoration.set(deco, true)
}

export function hangingIndent(config: { width: number; tabWidth: number }): Extension {
  const tabWidth = Math.max(1, Math.floor(config.tabWidth))
  const extra = Math.max(0, Math.floor(config.width))
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = buildDecorations(view, tabWidth, extra)
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildDecorations(update.view, tabWidth, extra)
        }
      }
    },
    { decorations: (value) => value.decorations },
  )
}
