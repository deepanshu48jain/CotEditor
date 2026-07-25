import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FindResultReport } from '../src/shared/ipc/channels'
import { Invoke } from '../src/shared/ipc/channels'

/**
 * The detached find panel's own state machine.
 *
 * The invariant under test: `resultItems` is the SINGLE source of truth for the
 * Find All result list — a report that does not enumerate (Find Next, Replace,
 * an incremental pass) must leave the rows standing, and a report belonging to
 * a superseded request must not touch them at all.
 */

const invoked: Array<{ channel: string; payload: unknown }> = []

// the store reaches for the preload bridge and for window timers
const timers: Array<{ id: number; fn: () => void }> = []
let nextTimerId = 1
const fakeWindow = {
  cot: {
    invoke: (channel: string, payload?: unknown) => {
      invoked.push({ channel, payload })
      return Promise.resolve(undefined)
    },
  },
  setTimeout: (fn: () => void, _ms?: number) => {
    const id = nextTimerId++
    timers.push({ id, fn })
    return id
  },
  clearTimeout: (id: number) => {
    const index = timers.findIndex((t) => t.id === id)
    if (index >= 0) timers.splice(index, 1)
  },
}
vi.stubGlobal('window', fakeWindow)

const { useFindPanelStore, sendFindExecute, scheduleIncrementalFind, cancelPanelTimers } =
  await import('../src/renderer/find/findPanelStore')
const { useSettingsStore } = await import('../src/renderer/app/stores/settingsStore')

/** run every pending fake timer, newest scheduling included */
function runTimers(): void {
  while (timers.length > 0) timers.shift()!.fn()
}

const ROW = { line: 1, from: 0, to: 5, lineText: 'alpha one' }

function report(over: Partial<FindResultReport> = {}): FindResultReport {
  return { summary: '3 matches', count: 3, ...over }
}

beforeEach(() => {
  invoked.length = 0
  timers.length = 0
  useFindPanelStore.setState({
    findString: '',
    replaceString: '',
    result: null,
    resultItems: null,
    requestToken: 0,
    notFoundToken: 0,
    focusToken: 0,
  })
})

afterEach(() => {
  cancelPanelTimers()
})

describe('applyResult — the result list survives stepping', () => {
  it('installs rows from an enumerating report', () => {
    useFindPanelStore.getState().applyResult(report({ items: [ROW, ROW, ROW] }))
    expect(useFindPanelStore.getState().resultItems).toHaveLength(3)
  })

  it('keeps the rows when a Find Next report carries none', () => {
    const store = useFindPanelStore.getState()
    store.applyResult(report({ items: [ROW, ROW, ROW] }))
    store.applyResult({ summary: '3 matches', count: 3 })

    expect(useFindPanelStore.getState().resultItems).toHaveLength(3)
    // …while the badge does follow the newest action
    expect(useFindPanelStore.getState().result?.summary).toBe('3 matches')
  })

  it('clears the rows when an enumerating report finds nothing', () => {
    const store = useFindPanelStore.getState()
    store.applyResult(report({ items: [ROW] }))
    store.applyResult({ summary: 'Not found', count: 0, items: [] })
    expect(useFindPanelStore.getState().resultItems).toBeNull()
  })

  it('flashes not-found only on a zero count', () => {
    const store = useFindPanelStore.getState()
    store.applyResult(report({ count: 0 }))
    expect(useFindPanelStore.getState().notFoundToken).toBe(1)
    useFindPanelStore.getState().applyResult(report({ count: 2 }))
    expect(useFindPanelStore.getState().notFoundToken).toBe(1)
  })

  it('drops the rows when the find string changes under them', () => {
    useFindPanelStore.getState().applyResult(report({ items: [ROW] }))
    useFindPanelStore.getState().setFindString('other')
    expect(useFindPanelStore.getState().resultItems).toBeNull()
    expect(useFindPanelStore.getState().result).toBeNull()
  })

  it('drops the rows when a document window pushes a new find string', () => {
    useFindPanelStore.getState().applyResult(report({ items: [ROW] }))
    useFindPanelStore.getState().applyFieldStrings({ find: 'selected' })
    expect(useFindPanelStore.getState().resultItems).toBeNull()
    // a replace-only push leaves the result alone
    useFindPanelStore.getState().applyResult(report({ items: [ROW] }))
    useFindPanelStore.getState().applyFieldStrings({ replace: 'x' })
    expect(useFindPanelStore.getState().resultItems).toHaveLength(1)
  })

  it('hideResults is what closes the list', () => {
    useFindPanelStore.getState().applyResult(report({ items: [ROW] }))
    useFindPanelStore.getState().hideResults()
    expect(useFindPanelStore.getState().resultItems).toBeNull()
  })
})

describe('stale reports', () => {
  it('ignores a report whose request a newer one superseded', () => {
    sendFindExecute('incremental') // token 1
    sendFindExecute('find-all') // token 2
    const store = useFindPanelStore.getState()

    store.applyResult({ summary: '3 matches', count: 3, items: [ROW, ROW, ROW], token: 2 })
    // the incremental round trip lands late, carrying no rows and a stale token
    store.applyResult({ summary: '3 matches', count: 3, token: 1 })

    expect(useFindPanelStore.getState().resultItems).toHaveLength(3)
    expect(useFindPanelStore.getState().result?.token).toBe(2)
  })

  it('accepts a report from a document window that raised no request', () => {
    sendFindExecute('find-all') // token 1
    useFindPanelStore.getState().applyResult({ summary: '1 match', count: 1, items: [ROW] })
    expect(useFindPanelStore.getState().resultItems).toHaveLength(1)
  })
})

describe('scheduleIncrementalFind', () => {
  beforeEach(() => {
    useSettingsStore.setState((s) => ({
      settings: { ...s.settings, findSearchesIncrementally: true, findInSelection: false },
    }))
  })

  it('sends one incremental search after the debounce', () => {
    scheduleIncrementalFind()
    scheduleIncrementalFind()
    runTimers()
    const actions = invoked
      .filter((call) => call.channel === Invoke.findExecute)
      .map((call) => (call.payload as { action: string }).action)
    expect(actions).toEqual(['incremental'])
  })

  it('is cancelled by any deliberate action, so it cannot wipe a Find All', () => {
    scheduleIncrementalFind()
    sendFindExecute('find-all')
    runTimers()
    const actions = invoked
      .filter((call) => call.channel === Invoke.findExecute)
      .map((call) => (call.payload as { action: string }).action)
    expect(actions).toEqual(['find-all'])
  })

  it('does nothing while "Search incrementally" is off', () => {
    useSettingsStore.setState((s) => ({
      settings: { ...s.settings, findSearchesIncrementally: false },
    }))
    scheduleIncrementalFind()
    runTimers()
    expect(invoked).toHaveLength(0)
  })
})
