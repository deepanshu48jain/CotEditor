import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state'
import {
  addCursorPerSelectedLine,
  selectColumnDown,
  selectLine,
  splitSelectionByLines,
} from '../src/renderer/editor/cm/lineCommands'
import { distributePaste, splitClipboardLines } from '../src/renderer/editor/cm/multiCursor'

/** Headless state that permits multiple selection ranges (as the pane does). */
function stateWith(doc: string, selection: EditorSelection): EditorState {
  return EditorState.create({
    doc,
    selection,
    extensions: [EditorState.allowMultipleSelections.of(true)],
  })
}

/** Run a StateCommand, returning the resulting state (or null when it declined). */
function apply(
  command: (target: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean,
  state: EditorState,
): { handled: boolean; next: EditorState | null } {
  let next: EditorState | null = null
  const handled = command({ state, dispatch: (tr) => (next = tr.state) })
  return { handled, next }
}

const spans = (state: EditorState) => state.selection.ranges.map((r) => [r.from, r.to])

describe('splitSelectionByLines', () => {
  it('splits a whole-document multi-line selection into one range per line', () => {
    const doc = 'foo\nbar\nbaz'
    const { handled, next } = apply(
      splitSelectionByLines,
      stateWith(doc, EditorSelection.single(0, doc.length)),
    )
    expect(handled).toBe(true)
    expect(next).not.toBeNull()
    expect(next!.selection.ranges.length).toBe(3)
    expect(spans(next!)).toEqual([
      [0, 3],
      [4, 7],
      [8, 11],
    ])
  })

  it('clamps each line range to the selection and drops the empty trailing line', () => {
    // "foo\nbar\nbaz", selecting "oo\nbar\n" (1..8) -> ["oo", "bar"]
    const { next } = apply(
      splitSelectionByLines,
      stateWith('foo\nbar\nbaz', EditorSelection.single(1, 8)),
    )
    expect(spans(next!)).toEqual([
      [1, 3],
      [4, 7],
    ])
  })

  it('is a no-op for a single-line selection', () => {
    const { handled, next } = apply(
      splitSelectionByLines,
      stateWith('hello world', EditorSelection.single(0, 5)),
    )
    expect(handled).toBe(false)
    expect(next).toBeNull()
  })
})

describe('selectLine', () => {
  it('expands a caret to the whole contents of its line', () => {
    const { next } = apply(selectLine, stateWith('foo\nbar\nbaz', EditorSelection.single(5)))
    expect(spans(next!)).toEqual([[4, 7]])
  })

  // Upstream: expanding a selection to the line start lands at the line START
  // (column 0), NOT the first non-whitespace character (the indent).
  it('expands to the line start (column 0), not to the indent, on an indented line', () => {
    const { next } = apply(selectLine, stateWith('    foo', EditorSelection.single(6)))
    // starts at 0 (line start), not 4 (past the 4-space indent)
    expect(spans(next!)).toEqual([[0, 7]])
  })

  it('uses the indented line start when the caret is on a later line', () => {
    // 'a\n    bar\nc' -> line 2 "    bar" spans [2, 9]; indent would be 6
    const { next } = apply(selectLine, stateWith('a\n    bar\nc', EditorSelection.single(6)))
    expect(spans(next!)).toEqual([[2, 9]])
  })
})

describe('addCursorPerSelectedLine', () => {
  it('drops one caret at the end of each spanned line', () => {
    const { next } = apply(
      addCursorPerSelectedLine,
      stateWith('foo\nbar\nbaz', EditorSelection.single(1, 9)),
    )
    expect(next!.selection.ranges.every((r) => r.empty)).toBe(true)
    expect(spans(next!)).toEqual([
      [3, 3],
      [7, 7],
      [11, 11],
    ])
  })
})

describe('selectColumnDown', () => {
  it('adds a caret on the line below at the same column', () => {
    const { next } = apply(selectColumnDown, stateWith('foo\nbar\nbaz', EditorSelection.single(1)))
    expect(spans(next!)).toEqual([
      [1, 1],
      [5, 5],
    ])
  })

  it('clamps the new caret to a shorter line', () => {
    // caret at column 3 on line 1 ("abc|d"); line 2 "e" only reaches column 1
    const { next } = apply(selectColumnDown, stateWith('abcd\ne', EditorSelection.single(3)))
    expect(spans(next!)).toEqual([
      [3, 3],
      [6, 6],
    ])
  })

  it('declines when already on the last line', () => {
    const { handled, next } = apply(
      selectColumnDown,
      stateWith('one\ntwo', EditorSelection.single(6)),
    )
    expect(handled).toBe(false)
    expect(next).toBeNull()
  })
})

describe('splitClipboardLines', () => {
  it('normalizes CRLF/CR and keeps a trailing empty line', () => {
    expect(splitClipboardLines('a\r\nb\rc')).toEqual(['a', 'b', 'c'])
    expect(splitClipboardLines('a\nb\n')).toEqual(['a', 'b', ''])
  })
})

describe('distributePaste', () => {
  it('distributes N clipboard lines across N cursors in document order', () => {
    const plan = distributePaste('a\nbb\nccc', [
      { from: 0, to: 0 },
      { from: 5, to: 5 },
      { from: 9, to: 9 },
    ])
    expect(plan).toEqual([
      { from: 0, to: 0, insert: 'a' },
      { from: 5, to: 5, insert: 'bb' },
      { from: 9, to: 9, insert: 'ccc' },
    ])
  })

  it('preserves each range span so selections are replaced, not just cursors', () => {
    const plan = distributePaste('A\nB', [
      { from: 0, to: 3 },
      { from: 5, to: 8 },
    ])
    expect(plan).toEqual([
      { from: 0, to: 3, insert: 'A' },
      { from: 5, to: 8, insert: 'B' },
    ])
  })

  it('matches lines to ranges by document order regardless of input order', () => {
    const plan = distributePaste('first\nsecond', [
      { from: 10, to: 10 },
      { from: 2, to: 2 },
    ])
    expect(plan).toEqual([
      { from: 2, to: 2, insert: 'first' },
      { from: 10, to: 10, insert: 'second' },
    ])
  })

  it('returns null when the line count differs from the range count', () => {
    expect(distributePaste('a\nb\nc', [
      { from: 0, to: 0 },
      { from: 2, to: 2 },
    ])).toBeNull()
  })

  it('returns null for a single range (falls back to whole-clipboard paste)', () => {
    expect(distributePaste('a\nb', [{ from: 0, to: 0 }])).toBeNull()
  })
})
