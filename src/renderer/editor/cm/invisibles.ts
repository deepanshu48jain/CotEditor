import { type Extension, type Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'

/**
 * Renders CotEditor's "invisible" glyphs (spaces, tabs, line breaks, exotic
 * whitespace and control characters) as a decoration layer over the viewport.
 *
 * The classifier mirrors `Invisible.init?(codeUnit:)` from the original
 * EditorCore/Invisible.swift so the exact same code-unit set is covered. Which
 * glyphs actually draw is driven by the per-category `config` flags, matching
 * the showInvisible* settings.
 *
 * Visible whitespace (space/tab/…) is drawn with a `mark` decoration plus a CSS
 * `::before` overlay so the real character keeps its layout (tab stops stay put).
 * Line breaks are a zero-width `widget` at the line end; control characters are a
 * `replace` widget (they have no meaningful width of their own). All glyphs share
 * the `.cm-cot-invisible` class, coloured via `var(--editor-invisibles)`.
 */

export type InvisibleKind =
  | 'newLine'
  | 'tab'
  | 'space'
  | 'noBreakSpace'
  | 'fullwidthSpace'
  | 'otherWhitespace'
  | 'otherControl'

export interface InvisiblesConfig {
  newLine: boolean
  tab: boolean
  space: boolean
  /** full-width / no-break / other Unicode Zs whitespace */
  whitespace: boolean
  /** C0 / C1 and some invisible format (Cf) control characters */
  control: boolean
}

/**
 * Classify a UTF-16 code unit into an invisible category, or `null` when it is an
 * ordinary visible character. Ported verbatim from `Invisible.init?(codeUnit:)`.
 */
export function classifyInvisible(code: number): InvisibleKind | null {
  // line breaks: LF, CR, NEL, LINE SEPARATOR, PARAGRAPH SEPARATOR
  if (code === 0x000a || code === 0x000d || code === 0x0085 || code === 0x2028 || code === 0x2029) {
    return 'newLine'
  }
  if (code === 0x0009) return 'tab' // HORIZONTAL TABULATION
  if (code === 0x0020) return 'space' // SPACE
  // NO-BREAK SPACE, FIGURE SPACE, NARROW NO-BREAK SPACE
  if (code === 0x00a0 || code === 0x2007 || code === 0x202f) return 'noBreakSpace'
  if (code === 0x3000) return 'fullwidthSpace' // IDEOGRAPHIC SPACE
  // various width spaces (Zs) + MEDIUM MATHEMATICAL SPACE
  if ((code >= 0x2000 && code <= 0x200a) || code === 0x205f) return 'otherWhitespace'
  // C0 (0x00–0x1F) and C1 (0x7F–0x9F) plus assorted invisible format controls (Cf)
  if (
    (code >= 0x0000 && code <= 0x001f) ||
    (code >= 0x007f && code <= 0x009f) ||
    code === 0x200b ||
    code === 0x200c ||
    code === 0x2060 ||
    code === 0xfeff ||
    code === 0x061c ||
    (code >= 0x200e && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x206f) ||
    (code >= 0x2061 && code <= 0x2065) ||
    (code >= 0xfff9 && code <= 0xfffb)
  ) {
    return 'otherControl'
  }
  return null
}

/** Is this category enabled by the given config flags? */
function isEnabled(kind: InvisibleKind, config: InvisiblesConfig): boolean {
  switch (kind) {
    case 'newLine':
      return config.newLine
    case 'tab':
      return config.tab
    case 'space':
      return config.space
    case 'noBreakSpace':
    case 'fullwidthSpace':
    case 'otherWhitespace':
      return config.whitespace
    case 'otherControl':
      return config.control
  }
}

/** A glyph that stands in for an invisible character (line break / control). */
class InvisibleWidget extends WidgetType {
  constructor(
    readonly glyph: string,
    readonly cls: string,
  ) {
    super()
  }

  override eq(other: InvisibleWidget): boolean {
    return other.glyph === this.glyph && other.cls === this.cls
  }

  override toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = this.cls
    span.textContent = this.glyph
    span.setAttribute('aria-hidden', 'true')
    return span
  }

  override ignoreEvent(): boolean {
    return false
  }
}

// ↩ U+21A9 DOWNWARDS ARROW WITH TIP LEFTWARDS — matches upstream's
// `Invisible.newLine.symbol` (EditorCore/Invisible/Invisible.swift).
const newlineDeco = Decoration.widget({
  widget: new InvisibleWidget('↩', 'cm-cot-invisible cm-cot-i-newLine'),
  side: 1,
})

// � U+FFFD REPLACEMENT CHARACTER — upstream's `Invisible.otherControl.symbol`,
// drawn there as a "?" inside a diamond (Invisible+Path.swift).
const controlDeco = Decoration.replace({
  widget: new InvisibleWidget('�', 'cm-cot-invisible cm-cot-i-control'),
})

/** One reusable mark decoration per whitespace category (the glyph is CSS-supplied). */
const markCache = new Map<InvisibleKind, Decoration>()

function markFor(kind: InvisibleKind): Decoration {
  let mark = markCache.get(kind)
  if (mark === undefined) {
    mark = Decoration.mark({
      class: `cm-cot-invisible cm-cot-invisible-mark cm-cot-i-${kind}`,
    })
    markCache.set(kind, mark)
  }
  return mark
}

function buildDecorations(view: EditorView, config: InvisiblesConfig): DecorationSet {
  const deco: Range<Decoration>[] = []
  const { doc } = view.state
  const lineCount = doc.lines

  // line breaks: one trailing widget per line boundary in the viewport
  if (config.newLine) {
    for (const range of view.visibleRanges) {
      let pos = range.from
      while (pos <= range.to) {
        const line = doc.lineAt(pos)
        if (line.number < lineCount) deco.push(newlineDeco.range(line.to))
        if (line.to > range.to) break
        pos = line.to + 1
      }
    }
  }

  // whitespace + control characters, scanned per visible range
  const scanControl = config.control
  const scanWhitespace = config.tab || config.space || config.whitespace
  if (scanControl || scanWhitespace) {
    for (const range of view.visibleRanges) {
      const text = doc.sliceString(range.from, range.to)
      for (let i = 0; i < text.length; i += 1) {
        const kind = classifyInvisible(text.charCodeAt(i))
        if (kind === null || kind === 'newLine') continue
        if (!isEnabled(kind, config)) continue
        const pos = range.from + i
        if (kind === 'otherControl') deco.push(controlDeco.range(pos, pos + 1))
        else deco.push(markFor(kind).range(pos, pos + 1))
      }
    }
  }

  return Decoration.set(deco, true)
}

/**
 * Build the invisibles decoration layer. Returns an empty extension when nothing
 * is enabled so the plugin cost disappears entirely for the common case.
 */
export function invisibles(config: InvisiblesConfig): Extension {
  if (!config.newLine && !config.tab && !config.space && !config.whitespace && !config.control) {
    return []
  }
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = buildDecorations(view, config)
      }

      update(update: ViewUpdate): void {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = buildDecorations(update.view, config)
        }
      }
    },
    { decorations: (value) => value.decorations },
  )
}
