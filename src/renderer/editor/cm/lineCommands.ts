import {
  EditorSelection,
  type EditorState,
  type SelectionRange,
  type StateCommand,
} from '@codemirror/state'

/**
 * Line- and selection-editing commands that CodeMirror 6 does not provide, kept
 * as pure {@link StateCommand}s so they run headless in tests and against the
 * active editor view alike. Ports of CotEditor's EditorTextView cursor-movement
 * and line-processing actions.
 */

/**
 * Divides a range into per-line content ranges (line start → line-contents end,
 * clamped to the range), mirroring CotEditor's `String.lineContentsRanges(for:)`.
 * A zero-width tail sitting at the very start of a trailing line is dropped, so
 * a selection ending exactly at a line break does not spawn an empty range.
 */
function lineContentRanges(state: EditorState, range: SelectionRange): SelectionRange[] {
  const result: SelectionRange[] = []
  const startLine = state.doc.lineAt(range.from).number
  const endLine = state.doc.lineAt(range.to).number
  for (let number = startLine; number <= endLine; number++) {
    const line = state.doc.line(number)
    const from = Math.max(range.from, line.from)
    const to = Math.min(range.to, line.to)
    if (number > startLine && from === to && from === range.to && from === line.from) continue
    result.push(EditorSelection.range(from, to))
  }
  return result
}

/**
 * Split Selection by Lines: turn each (multi-line) selection into one selection
 * per line covering that line's selected contents. A single-line selection is
 * left untouched.
 */
export const splitSelectionByLines: StateCommand = ({ state, dispatch }) => {
  const ranges: SelectionRange[] = []
  for (const range of state.selection.ranges) {
    ranges.push(...lineContentRanges(state, range))
  }
  const selection = EditorSelection.create(ranges)
  if (selection.eq(state.selection)) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

/** The line the last selected character sits on (the cursor position when empty). */
function lastLineNumber(state: EditorState, range: SelectionRange): number {
  const position = range.empty ? range.to : Math.max(range.from, range.to - 1)
  return state.doc.lineAt(position).number
}

/** Select Line: expand each range to cover the whole contents of its line(s). */
export const selectLine: StateCommand = ({ state, dispatch }) => {
  const ranges = state.selection.ranges.map((range) => {
    const startLine = state.doc.lineAt(range.from)
    const endLine = state.doc.line(lastLineNumber(state, range))
    return EditorSelection.range(startLine.from, endLine.to)
  })
  const selection = EditorSelection.create(ranges)
  if (selection.eq(state.selection)) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

/**
 * Add a cursor at the end of every line the selection spans (one caret per
 * line). Unlike {@link splitSelectionByLines} this collapses to bare cursors
 * rather than keeping each line's contents selected.
 */
export const addCursorPerSelectedLine: StateCommand = ({ state, dispatch }) => {
  const cursors: SelectionRange[] = []
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number
    const endLine = lastLineNumber(state, range)
    if (startLine === endLine) {
      cursors.push(EditorSelection.cursor(range.head))
    } else {
      for (let number = startLine; number <= endLine; number++) {
        cursors.push(EditorSelection.cursor(state.doc.line(number).to))
      }
    }
  }
  const selection = EditorSelection.create(cursors)
  if (selection.eq(state.selection)) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

/**
 * Adds one insertion point on the line above (`direction < 0`) or below the
 * top-/bottom-most cursor, at the same character column. Returns `null` when
 * there is no line in that direction or the caret already exists there.
 */
function addColumnCursor(state: EditorState, direction: 1 | -1): EditorSelection | null {
  const { ranges } = state.selection
  const reference = ranges.reduce((chosen, range) =>
    direction < 0
      ? range.head < chosen.head
        ? range
        : chosen
      : range.head > chosen.head
        ? range
        : chosen,
  )
  const referenceLine = state.doc.lineAt(reference.head)
  const targetNumber = referenceLine.number + direction
  if (targetNumber < 1 || targetNumber > state.doc.lines) return null

  const column = reference.head - referenceLine.from
  const targetLine = state.doc.line(targetNumber)
  const position = Math.min(targetLine.from + column, targetLine.to)
  if (ranges.some((range) => range.empty && range.head === position)) return null

  const nextRanges = [...ranges, EditorSelection.cursor(position)]
  return EditorSelection.create(nextRanges, nextRanges.length - 1)
}

/** Select Column Up (^⇧↑): add an insertion point on the line above. */
export const selectColumnUp: StateCommand = ({ state, dispatch }) => {
  const selection = addColumnCursor(state, -1)
  if (!selection) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}

/** Select Column Down (^⇧↓): add an insertion point on the line below. */
export const selectColumnDown: StateCommand = ({ state, dispatch }) => {
  const selection = addColumnCursor(state, 1)
  if (!selection) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select' }))
  return true
}
