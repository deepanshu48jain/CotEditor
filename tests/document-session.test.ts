import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type TransactionSpec,
} from '@codemirror/state'
import { DocumentSession, type PaneHandle } from '../src/renderer/editor/DocumentSession'

/**
 * Adversarial property tests for DocumentSession. FakePane mirrors the real
 * EditorPane dispatch wrapper: every transaction (including sync replays) is
 * reported back to the session, which must ignore annotated ones.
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
    // mirror EditorPane's dispatch wrapper: replays reach the session too and
    // must be filtered out by the syncAnnotation guard
    this.session.applyFromPane(this.id, tr)
  }

  getSelection = (): EditorSelection => this.state.selection

  setSelection = (selection: EditorSelection): void => {
    this.state = this.state.update({ selection }).state
  }

  focus = (): void => {
    this.focusCount += 1
  }

  /** simulate a user edit: apply locally, then report to the session */
  edit(changes: ChangeSpec, userEvent?: string): void {
    const tr = this.state.update(userEvent ? { changes, userEvent } : { changes })
    this.state = tr.state
    this.session.applyFromPane(this.id, tr)
  }

  text(): string {
    return this.state.doc.toString()
  }
}

/** deterministic PRNG so failures reproduce exactly */
const mulberry32 = (seed: number) => (): number => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const INSERTS = ['a', 'Z', '🙂', 'foo', '\n', 'bar\nbaz', ' ', 'é', '\t.']
const USER_EVENTS = ['input.type', 'input.paste', 'delete.backward', undefined]

/** random insert / delete / replace; occasionally several non-overlapping ranges */
const randomChanges = (rand: () => number, docLength: number): ChangeSpec => {
  const int = (n: number) => Math.floor(rand() * n)
  const rangeCount = rand() < 0.2 ? 1 + int(3) : 1
  const specs: { from: number; to: number; insert: string }[] = []
  let cursor = 0
  for (let i = 0; i < rangeCount && cursor <= docLength; i++) {
    const from = cursor + int(docLength - cursor + 1)
    const kind = int(3) // 0 insert, 1 delete, 2 replace
    const to = kind === 0 ? from : from + int(Math.min(6, docLength - from) + 1)
    const insert = kind === 1 && to > from ? '' : INSERTS[int(INSERTS.length)] ?? 'x'
    specs.push({ from, to, insert })
    cursor = to + 1
  }
  return specs
}

const makeSession = (initial: string, ids: string[]) => {
  const session = new DocumentSession('doc', initial)
  const panes = ids.map((id) => new FakePane(id, session))
  const unregister = panes.map((pane) => session.registerPane(pane))
  return { session, panes, unregister }
}

let now = 0
const mockNow = (): void => {
  now = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DocumentSession convergence', () => {
  it('keeps 3 panes identical to session.doc across 300 random ops (seed 20260702)', () => {
    const { session, panes } = makeSession('Hello, world!\nSecond line.\nThird 🙂 line.', [
      'a',
      'b',
      'c',
    ])
    const rand = mulberry32(20260702)
    for (let op = 0; op < 300; op++) {
      const pane = panes[Math.floor(rand() * panes.length)]
      if (!pane) throw new Error('unreachable')
      const userEvent = USER_EVENTS[Math.floor(rand() * USER_EVENTS.length)]
      pane.edit(randomChanges(rand, pane.state.doc.length), userEvent)
      const expected = session.getText()
      expect(session.doc.toString()).toBe(expected)
      for (const p of panes) {
        expect(p.text(), `op ${op}: pane ${p.id} diverged`).toBe(expected)
      }
    }
  })
})

describe('DocumentSession undo/redo', () => {
  it('round-trips snapshots in reverse on undo and forward on redo (seed 42)', () => {
    mockNow()
    const { session, panes } = makeSession('snapshot base\ntext', ['a', 'b'])
    const [a, b] = panes as [FakePane, FakePane]

    // edges on a fresh session
    expect(session.canUndo).toBe(false)
    expect(session.canRedo).toBe(false)
    expect(session.undo()).toBe(false)
    expect(session.redo()).toBe(false)

    const rand = mulberry32(42)
    const snapshots = [session.getText()]
    for (let op = 0; op < 60; op++) {
      now += 1000 // defeat typing coalescing so ops map 1:1 to undo entries
      const pane = panes[Math.floor(rand() * panes.length)]
      if (!pane) throw new Error('unreachable')
      pane.edit(randomChanges(rand, pane.state.doc.length), 'input.type')
      snapshots.push(session.getText())
    }
    expect(session.canUndo).toBe(true)
    expect(session.canRedo).toBe(false)

    for (let i = snapshots.length - 1; i > 0; i--) {
      expect(session.undo()).toBe(true)
      expect(session.getText(), `undo to snapshot ${i - 1}`).toBe(snapshots[i - 1])
      expect(a.text()).toBe(snapshots[i - 1])
      expect(b.text()).toBe(snapshots[i - 1])
      expect(session.canRedo).toBe(true)
    }
    expect(session.canUndo).toBe(false)
    expect(session.undo()).toBe(false)
    expect(session.getText()).toBe(snapshots[0])

    for (let i = 1; i < snapshots.length; i++) {
      expect(session.redo()).toBe(true)
      expect(session.getText(), `redo to snapshot ${i}`).toBe(snapshots[i])
      expect(a.text()).toBe(snapshots[i])
      expect(b.text()).toBe(snapshots[i])
    }
    expect(session.canRedo).toBe(false)
    expect(session.redo()).toBe(false)
    expect(session.canUndo).toBe(true)

    // a fresh edit clears the redo stack
    expect(session.undo()).toBe(true)
    expect(session.canRedo).toBe(true)
    now += 1000
    a.edit({ from: 0, insert: 'x' }, 'input.type')
    expect(session.canRedo).toBe(false)
  })

  it('undoes interleaved pane edits in global chronological order', () => {
    mockNow()
    const { session, panes } = makeSession('', ['a', 'b'])
    const [a, b] = panes as [FakePane, FakePane]
    const steps: [FakePane, string][] = [
      [a, '1'],
      [b, '2'],
      [a, '3'],
      [b, '4'],
      [a, '5'],
      [b, '6'],
    ]
    const states = [session.getText()]
    for (const [pane, ch] of steps) {
      now += 1000
      pane.edit({ from: pane.state.doc.length, insert: ch }, 'input.type')
      states.push(session.getText())
    }
    expect(session.getText()).toBe('123456')

    // each undo must peel off the chronologically newest edit, regardless of pane
    for (let i = states.length - 1; i > 0; i--) {
      expect(session.undo()).toBe(true)
      expect(session.getText()).toBe(states[i - 1])
      expect(a.text()).toBe(states[i - 1])
      expect(b.text()).toBe(states[i - 1])
    }
    expect(session.canUndo).toBe(false)
  })
})

describe('DocumentSession typing coalescing', () => {
  it('coalesces rapid input.type from one pane; a keystroke >500ms later is separate', () => {
    mockNow()
    const { session, panes } = makeSession('', ['typist'])
    const [typist] = panes as [FakePane]

    typist.edit({ from: 0, insert: 'h' }, 'input.type')
    now = 300 // within 500ms of the previous keystroke
    typist.edit({ from: 1, insert: 'i' }, 'input.type')
    now = 900 // 600ms after the previous keystroke: new undo group
    typist.edit({ from: 2, insert: '!' }, 'input.type')
    expect(session.getText()).toBe('hi!')

    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('hi')
    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('')
    expect(session.canUndo).toBe(false)
  })

  it('never coalesces typing from different panes', () => {
    mockNow()
    const { session, panes } = makeSession('', ['a', 'b'])
    const [a, b] = panes as [FakePane, FakePane]
    a.edit({ from: 0, insert: 'a' }, 'input.type')
    now = 100
    b.edit({ from: 1, insert: 'b' }, 'input.type')
    expect(session.getText()).toBe('ab')

    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('a')
    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('')
  })

  it('never coalesces non-typing user events', () => {
    mockNow()
    const { session, panes } = makeSession('', ['a'])
    const [a] = panes as [FakePane]
    a.edit({ from: 0, insert: 'one ' }, 'input.paste')
    now = 100
    a.edit({ from: 4, insert: 'two' }, 'input.paste')
    now = 200
    a.edit({ from: 7, to: 7, insert: '!' }, 'delete.backward')
    expect(session.getText()).toBe('one two!')

    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('one two')
    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('one ')
    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('')
  })

  it('stops coalescing when an undo intervenes inside the 500ms window', () => {
    mockNow()
    const { session, panes } = makeSession('', ['a'])
    const [a] = panes as [FakePane]

    a.edit({ from: 0, insert: 'a' }, 'input.type')
    now = 100
    a.edit({ from: 1, insert: 'b' }, 'input.paste')
    now = 200
    expect(session.undo()).toBe(true) // revert the paste
    expect(session.getText()).toBe('a')
    now = 300 // still within 500ms of the FIRST keystroke
    a.edit({ from: 1, insert: 'c' }, 'input.type')
    expect(session.getText()).toBe('ac')

    // the undo operation ended the typing run: this undo must revert only 'c'
    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('a')
  })
})

describe('DocumentSession replaceAll and dirty tracking', () => {
  it('replaceAll syncs every pane and is undoable/redoable', () => {
    const { session, panes } = makeSession('old content', ['a', 'b'])
    const [a, b] = panes as [FakePane, FakePane]
    const version = session.version

    session.replaceAll('brand new')
    expect(session.getText()).toBe('brand new')
    expect(a.text()).toBe('brand new')
    expect(b.text()).toBe('brand new')
    expect(session.version).toBe(version + 1)
    expect(session.canUndo).toBe(true)

    expect(session.undo('a')).toBe(true)
    expect(session.getText()).toBe('old content')
    expect(a.text()).toBe('old content')
    expect(b.text()).toBe('old content')

    expect(session.redo('a')).toBe(true)
    expect(session.getText()).toBe('brand new')
    expect(a.text()).toBe('brand new')
    expect(b.text()).toBe('brand new')
  })

  it('tracks dirty across markSaved, undo past the save point, and redo back', () => {
    mockNow()
    const dirtyLog: boolean[] = []
    const session = new DocumentSession('doc', 'base', {
      onDirtyChanged: (dirty) => dirtyLog.push(dirty),
    })
    const a = new FakePane('a', session)
    session.registerPane(a)

    expect(session.isDirty).toBe(false)
    a.edit({ from: 4, insert: ' one' }, 'input.type') // 'base one'
    expect(session.isDirty).toBe(true)

    session.markSaved()
    expect(session.isDirty).toBe(false)

    now += 1000
    a.edit({ from: 8, insert: ' two' }, 'input.type') // 'base one two'
    expect(session.isDirty).toBe(true)

    expect(session.undo()).toBe(true) // back to saved content
    expect(session.getText()).toBe('base one')
    expect(session.isDirty).toBe(false)

    expect(session.undo()).toBe(true) // past the save point
    expect(session.getText()).toBe('base')
    expect(session.isDirty).toBe(true)

    expect(session.redo()).toBe(true)
    expect(session.isDirty).toBe(false)
    expect(session.redo()).toBe(true)
    expect(session.isDirty).toBe(true)

    expect(dirtyLog).toEqual([true, false, true, false, true, false, true])
  })

  it('breaks typing coalescing at a save point (CotEditor breaks undo grouping on save)', () => {
    mockNow()
    const { session, panes } = makeSession('', ['a'])
    const [a] = panes as [FakePane]

    a.edit({ from: 0, insert: 'a' }, 'input.type')
    session.markSaved()
    expect(session.isDirty).toBe(false)

    now = 100 // within the coalescing window of the pre-save keystroke
    a.edit({ from: 1, insert: 'b' }, 'input.type')
    expect(session.isDirty).toBe(true)

    // undo must stop exactly at the saved content, not leap past the save point
    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('a')
    expect(session.isDirty).toBe(false)

    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('')
    expect(session.isDirty).toBe(true)
  })

  it('goes clean without markSaved once content re-equals the saved text', () => {
    mockNow()
    const { session, panes } = makeSession('abc', ['a'])
    const [a] = panes as [FakePane]
    session.markSaved()

    a.edit({ from: 2, to: 3, insert: '' }, 'delete.backward') // 'ab'
    expect(session.isDirty).toBe(true)
    now += 1000
    a.edit({ from: 2, insert: 'c' }, 'input.type') // 'abc' again
    expect(session.isDirty).toBe(false)

    // replaceAll to identical content stays clean too
    session.replaceAll('abc')
    expect(session.isDirty).toBe(false)
  })
})

describe('DocumentSession selection restore', () => {
  it('restores the recorded selectionBefore in the origin pane after undo', () => {
    const { session, panes } = makeSession('hello world', ['a', 'b'])
    const [a, b] = panes as [FakePane, FakePane]

    a.setSelection(EditorSelection.create([EditorSelection.range(2, 5)]))
    a.edit({ from: 11, insert: '!!!' }, 'input.type')
    a.setSelection(EditorSelection.single(0)) // move away so the restore is observable

    expect(session.undo()).toBe(true)
    expect(session.getText()).toBe('hello world')
    expect(a.state.selection.eq(EditorSelection.create([EditorSelection.range(2, 5)]))).toBe(true)
    expect(a.focusCount).toBe(1)
    expect(b.focusCount).toBe(0)
  })

  it('falls back to the focused pane when the origin pane was unregistered', () => {
    const { session, panes, unregister } = makeSession('hello world', ['a', 'b'])
    const [a, b] = panes as [FakePane, FakePane]
    const [unregisterA] = unregister

    a.setSelection(EditorSelection.single(7))
    a.edit({ from: 5, to: 11, insert: '' }, 'delete.selection') // 'hello'
    expect(b.text()).toBe('hello')
    unregisterA?.()
    expect(session.paneCount()).toBe(1)

    expect(session.undo('b')).toBe(true)
    expect(session.getText()).toBe('hello world')
    expect(b.text()).toBe('hello world')
    // the recorded (clamped) selection lands in the focused pane instead
    expect(b.state.selection.eq(EditorSelection.create([EditorSelection.cursor(7)]))).toBe(true)
    expect(b.focusCount).toBe(1)
  })
})

describe('DocumentSession version counter', () => {
  it('increments on every content change and only on content changes', () => {
    const { session, panes } = makeSession('v', ['a'])
    const [a] = panes as [FakePane]
    expect(session.version).toBe(0)

    a.edit({ from: 1, insert: '1' }, 'input.type')
    expect(session.version).toBe(1)

    expect(session.undo()).toBe(true)
    expect(session.version).toBe(2)

    expect(session.redo()).toBe(true)
    expect(session.version).toBe(3)

    session.replaceAll('replaced')
    expect(session.version).toBe(4)

    session.markSaved()
    expect(session.version).toBe(4)

    // selection-only and empty transactions must not bump the version
    a.setSelection(EditorSelection.single(2))
    session.applyFromPane('a', a.state.update({}))
    expect(session.version).toBe(4)

    // undoing the replaceAll is a content change too
    expect(session.undo('a')).toBe(true)
    expect(session.version).toBe(5)
  })
})
