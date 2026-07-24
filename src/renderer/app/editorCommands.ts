import { EditorSelection, type SelectionRange, type StateCommand } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { deleteCharForward } from '@codemirror/commands'
import { startCompletion } from '@codemirror/autocomplete'
import { Invoke } from '@shared/ipc/channels'
import { parseTheme } from '@shared/theme/model'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands, type CommandHandler } from '@renderer/commands/registry'
import { getActiveView } from '@renderer/editor/activeView'
import { beep, cotInvoke } from '@renderer/app/useWindowState'
import {
  selectColumnDown,
  selectColumnUp,
  selectLine,
  splitSelectionByLines,
} from '@renderer/editor/cm/lineCommands'
import {
  insertPlainText,
  replaceDashes,
  replaceQuotes,
  replaceTextSubstitutions,
  selectEnclosingSymbols,
  selectWord,
  straightenQuotes,
  transformSelectionOrDocument,
} from '@renderer/editor/cm/textCommands'
import {
  richClipboardPayload,
  richClipboardPayloadColored,
  selectedPlainText,
  type RichCopyColors,
  type RichCopyStyle,
} from '@renderer/editor/cm/clipboardCommands'
import { collectHighlightSpans } from '@renderer/editor/cm/highlightSpans'
import { distributePaste } from '@renderer/editor/cm/multiCursor'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { showUnicodeInputPanel } from '@renderer/panels/UnicodeInputPanel'
import { canEditColorCode, showColorCodePanel } from '@renderer/panels/ColorCodePanel'
import {
  focusPaneView,
  focusedKey,
  paneIdFor,
  paneKeys,
  useSplitStore,
} from '@renderer/editor/splitStore'

/**
 * Phase 5 editor + split-view commands.
 *
 * The text commands wrap pure {@link StateCommand}s that run against whichever
 * pane last had focus (see {@link getActiveView}). The split commands mutate the
 * per-document {@link useSplitStore} layout (add / close a pane, cycle focus) and
 * flip the global `splitViewVertical` orientation.
 */

/** Runs a StateCommand against the active view; an EditorView satisfies its target shape. */
function runOnActiveView(command: StateCommand): boolean {
  const view = getActiveView()
  if (!view) return false
  const handled = command(view)
  if (handled) view.focus()
  return handled
}

function editorCommand(command: StateCommand): CommandHandler {
  return {
    run: () => {
      runOnActiveView(command)
    },
    isEnabled: () => getActiveView() !== null,
  }
}

function editableEditorCommand(command: StateCommand): CommandHandler {
  return {
    run: () => {
      runOnActiveView(command)
    },
    isEnabled: activeViewIsEditable,
  }
}

const selectAllText: StateCommand = ({ state, dispatch }) => {
  const selection = EditorSelection.single(0, state.doc.length)
  if (state.selection.eq(selection)) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

function activeViewHasSelection(): boolean {
  return getActiveView()?.state.selection.ranges.some((range) => !range.empty) ?? false
}

function activeViewIsEditable(): boolean {
  const view = getActiveView()
  return view !== null && !view.state.readOnly
}

function copyStyle(view: EditorView): RichCopyStyle {
  const element = (view.dom.querySelector('.cm-scroller') as HTMLElement | null) ?? view.dom
  const computed = window.getComputedStyle(element)
  return {
    fontFamily: computed.fontFamily,
    fontSize: computed.fontSize,
    lineHeight: computed.lineHeight,
  }
}

async function writePlainSelection(view: EditorView): Promise<boolean> {
  const text = selectedPlainText(view.state)
  if (text.length === 0) return false
  const result = await cotInvoke(Invoke.clipboardWrite, { text })
  return result !== false
}

/** Resolve the active theme's colors for a syntax-colored copy, or null. */
async function resolveCopyColors(): Promise<RichCopyColors | null> {
  const themeName = useSyntaxThemeStore.getState().activeTheme
  const raw = (await cotInvoke(Invoke.themeGet, { name: themeName })) as string | null
  if (raw === null) return null
  try {
    const theme = parseTheme(themeName, raw)
    return { text: theme.text, background: theme.background, syntax: theme.syntax }
  } catch {
    return null
  }
}

async function copySelectionWithStyle(view: EditorView): Promise<boolean> {
  const text = selectedPlainText(view.state)
  if (text.length === 0) return false
  const style = copyStyle(view)
  // capture highlight spans + range slices synchronously, before any await:
  // the focused view (and its selection) can change while the theme loads
  const spans = collectHighlightSpans(view)
  const ranges = view.state.selection.ranges
    .filter((range) => !range.empty)
    .map((range) => ({
      from: range.from,
      to: range.to,
      text: view.state.doc.sliceString(range.from, range.to),
    }))
  const colors = await resolveCopyColors()
  const payload =
    spans.length > 0 && colors !== null
      ? richClipboardPayloadColored(ranges, spans, style, colors)
      : richClipboardPayload(text, style)
  const result = await cotInvoke(Invoke.clipboardWrite, payload)
  return result !== false
}

function pasteText(view: EditorView, text: string, distribute: boolean): boolean {
  if (text.length === 0 || view.state.readOnly) return false

  if (distribute) {
    const plan = distributePaste(text, view.state.selection.ranges)
    if (plan !== null) {
      const cursors: SelectionRange[] = []
      let offset = 0
      for (const { from, to, insert } of plan) {
        cursors.push(EditorSelection.cursor(from + offset + insert.length))
        offset += insert.length - (to - from)
      }
      view.dispatch({
        changes: plan.map(({ from, to, insert }) => ({ from, to, insert })),
        selection: EditorSelection.create(cursors),
        userEvent: 'input.paste',
        scrollIntoView: true,
      })
      view.focus()
      return true
    }
  }

  view.dispatch({
    ...view.state.replaceSelection(text),
    scrollIntoView: true,
    userEvent: 'input.paste',
  })
  view.focus()
  return true
}

async function pasteFromClipboard(distribute: boolean): Promise<void> {
  const view = getActiveView()
  if (!view || view.state.readOnly) return
  const text = await cotInvoke(Invoke.clipboardReadText)
  if (typeof text === 'string') pasteText(view, text, distribute)
}

function activeDocId(): string | null {
  return useDocStore.getState().activeDocId
}

/** Number of panes the active document is currently split into (0 with no document). */
function activePaneCount(): number {
  const docId = activeDocId()
  return docId ? paneKeys(docId).length : 0
}

/** Move focus to the next (`delta = 1`) or previous (`-1`) pane, wrapping around. */
function cycleFocus(delta: 1 | -1): void {
  const docId = activeDocId()
  if (!docId) return
  const keys = paneKeys(docId)
  if (keys.length <= 1) return
  const index = keys.indexOf(focusedKey(docId))
  const nextKey = keys[(index + delta + keys.length) % keys.length]!
  useSplitStore.getState().setFocused(docId, nextKey)
  focusPaneView(paneIdFor(docId, nextKey))
}

export function registerEditorCommands(): () => void {
  return registerCommands({
    [Cmd.edit.cut]: {
      run: () => {
        const view = getActiveView()
        if (!view || view.state.readOnly) return
        void writePlainSelection(view).then((copied) => {
          if (copied) deleteCharForward(view)
        })
      },
      isEnabled: () => activeViewIsEditable() && activeViewHasSelection(),
    },
    [Cmd.edit.copy]: {
      run: () => {
        const view = getActiveView()
        if (view) void writePlainSelection(view)
      },
      isEnabled: activeViewHasSelection,
    },
    [Cmd.edit.copyWithStyle]: {
      run: () => {
        const view = getActiveView()
        if (view) void copySelectionWithStyle(view)
      },
      isEnabled: activeViewHasSelection,
    },
    [Cmd.edit.paste]: {
      run: () => void pasteFromClipboard(true),
      isEnabled: activeViewIsEditable,
    },
    [Cmd.edit.pasteExactly]: {
      run: () => void pasteFromClipboard(false),
      isEnabled: activeViewIsEditable,
    },
    [Cmd.edit.delete]: {
      run: () => {
        const view = getActiveView()
        if (!view || view.state.readOnly) return
        if (deleteCharForward(view)) view.focus()
      },
      isEnabled: activeViewIsEditable,
    },
    [Cmd.edit.selectAll]: editorCommand(selectAllText),
    [Cmd.edit.splitSelectionByLines]: editorCommand(splitSelectionByLines),
    [Cmd.edit.selectLine]: editorCommand(selectLine),
    [Cmd.edit.selectWord]: editorCommand(selectWord),
    [Cmd.edit.selectEnclosingSymbols]: editorCommand(selectEnclosingSymbols),
    [Cmd.edit.selectColumnUp]: editorCommand(selectColumnUp),
    [Cmd.edit.selectColumnDown]: editorCommand(selectColumnDown),
    [Cmd.edit.complete]: {
      run: () => {
        const view = getActiveView()
        if (!view) return
        startCompletion(view)
        view.focus()
      },
      isEnabled: () => getActiveView() !== null,
    },
    [Cmd.edit.insertBackslash]: editableEditorCommand(insertPlainText('\\')),
    [Cmd.edit.insertYenMark]: editableEditorCommand(insertPlainText('\u00a5')),
    [Cmd.edit.insertUnicodeCodePoint]: {
      run: () => showUnicodeInputPanel(),
      isEnabled: activeViewIsEditable,
    },
    [Cmd.text.editColorCode]: {
      run: () => showColorCodePanel(),
      isEnabled: canEditColorCode,
    },
    [Cmd.edit.replaceQuotes]: editableEditorCommand(transformSelectionOrDocument(replaceQuotes)),
    [Cmd.edit.straightenQuotes]: editableEditorCommand(
      transformSelectionOrDocument(straightenQuotes),
    ),
    [Cmd.edit.replaceDashes]: editableEditorCommand(transformSelectionOrDocument(replaceDashes)),
    [Cmd.edit.replaceText]: editableEditorCommand(
      transformSelectionOrDocument(replaceTextSubstitutions),
    ),

    [Cmd.view.splitEditor]: {
      run: () => {
        const docId = activeDocId()
        // stays enabled at the pane cap but beeps, as upstream does
        if (docId && useSplitStore.getState().addPane(docId) === null) beep()
      },
      isEnabled: () => activeDocId() !== null,
    },
    [Cmd.view.closeSplitEditor]: {
      run: () => {
        const docId = activeDocId()
        if (docId) useSplitStore.getState().closePane(docId)
      },
      isEnabled: () => activePaneCount() > 1,
    },
    [Cmd.view.toggleSplitOrientation]: {
      run: () => setSetting('splitViewVertical', !getSetting('splitViewVertical')),
    },
    [Cmd.view.focusNextEditor]: {
      run: () => cycleFocus(1),
      isEnabled: () => activePaneCount() > 1,
    },
    [Cmd.view.focusPreviousEditor]: {
      run: () => cycleFocus(-1),
      isEnabled: () => activePaneCount() > 1,
    },
  })
}
