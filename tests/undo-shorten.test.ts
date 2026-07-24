import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type TransactionSpec,
} from '@codemirror/state'
import { DocumentSession, type PaneHandle } from '@renderer/editor/DocumentSession'

/**
 * Item 7 (upstream 7.0.8 crash fix, issue #2135): undoing an edit that SHORTENS
 * the document must restore both the text AND the selection exactly, and must
 * never leave a selection pointing past the (temporarily re-grown, then re-shrunk)
 * document. CotEditor relies on NSUndoManager + NSTextView; this port keeps its
 * own inverse-ChangeSet undo stack in DocumentSession, so we prove the invariant
 * directly against several shorten-then-undo cycles.
 */

class FakePane implements PaneHandle {
  readonly id: string
  state: EditorState
  focusCount = 0
  private readonly session: DocumentSession

  constructor(id: string, session: DocumentSession) {
    this.id = id
    this.session = session
    this.state = session.createPaneState([])
  }

  applySync = (spec: TransactionSpec): void => {
    const tr = this.state.update(spec)
    this.state = tr.state
    this.session.applyFromPane(this.id, tr)
  }

  getSelection = (): EditorSelection => this.state.selection

  setSelection = (selection: EditorSelection): void => {
    this.state = this.state.update({ selection }).state
  }

  focus = (): void => {
    this.focusCount += 1
  }

  /** apply an edit locally (optionally moving the selection first), then report it */
  edit(changes: ChangeSpec, selection?: EditorSelection, userEvent = 'input.type'): void {
    const spec: TransactionSpec = selection ? { changes, selection, userEvent } : { changes, userEvent }
    const tr = this.state.update(spec)
    this.state = tr.state
    this.session.applyFromPane(this.id, tr)
  }

  text(): string {
    return this.state.doc.toString()
  }
}

let now = 0
afterEach(() => vi.restoreAllMocks())
function mockNow(): void {
  now = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now)
}

const sel = (anchor: number, head = anchor) => EditorSelection.single(anchor, head)

describe('undo of shortening edits restores text and selection exactly', () => {
  it('delete-at-end: undo restores the trailing text and the pre-delete selection', () => {
    mockNow()
    const session = new DocumentSession('doc', 'abcdefghij')
    const pane = new FakePane('p', session)
    session.registerPane(pane)

    // caret parked at the very end before the delete
    pane.setSelection(sel(10))
    const before = pane.state.selection
    // shorten: drop the last four characters
    pane.edit({ from: 6, to: 10, insert: '' }, sel(6))
    expect(pane.text()).toBe('abcdef')

    expect(session.undo()).toBe(true)
    expect(pane.text()).toBe('abcdefghij')
    expect(pane.state.selection.eq(before)).toBe(true)
    expect(pane.state.selection.main.head).toBeLessThanOrEqual(pane.state.doc.length)
  })

  it('replace-all shrinking the document is undoable and restores the origin selection', () => {
    const session = new DocumentSession('doc', 'the quick brown fox')
    const pane = new FakePane('p', session)
    session.registerPane(pane)
    pane.setSelection(sel(4, 15)) // selecting "quick brown"

    session.replaceAll('hi') // 19 chars -> 2 chars, a large shortening
    expect(pane.text()).toBe('hi')

    expect(session.undo('p')).toBe(true)
    expect(pane.text()).toBe('the quick brown fox')
    // the selection recorded at replaceAll time is restored, in range of the doc
    expect(pane.state.selection.eq(sel(4, 15))).toBe(true)
  })

  it('several shorten-then-undo cycles each round-trip text and selection', () => {
    mockNow()
    const session = new DocumentSession('doc', 'ABCDEFGHIJKLMNOP')
    const pane = new FakePane('p', session)
    session.registerPane(pane)

    // deletions that progressively shrink the document, each with its own selection
    const cuts: { change: ChangeSpec; caret: EditorSelection }[] = [
      { change: { from: 14, to: 16, insert: '' }, caret: sel(14) },
      { change: { from: 10, to: 14, insert: '' }, caret: sel(10) },
      { change: { from: 3, to: 6, insert: '' }, caret: sel(3) },
    ]

    // for each cut, remember the (text, selection) the pane held BEFORE it — that
    // is exactly what undoing the cut must restore
    const restorePoints: { text: string; selection: EditorSelection }[] = []
    for (const cut of cuts) {
      now += 1000 // avoid coalescing so each cut is its own undo entry
      restorePoints.push({ text: pane.text(), selection: pane.state.selection })
      pane.edit(cut.change, cut.caret)
    }
    expect(pane.text()).toBe('ABCGHIJ')

    // unwind: each undo restores the previous (longer) text and pre-cut selection
    for (let i = cuts.length - 1; i >= 0; i--) {
      expect(session.undo()).toBe(true)
      expect(pane.text(), `undo cycle ${i}`).toBe(restorePoints[i]!.text)
      expect(pane.state.selection.eq(restorePoints[i]!.selection), `selection cycle ${i}`).toBe(true)
      // no selection endpoint may dangle past the restored document
      for (const range of pane.state.selection.ranges) {
        expect(range.head).toBeLessThanOrEqual(pane.state.doc.length)
        expect(range.anchor).toBeLessThanOrEqual(pane.state.doc.length)
      }
    }
    expect(pane.text()).toBe('ABCDEFGHIJKLMNOP')
    expect(session.canUndo).toBe(false)
  })

  it('never restores an out-of-range selection when redo re-shortens the document', () => {
    mockNow()
    const session = new DocumentSession('doc', 'hello world')
    const pane = new FakePane('p', session)
    session.registerPane(pane)

    pane.setSelection(sel(11)) // caret at the end (offset 11)
    now += 1000
    pane.edit({ from: 0, to: 11, insert: '' }, sel(0)) // shorten to empty
    expect(pane.text()).toBe('')

    expect(session.undo()).toBe(true) // grows back
    expect(pane.text()).toBe('hello world')
    expect(pane.state.selection.eq(sel(11))).toBe(true)

    // redo re-shortens to empty; the restored selection must be clamped in-range
    expect(session.redo()).toBe(true)
    expect(pane.text()).toBe('')
    for (const range of pane.state.selection.ranges) {
      expect(range.head).toBeLessThanOrEqual(0)
      expect(range.anchor).toBeLessThanOrEqual(0)
    }
  })
})
