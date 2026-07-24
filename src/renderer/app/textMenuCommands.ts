import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands, type CommandHandler } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { getActiveView } from '@renderer/editor/activeView'
import {
  transformSelectionOrDocument,
} from '@renderer/editor/cm/textCommands'
import { getSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { activeMeta } from '@renderer/app/stores/docStore'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { resolveIndentOptions } from '@renderer/editor/cm/modeOptions'
import type { EditPlan, TextRange } from '@shared/text/editPlan'
import {
  deleteDuplicateLine,
  deleteLine,
  duplicateLine,
  joinLinesAfter,
  moveLineDown,
  moveLineUp,
  reverseLines,
  shuffleLines,
  sortLinesAscending,
  trimTrailingWhitespace,
} from '@shared/text/lineProcessing'
import { convertIndentation, indent, outdent, type IndentStyle } from '@shared/text/indentation'
import { commentOut, toggleComment, uncomment } from '@shared/text/commenting'
import { surround } from '@shared/text/editing'
import {
  decodeURL,
  encodeURL,
  exchangeFullwidth,
  exchangeHalfwidth,
  fullwidthRoman,
  halfwidthRoman,
  localizedCapitalized,
  localizedLowercase,
  localizedUppercase,
} from '@shared/text/transform'
import {
  modifiedNormalizationForms,
  normalizeUnicode,
  standardNormalizationForms,
  type UnicodeNormalizationForm,
} from '@shared/text/normalization'
import { showSortByPatternDialog } from '@renderer/panels/SortByPatternDialog'
import { showCustomSurroundDialog } from '@renderer/panels/CustomSurroundDialog'

/**
 * The Text menu (Swift: EditorTextView's line-processing, transformation,
 * indentation, and commenting actions). Each command bridges the pure
 * algorithms in `@shared/text/*` to the focused editor view: line/indent
 * operations produce an {@link EditPlan} over the whole document, transforms
 * run on the selection (or whole document), and commenting resolves the active
 * syntax's delimiters.
 */

function activeEditable(): EditorView | null {
  const view = getActiveView()
  return view && !view.state.readOnly ? view : null
}

/** apply an EditPlan (whole-document coordinates) to the focused view */
function applyPlan(view: EditorView, plan: EditPlan | null): boolean {
  if (!plan || plan.changes.length === 0) return false
  const selection =
    plan.selections && plan.selections.length > 0
      ? EditorSelection.create(plan.selections.map(([from, to]) => EditorSelection.range(from, to)))
      : undefined
  view.dispatch({
    changes: plan.changes,
    selection,
    scrollIntoView: true,
    userEvent: 'input',
  })
  view.focus()
  return true
}

/** the focused view's selected ranges as plan TextRanges (whole doc when empty) */
function selectionRanges(view: EditorView): TextRange[] {
  const ranges = view.state.selection.ranges
    .filter((range) => !range.empty)
    .map((range): TextRange => [range.from, range.to])
  return ranges.length > 0 ? ranges : [[view.state.selection.main.head, view.state.selection.main.head]]
}

/** whole-document range (line ops that operate on a single contiguous scope) */
function fullRange(view: EditorView): TextRange {
  const main = view.state.selection.main
  return main.empty ? [0, view.state.doc.length] : [main.from, main.to]
}

/** a line-plan command: fn(text, ranges) -> EditPlan | null */
function linePlanCommand(fn: (text: string, ranges: readonly TextRange[]) => EditPlan | null): CommandHandler {
  return {
    run: () => {
      const view = activeEditable()
      if (view) applyPlan(view, fn(view.state.doc.toString(), selectionRanges(view)))
    },
    isEnabled: () => activeEditable() !== null,
  }
}

/** a scope-plan command: fn(text, range) -> EditPlan | null (sort/reverse/shuffle) */
function scopePlanCommand(fn: (text: string, range: TextRange) => EditPlan | null): CommandHandler {
  return {
    run: () => {
      const view = activeEditable()
      if (view) applyPlan(view, fn(view.state.doc.toString(), fullRange(view)))
    },
    isEnabled: () => activeEditable() !== null,
  }
}

function transformCommand(transform: (text: string) => string): CommandHandler {
  return {
    run: () => {
      const view = activeEditable()
      if (view) transformSelectionOrDocument(transform)(view)
    },
    isEnabled: () => activeEditable() !== null,
  }
}

/** commenting needs the syntax delimiters; fetch (async) then apply */
function commentCommand(kind: 'toggle' | 'inline' | 'block' | 'uncomment'): CommandHandler {
  return {
    run: () => {
      const view = activeEditable()
      const name = activeMeta()?.syntaxName
      if (!view || !name) return
      void useSyntaxThemeStore
        .getState()
        .getSyntax(name)
        .then((syntax) => {
          if (!syntax) return
          const target = getActiveView()
          if (!target || target.state.readOnly) return
          const text = target.state.doc.toString()
          const ranges = selectionRanges(target)
          const spacer = getSetting('appendsCommentSpacer')
          const tabWidth = getSetting('tabWidth')
          const location = { type: 'afterIndent' as const, tabWidth }
          let plan: EditPlan | null = null
          switch (kind) {
            case 'toggle':
              plan = toggleComment(text, syntax.comment, ranges, {
                appendsSpacer: spacer,
                afterIndent: true,
                tabWidth,
              })
              break
            case 'inline':
              plan = commentOut(text, 'inline', syntax.comment, spacer, ranges, location)
              break
            case 'block':
              plan = commentOut(text, 'block', syntax.comment, spacer, ranges, location)
              break
            case 'uncomment':
              plan = uncomment(text, syntax.comment, spacer, ranges)
              break
          }
          applyPlan(target, plan)
        })
    },
    isEnabled: () => activeEditable() !== null && (activeMeta()?.syntaxName ?? null) !== null,
  }
}

/**
 * The active document's effective indentation (per-Mode override, else the
 * global Edit setting), resolved async because the syntax may need loading —
 * the same pattern the comment commands use. Keeps Text › Shift/Convert
 * consistent with what typing Tab inserts.
 */
async function activeIndent(): Promise<{ style: IndentStyle; width: number }> {
  const settings = useSettingsStore.getState().settings
  const name = activeMeta()?.syntaxName ?? null
  const syntax = name ? await useSyntaxThemeStore.getState().getSyntax(name) : null
  const { useSpaces, width } = resolveIndentOptions(settings, syntax)
  return { style: useSpaces ? 'space' : 'tab', width }
}

function surroundCommand(open: string, close: string): CommandHandler {
  return {
    run: () => {
      const view = activeEditable()
      if (!view) return
      const ranges = view.state.selection.ranges
        .filter((r) => !r.empty)
        .map((r): TextRange => [r.from, r.to])
      if (ranges.length === 0) return
      applyPlan(view, surround(view.state.doc.toString(), ranges, open, close))
    },
    isEnabled: () => {
      const view = activeEditable()
      return view !== null && view.state.selection.ranges.some((r) => !r.empty)
    },
  }
}

export function registerTextMenuCommands(): () => void {
  const disposeCommands = registerCommands({
    // Comment
    [Cmd.text.toggleComment]: commentCommand('toggle'),
    [Cmd.text.inlineComment]: commentCommand('inline'),
    [Cmd.text.blockComment]: commentCommand('block'),
    [Cmd.text.uncomment]: commentCommand('uncomment'),

    // Indentation
    [Cmd.text.shiftRight]: {
      run: () => {
        if (!activeEditable()) return
        void activeIndent().then(({ style, width }) => {
          const view = activeEditable()
          if (view) applyPlan(view, indent(view.state.doc.toString(), style, width, selectionRanges(view)))
        })
      },
      isEnabled: () => activeEditable() !== null,
    },
    [Cmd.text.shiftLeft]: {
      run: () => {
        if (!activeEditable()) return
        void activeIndent().then(({ style, width }) => {
          const view = activeEditable()
          if (view) applyPlan(view, outdent(view.state.doc.toString(), style, width, selectionRanges(view)))
        })
      },
      isEnabled: () => activeEditable() !== null,
    },
    [Cmd.text.convertIndentationToSpaces]: {
      run: () => {
        if (!activeEditable()) return
        void activeIndent().then(({ width }) => {
          const view = activeEditable()
          if (view) applyPlan(view, convertIndentation(view.state.doc.toString(), 'space', width, selectionRanges(view)))
        })
      },
      isEnabled: () => activeEditable() !== null,
    },
    [Cmd.text.convertIndentationToTabs]: {
      run: () => {
        if (!activeEditable()) return
        void activeIndent().then(({ width }) => {
          const view = activeEditable()
          if (view) applyPlan(view, convertIndentation(view.state.doc.toString(), 'tab', width, selectionRanges(view)))
        })
      },
      isEnabled: () => activeEditable() !== null,
    },

    // Surround Selection With
    [Cmd.text.surroundSingleQuotes]: surroundCommand("'", "'"),
    [Cmd.text.surroundDoubleQuotes]: surroundCommand('"', '"'),
    [Cmd.text.surroundParentheses]: surroundCommand('(', ')'),
    [Cmd.text.surroundBraces]: surroundCommand('{', '}'),
    [Cmd.text.surroundBrackets]: surroundCommand('[', ']'),
    [Cmd.text.surroundCustom]: {
      run: () => {
        const view = activeEditable()
        if (view && view.state.selection.ranges.some((r) => !r.empty)) showCustomSurroundDialog()
      },
      isEnabled: () => {
        const view = activeEditable()
        return view !== null && view.state.selection.ranges.some((r) => !r.empty)
      },
    },
    [Cmd.text.trimTrailingWhitespace]: {
      run: () => {
        const view = activeEditable()
        if (view) applyPlan(view, trimTrailingWhitespace(view.state.doc.toString(), false, selectionRanges(view)))
      },
      isEnabled: () => activeEditable() !== null,
    },

    // Lines
    [Cmd.text.moveLineUp]: linePlanCommand(moveLineUp),
    [Cmd.text.moveLineDown]: linePlanCommand(moveLineDown),
    [Cmd.text.sortLines]: scopePlanCommand((text, range) => sortLinesAscending(text, range)),
    [Cmd.text.sortLinesByPattern]: {
      run: () => {
        if (activeEditable()) showSortByPatternDialog()
      },
      isEnabled: () => activeEditable() !== null,
    },
    [Cmd.text.reverseLines]: scopePlanCommand((text, range) => reverseLines(text, range)),
    [Cmd.text.shuffleLines]: scopePlanCommand((text, range) => shuffleLines(text, range)),
    [Cmd.text.deleteDuplicateLines]: linePlanCommand(deleteDuplicateLine),
    [Cmd.text.duplicateLine]: linePlanCommand((text, ranges) => duplicateLine(text, ranges, '\n')),
    [Cmd.text.deleteLine]: linePlanCommand(deleteLine),
    [Cmd.text.joinLines]: linePlanCommand((text, ranges) => joinLinesAfter(text, ranges)),

    // Transformations
    [Cmd.text.makeUpperCase]: transformCommand((t) => localizedUppercase(t)),
    [Cmd.text.makeLowerCase]: transformCommand((t) => localizedLowercase(t)),
    [Cmd.text.capitalize]: transformCommand((t) => localizedCapitalized(t)),
    [Cmd.text.convertToFullWidth]: transformCommand(exchangeFullwidth),
    [Cmd.text.convertToHalfWidth]: transformCommand(exchangeHalfwidth),
    [Cmd.text.convertAlphanumericToFullWidth]: transformCommand(fullwidthRoman),
    [Cmd.text.convertAlphanumericToHalfWidth]: transformCommand(halfwidthRoman),
    [Cmd.text.urlEncode]: transformCommand(encodeURL),
    [Cmd.text.urlDecode]: transformCommand(decodeURL),
  })

  // Unicode Normalization dynamic submenu — the five standard forms, then the
  // two Apple-modified forms, separated as in CotEditor's Normalization menu.
  const normalizationItem = (form: UnicodeNormalizationForm): ResolvedMenuEntry => ({
    kind: 'item',
    id: `normalize:${form}`,
    title: NORMALIZATION_TITLES[form] ?? form,
    enabled: activeEditable() !== null,
    onSelect: () => {
      const view = activeEditable()
      if (view) transformSelectionOrDocument((t) => normalizeUnicode(t, form))(view)
    },
  })
  const disposeNormalization = registerDynamicMenu('unicodeNormalization', (): ResolvedMenuEntry[] => [
    ...standardNormalizationForms.map(normalizationItem),
    { kind: 'separator' },
    ...modifiedNormalizationForms.map(normalizationItem),
  ])

  return () => {
    disposeCommands()
    disposeNormalization()
  }
}

const NORMALIZATION_TITLES: Partial<Record<UnicodeNormalizationForm, string>> = {
  nfc: 'NFC',
  nfd: 'NFD',
  nfkc: 'NFKC',
  nfkd: 'NFKD',
  nfkcCasefold: 'NFKC Casefold',
  modifiedNFC: 'Modified NFC',
  modifiedNFD: 'Modified NFD',
}
