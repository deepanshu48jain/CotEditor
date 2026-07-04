import { EditorSelection, type Extension, type SelectionRange } from '@codemirror/state'
import { EditorView, keymap, type KeyBinding } from '@codemirror/view'

/**
 * Multi-cursor extras that CodeMirror does not ship out of the box.
 *
 * CM6 already provides Alt-drag rectangular selection and (wired in
 * {@link buildPaneExtensions}) Ctrl-click add-cursor. This module adds the two
 * behaviors CotEditor has that CM lacks:
 *
 *  - **Escape collapses** a multiple selection back to its primary range. The
 *    keybinding only fires when there is more than one range, so a lone cursor
 *    lets Escape fall through to autocomplete / find panels.
 *  - **Multi-line paste distribution**: when the clipboard holds exactly N
 *    lines and there are exactly N cursors/selections, line _i_ is inserted at
 *    cursor _i_ instead of pasting the whole clipboard at every cursor.
 */

/** A minimal range shape so the distribution helper stays DOM-free and testable. */
export interface PasteRange {
  from: number
  to: number
}

/** One replacement produced by {@link distributePaste}. */
export interface DistributedInsert {
  from: number
  to: number
  insert: string
}

/**
 * Splits a clipboard string for multi-cursor distribution: CRLF/CR are
 * normalized to LF, then the text is split on LF. `"a\nb"` → `['a', 'b']`,
 * `"a\nb\n"` → `['a', 'b', '']` (a trailing newline counts as an empty line,
 * matching CodeMirror's `Text.lines`).
 */
export function splitClipboardLines(clipboard: string): string[] {
  return clipboard.replace(/\r\n?/g, '\n').split('\n')
}

/**
 * Computes the per-range inserts for multi-line paste distribution, or `null`
 * when distribution does not apply (fewer than two ranges, or the clipboard
 * line count differs from the range count) so the caller falls back to the
 * default whole-clipboard paste. Lines are matched to ranges in document order.
 */
export function distributePaste(
  clipboard: string,
  ranges: readonly PasteRange[],
): DistributedInsert[] | null {
  if (ranges.length < 2) return null
  const lines = splitClipboardLines(clipboard)
  if (lines.length !== ranges.length) return null

  const ordered = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to)
  return ordered.map((range, index) => ({
    from: range.from,
    to: range.to,
    insert: lines[index] ?? '',
  }))
}

/** Escape: collapse a multiple selection to its primary range (else fall through). */
const collapseToPrimarySelection: KeyBinding = {
  key: 'Escape',
  run: (view) => {
    const { selection } = view.state
    if (selection.ranges.length <= 1) return false
    const main = selection.main
    view.dispatch(
      view.state.update({
        selection: EditorSelection.single(main.anchor, main.head),
        scrollIntoView: true,
      }),
    )
    return true
  },
}

/** Paste handler distributing N clipboard lines across N cursors; else default paste. */
function handleMultiLinePaste(event: ClipboardEvent, view: EditorView): boolean {
  if (view.state.readOnly) return false
  const data = event.clipboardData
  if (!data) return false
  const clipboard = data.getData('text/plain') || data.getData('text/uri-list')
  if (clipboard === '') return false

  const plan = distributePaste(clipboard, view.state.selection.ranges)
  if (plan === null) return false

  event.preventDefault()

  // Non-overlapping, document-ordered changes: track the running offset so each
  // resulting cursor lands at the end of its inserted line (mirrors CotEditor's
  // MultiCursor insertText offset bookkeeping).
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
  return true
}

/** The extension to add to a pane for CotEditor-style multi-cursor extras. */
export function multiCursorSupport(): Extension {
  return [
    keymap.of([collapseToPrimarySelection]),
    EditorView.domEventHandlers({ paste: handleMultiLinePaste }),
  ]
}
