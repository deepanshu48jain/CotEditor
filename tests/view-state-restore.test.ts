import { describe, expect, it, beforeEach } from 'vitest'
import { EditorState } from '@codemirror/state'
import {
  clampRestoredSelection,
  forgetViewStateRestore,
  isRestoringViewState,
  peekViewStateRestore,
  queueViewStateRestore,
  tryApplyViewStateRestore,
} from '@renderer/editor/viewStateRestore'
import { pendingOpenEntries } from '@renderer/app/documentCommands'

/**
 * The pure halves of restorable state: clamping a remembered caret onto a file
 * that may have changed on disk, the queue that guards capture while a restore
 * is in flight, and the pending-open hand-off mapping.
 */

describe('clampRestoredSelection', () => {
  it('returns null when nothing was remembered', () => {
    expect(clampRestoredSelection(undefined, 100)).toBeNull()
  })

  it('keeps a selection that still fits', () => {
    const selection = clampRestoredSelection({ anchor: 4, head: 9 }, 20)
    expect(selection?.main.anchor).toBe(4)
    expect(selection?.main.head).toBe(9)
  })

  it('clamps to a file that shrank on disk since the last quit', () => {
    const selection = clampRestoredSelection({ anchor: 900, head: 950 }, 12)
    expect(selection?.main.anchor).toBe(12)
    expect(selection?.main.head).toBe(12)
  })

  it('clamps a partially out-of-range selection to the document end', () => {
    const selection = clampRestoredSelection({ anchor: 3, head: 999 }, 10)
    expect(selection?.main.from).toBe(3)
    expect(selection?.main.to).toBe(10)
  })

  it('never produces a negative or fractional position', () => {
    const selection = clampRestoredSelection({ anchor: -5, head: 2.7 }, 10)
    expect(selection?.main.anchor).toBe(0)
    expect(selection?.main.head).toBe(2)
  })

  it('survives a garbage position (NaN/Infinity) from a corrupted session', () => {
    const selection = clampRestoredSelection({ anchor: Number.NaN, head: Infinity }, 10)
    expect(selection?.main.anchor).toBe(0)
    expect(selection?.main.head).toBe(0)
  })

  it('produces a selection an EditorState of that length accepts', () => {
    const selection = clampRestoredSelection({ anchor: 5000, head: 5000 }, 11)
    const state = EditorState.create({ doc: 'hello world', selection: selection ?? undefined })
    expect(state.selection.main.head).toBe(11)
  })
})

describe('the restore queue (capture guard)', () => {
  beforeEach(() => {
    forgetViewStateRestore('doc')
  })

  it('ignores an empty position rather than blocking capture forever', () => {
    queueViewStateRestore('doc', undefined)
    queueViewStateRestore('doc', {})
    expect(isRestoringViewState('doc')).toBe(false)
    expect(peekViewStateRestore('doc')).toBeNull()
  })

  it('blocks capture from the moment a position is queued', () => {
    queueViewStateRestore('doc', { selection: { anchor: 3, head: 3 }, scrollTop: 120 })
    expect(isRestoringViewState('doc')).toBe(true)
    expect(peekViewStateRestore('doc')).toEqual({
      selection: { anchor: 3, head: 3 },
      scrollTop: 120,
    })
    // another document is unaffected
    expect(isRestoringViewState('other')).toBe(false)
  })

  it('unblocks capture once the queued position is dropped', () => {
    queueViewStateRestore('doc', { scrollTop: 40 })
    forgetViewStateRestore('doc')
    expect(isRestoringViewState('doc')).toBe(false)
  })
})

describe('tryApplyViewStateRestore (no DOM: selection-only path)', () => {
  beforeEach(() => {
    forgetViewStateRestore('doc')
  })

  /** the slice of EditorView the selection-only path touches */
  const fakeView = (doc: string) => {
    const dispatched: unknown[] = []
    let state = EditorState.create({ doc })
    return {
      dispatched,
      get state() {
        return state
      },
      dispatch(spec: { selection?: unknown; scrollIntoView?: boolean }) {
        dispatched.push(spec)
        state = state.update(spec as never).state
      },
    }
  }

  it('does nothing when no position is queued', () => {
    const view = fakeView('hello')
    expect(tryApplyViewStateRestore(view as never, 'doc')).toBe(false)
    expect(view.dispatched).toHaveLength(0)
  })

  it('applies a clamped, change-free selection transaction', () => {
    queueViewStateRestore('doc', { selection: { anchor: 99, head: 99 } })
    const view = fakeView('hello')
    expect(tryApplyViewStateRestore(view as never, 'doc')).toBe(true)
    expect(view.dispatched).toHaveLength(1)
    // a selection-only transaction: no changes, so no undo entry and no dirty flag
    expect(view.dispatched[0]).not.toHaveProperty('changes')
    expect(view.state.selection.main.head).toBe(5)
    // consumed: capture is free again
    expect(isRestoringViewState('doc')).toBe(false)
  })

  it('waits for text that has not landed yet, then applies it', () => {
    queueViewStateRestore('doc', { selection: { anchor: 7, head: 7 } })
    const empty = fakeView('')
    expect(tryApplyViewStateRestore(empty as never, 'doc')).toBe(false)
    // still queued, so capture stays blocked while the buffer is on its way
    expect(isRestoringViewState('doc')).toBe(true)

    const filled = fakeView('the text finally arrived')
    expect(tryApplyViewStateRestore(filled as never, 'doc')).toBe(true)
    expect(filled.state.selection.main.head).toBe(7)
  })

  it('applies a position of 0 to an empty document instead of waiting', () => {
    queueViewStateRestore('doc', { selection: { anchor: 0, head: 0 } })
    const view = fakeView('')
    expect(tryApplyViewStateRestore(view as never, 'doc')).toBe(true)
  })
})

describe('pendingOpenEntries (win:pending-open-paths hand-off)', () => {
  it('returns nothing for a missing or non-array payload', () => {
    expect(pendingOpenEntries(undefined)).toEqual([])
    expect(pendingOpenEntries(null)).toEqual([])
    expect(pendingOpenEntries({ path: 'C:\\a.txt' })).toEqual([])
    expect(pendingOpenEntries([])).toEqual([])
  })

  it('maps entry records with every carried field', () => {
    expect(
      pendingOpenEntries([
        { path: 'C:\\a.txt', restoreText: 'unsaved', dirty: true, readOnly: true },
      ]),
    ).toEqual([{ path: 'C:\\a.txt', restoreText: 'unsaved', dirty: true, readOnly: true }])
  })

  it('keeps an empty restoreText (a piped empty stdin is still a buffer)', () => {
    expect(pendingOpenEntries([{ path: 'C:\\a.txt', restoreText: '' }])).toEqual([
      { path: 'C:\\a.txt', restoreText: '' },
    ])
  })

  it('omits absent flags rather than emitting false', () => {
    expect(pendingOpenEntries([{ path: 'C:\\a.txt' }])).toEqual([{ path: 'C:\\a.txt' }])
  })

  it('accepts legacy bare path strings', () => {
    expect(pendingOpenEntries(['C:\\a.txt', 'C:\\b.txt'])).toEqual([
      { path: 'C:\\a.txt' },
      { path: 'C:\\b.txt' },
    ])
  })

  it('drops malformed rows without losing the good ones', () => {
    expect(pendingOpenEntries(['', null, 42, { dirty: true }, { path: 'C:\\ok.txt' }])).toEqual([
      { path: 'C:\\ok.txt' },
    ])
  })
})
