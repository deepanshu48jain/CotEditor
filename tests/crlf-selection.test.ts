import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state'
import { moveLineDown, moveLineUp } from '@shared/text/lineProcessing'
import { selectColumnDown, selectColumnUp } from '@renderer/editor/cm/lineCommands'
import type { TextRange } from '@shared/text/editPlan'

/**
 * Item 4 (upstream 7.0.x): selection-modification commands must never split a
 * CRLF pair. Two paths matter here:
 *
 * - Line movers (`moveLineUp`/`moveLineDown`) run on the RAW document text, which
 *   in this port genuinely carries the file's line endings, so CRLF pairs really
 *   exist and must survive a move intact (they treat "\r\n" as one Character via
 *   the CRLF-aware line helpers).
 * - The column extenders (`selectColumnUp`/`selectColumnDown`) run on a CodeMirror
 *   `EditorState`, whose document is LF-normalized at creation. A CRLF pair can
 *   therefore never reach them, so they cannot land a caret between CR and LF.
 */

/** mirrors NSString.isInsideCRLF / counting.ts: offset sits between CR and LF */
function isInsideCRLF(text: string, offset: number): boolean {
  return text.charCodeAt(offset) === 0x0a && text.charCodeAt(offset - 1) === 0x0d
}

/** apply an EditPlan's single replacement to get the resulting document text */
function applyPlan(text: string, plan: { changes: { from: number; to: number; insert: string }[] }): string {
  const { from, to, insert } = plan.changes[0]!
  return text.slice(0, from) + insert + text.slice(to)
}

/** every LF is preceded by CR and every CR followed by LF (no half-pairs) */
function crlfPairsIntact(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x0a && text.charCodeAt(i - 1) !== 0x0d) return false
    if (code === 0x0d && text.charCodeAt(i + 1) !== 0x0a) return false
  }
  return true
}

function noSelectionSplitsCRLF(text: string, selections: readonly TextRange[]): boolean {
  return selections.every(([from, to]) => !isInsideCRLF(text, from) && !isInsideCRLF(text, to))
}

describe('moveLineUp / moveLineDown keep CRLF pairs intact', () => {
  it('moving a line up in a CRLF document does not split any pair', () => {
    const text = 'a\r\nb\r\nc'
    const plan = moveLineUp(text, [[3, 4]]) // caret inside "b" on line 2
    expect(plan).not.toBeNull()
    const result = applyPlan(text, plan!)
    expect(result).toBe('b\r\na\r\nc')
    expect(crlfPairsIntact(result)).toBe(true)
    expect(noSelectionSplitsCRLF(result, plan!.selections ?? [])).toBe(true)
  })

  it('moving a line down in a CRLF document does not split any pair', () => {
    const text = 'a\r\nb\r\nc'
    const plan = moveLineDown(text, [[0, 1]]) // caret inside "a" on line 1
    expect(plan).not.toBeNull()
    const result = applyPlan(text, plan!)
    expect(result).toBe('b\r\na\r\nc')
    expect(crlfPairsIntact(result)).toBe(true)
    expect(noSelectionSplitsCRLF(result, plan!.selections ?? [])).toBe(true)
  })

  it('moving the last (unterminated) CRLF line up steals the break without orphaning CR', () => {
    // three CRLF-separated lines, last line has no trailing break
    const text = 'one\r\ntwo\r\nthree'
    const plan = moveLineUp(text, [[10, 15]]) // "three" on line 3
    expect(plan).not.toBeNull()
    const result = applyPlan(text, plan!)
    expect(result).toBe('one\r\nthree\r\ntwo')
    expect(crlfPairsIntact(result)).toBe(true)
    expect(noSelectionSplitsCRLF(result, plan!.selections ?? [])).toBe(true)
  })
})

describe('selectColumnUp / selectColumnDown are CRLF-safe by construction', () => {
  function stateWith(doc: string, selection: EditorSelection): EditorState {
    return EditorState.create({
      doc,
      selection,
      extensions: [EditorState.allowMultipleSelections.of(true)],
    })
  }

  function apply(
    command: (t: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean,
    state: EditorState,
  ): EditorState | null {
    let next: EditorState | null = null
    command({ state, dispatch: (tr) => (next = tr.state) })
    return next
  }

  it('a document built from a CRLF string is LF-normalized, so no CRLF pair survives', () => {
    // CodeMirror collapses every "\r\n" to a single "\n" at state creation, so the
    // column commands can never encounter (let alone split) a CR/LF pair.
    const state = EditorState.create({ doc: 'foo\r\nbar\r\nbaz' })
    const doc = state.doc.toString()
    expect(doc).toBe('foo\nbar\nbaz')
    expect(doc.includes('\r')).toBe(false)
    expect(state.doc.length).toBe(11)
  })

  it('adds a caret directly below at the same column, never between CR and LF', () => {
    const state = stateWith('foo\r\nbarbar', EditorSelection.single(2))
    const doc = state.doc.toString() // 'foo\nbarbar' after normalization
    const next = apply(selectColumnDown, state)
    expect(next).not.toBeNull()
    expect(next!.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [2, 2],
      [6, 6], // line 2 "barbar", column 2
    ])
    for (const range of next!.selection.ranges) {
      expect(isInsideCRLF(doc, range.head)).toBe(false)
    }
  })

  it('clamps the added caret to the target line end (still a valid, non-split offset)', () => {
    const state = stateWith('longline\r\nhi', EditorSelection.single(6))
    const doc = state.doc.toString() // 'longline\nhi'
    const next = apply(selectColumnDown, state)
    // column 6 clamps to the end of the short line 2 "hi"
    expect(next!.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [6, 6],
      [11, 11],
    ])
    for (const range of next!.selection.ranges) {
      expect(isInsideCRLF(doc, range.head)).toBe(false)
    }
  })

  it('selectColumnUp is symmetric and equally CRLF-safe', () => {
    const state = stateWith('aaaa\r\nbb', EditorSelection.single(7)) // 'aaaa\nbb', caret on line 2
    const doc = state.doc.toString()
    const next = apply(selectColumnUp, state)
    // ranges come back ordered by document position
    expect(next!.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [2, 2], // line 1 column 2
      [7, 7],
    ])
    for (const range of next!.selection.ranges) {
      expect(isInsideCRLF(doc, range.head)).toBe(false)
    }
  })
})
