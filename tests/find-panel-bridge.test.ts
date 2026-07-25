import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Invoke,
  Push,
  type FindExecuteRequest,
  type MultipleReplaceExecuteRequest,
} from '../src/shared/ipc/channels'
import {
  buildExecuteRequest,
  buildFindReport,
  findResultSummary,
  isReplaceAction,
  resultItemLineText,
  toReportItems,
} from '../src/renderer/find/findBridge'
import type { FindResultItem } from '../src/renderer/find/findModel'

/**
 * The detached find panel's IPC round trip:
 *   panel —find:execute→ main —find:perform→ document window
 *   document —find:report-result→ main —find:result→ panel
 * plus the field-string leg that keeps every document window's mirror in step.
 */

// MARK: renderer-side mapping

// upstream's short result messages (FindResult+Localization.swift and the
// TextFind table): FindResult.find.message is "%lld matches" / "%lld match" /
// "Not found", FindResult.replace.message "%lld replaced" / "Not replaced"
describe('findResultSummary', () => {
  it('counts matches for the all-match actions', () => {
    expect(findResultSummary('find-all', 3)).toBe('3 matches')
    expect(findResultSummary('select-all-matches', 7)).toBe('7 matches')
    expect(findResultSummary('highlight-all', 2)).toBe('2 matches')
    expect(findResultSummary('incremental', 4)).toBe('4 matches')
  })

  it('singularizes a lone match', () => {
    expect(findResultSummary('find-all', 1)).toBe('1 match')
  })

  it('words the stepping actions exactly like the all-match ones', () => {
    // upstream would show the position message ("2/5") here, which needs a
    // current-match index our report does not carry, so it falls back to the
    // same count message rather than inventing a second wording
    expect(findResultSummary('find-next', 5)).toBe('5 matches')
    expect(findResultSummary('find-previous', 5)).toBe('5 matches')
    expect(findResultSummary('find-next', 1)).toBe('1 match')
  })

  it('reports replacements for the replace actions', () => {
    expect(findResultSummary('replace', 1)).toBe('1 replaced')
    expect(findResultSummary('replace-all', 12)).toBe('12 replaced')
    expect(findResultSummary('replace-and-find', 1)).toBe('1 replaced')
  })

  it('falls back to Not found / Not replaced on zero', () => {
    expect(findResultSummary('find-next', 0)).toBe('Not found')
    expect(findResultSummary('find-all', 0)).toBe('Not found')
    expect(findResultSummary('replace-all', 0)).toBe('Not replaced')
  })
})

describe('isReplaceAction', () => {
  it('separates the replacing actions from the searching ones', () => {
    expect(isReplaceAction('replace')).toBe(true)
    expect(isReplaceAction('replace-and-find')).toBe(true)
    expect(isReplaceAction('replace-all')).toBe(true)
    expect(isReplaceAction('find-next')).toBe(false)
    expect(isReplaceAction('jump-to')).toBe(false)
  })
})

const row: FindResultItem = {
  id: 0,
  lineNumber: 12,
  from: 40,
  to: 45,
  segments: [
    { text: 'let ', group: null },
    { text: 'value', group: 0 },
    { text: ' = 1', group: null },
  ],
}

describe('toReportItems — rich rows → IPC rows', () => {
  it('flattens the colored segments back into the plain line text', () => {
    expect(resultItemLineText(row)).toBe('let value = 1')
  })

  it('maps line number and range, dropping the renderer-only fields', () => {
    expect(toReportItems([row])).toEqual([
      { line: 12, from: 40, to: 45, lineText: 'let value = 1' },
    ])
  })

  it('maps an empty result list to an empty array', () => {
    expect(toReportItems([])).toEqual([])
  })
})

describe('buildFindReport', () => {
  it('attaches items only when the action produced a list', () => {
    const withItems = buildFindReport('find-all', 1, [row])
    expect(withItems).toEqual({
      summary: '1 match',
      count: 1,
      items: [{ line: 12, from: 40, to: 45, lineText: 'let value = 1' }],
    })
    const stepping = buildFindReport('find-next', 3)
    expect(stepping).toEqual({ summary: '3 matches', count: 3 })
    expect(stepping).not.toHaveProperty('items')
  })

  it('keeps an explicit empty list (Find All that found nothing clears the panel)', () => {
    expect(buildFindReport('find-all', 0, [])).toEqual({
      summary: 'Not found',
      count: 0,
      items: [],
    })
  })
})

describe('buildExecuteRequest', () => {
  it('carries both field strings with the action', () => {
    expect(buildExecuteRequest('find-next', 'foo', 'bar')).toEqual({
      action: 'find-next',
      findString: 'foo',
      replaceString: 'bar',
    })
  })

  it('omits the jump target unless one is given', () => {
    expect(buildExecuteRequest('find-all', 'foo', '')).not.toHaveProperty('jump')
    expect(buildExecuteRequest('jump-to', 'foo', '', { from: 4, to: 9 }).jump).toEqual({
      from: 4,
      to: 9,
    })
  })
})

// MARK: main-side routing

interface FakeWindow {
  id: number
  destroyed: boolean
  sent: Array<{ channel: string; payload: unknown }>
  isDestroyed(): boolean
  webContents: { send(channel: string, payload?: unknown): void }
}

function fakeWindow(id: number): FakeWindow {
  const win: FakeWindow = {
    id,
    destroyed: false,
    sent: [],
    isDestroyed: () => win.destroyed,
    webContents: {
      send: (channel, payload) => {
        win.sent.push({ channel, payload })
      },
    },
  }
  return win
}

const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, payload?: unknown) => unknown) => {
      handlers.set(channel, listener)
    },
  },
  BrowserWindow: {
    fromWebContents: (sender: unknown) => (sender as { owner?: unknown }).owner ?? null,
  },
}))

const manager: {
  panel: FakeWindow | null
  replacePanel: FakeWindow | null
  frontmost: FakeWindow | null
  documents: FakeWindow[]
} = { panel: null, replacePanel: null, frontmost: null, documents: [] }

vi.mock('../src/main/windows/WindowManager', () => ({
  windowManager: {
    get findPanelWindow() {
      return manager.panel
    },
    get lastFocusedDocumentWindow() {
      return manager.frontmost
    },
    createFindPanelWindow: () => manager.panel,
    // the Multiple Replace panel rides the same routing (see the suite below)
    panelWindow: (kind: string) => (kind === 'find' ? manager.panel : manager.replacePanel),
    createPanelWindow: (kind: string) => (kind === 'find' ? manager.panel : manager.replacePanel),
    getDocumentWindows: () => manager.documents,
  },
}))

const { registerFindPanelHandlers, fieldStringTargets, sendToWindow } = await import(
  '../src/main/ipc/findPanelHandlers'
)

/** invokes a registered ipcMain handler as if `sender` had called it */
function invoke(channel: string, sender: FakeWindow | null, payload?: unknown): void {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`no handler for ${channel}`)
  handler({ sender: { owner: sender } }, payload)
}

describe('sendToWindow', () => {
  it('delivers to a live window', () => {
    const win = fakeWindow(1)
    expect(sendToWindow(win, 'ch', { a: 1 })).toBe(true)
    expect(win.sent).toEqual([{ channel: 'ch', payload: { a: 1 } }])
  })

  it('is a safe no-op without a target or on a destroyed one', () => {
    const win = fakeWindow(1)
    win.destroyed = true
    expect(sendToWindow(null, 'ch')).toBe(false)
    expect(sendToWindow(win, 'ch')).toBe(false)
    expect(win.sent).toEqual([])
  })
})

describe('fieldStringTargets', () => {
  it('fans out to every document window when the panel typed', () => {
    const panel = fakeWindow(1)
    const docs = [fakeWindow(2), fakeWindow(3)]
    expect(fieldStringTargets(true, panel, docs)).toEqual(docs)
  })

  it('sends to the panel when a document window pushed a selection', () => {
    const panel = fakeWindow(1)
    expect(fieldStringTargets(false, panel, [fakeWindow(2)])).toEqual([panel])
  })

  it('drops the message when there is no panel to receive it', () => {
    expect(fieldStringTargets(false, null, [fakeWindow(2)])).toEqual([])
  })
})

describe('find panel IPC routing', () => {
  beforeEach(() => {
    manager.panel = fakeWindow(1)
    manager.frontmost = fakeWindow(2)
    manager.documents = [manager.frontmost, fakeWindow(3)]
    manager.replacePanel = fakeWindow(4)
    handlers.clear()
    registerFindPanelHandlers()
  })

  it('routes find:execute from the panel to the frontmost document window', () => {
    const request: FindExecuteRequest = {
      action: 'find-next',
      findString: 'foo',
      replaceString: '',
    }
    invoke(Invoke.findExecute, manager.panel, request)
    expect(manager.frontmost?.sent).toEqual([{ channel: Push.findPerform, payload: request }])
    // the panel is not echoed its own request
    expect(manager.panel?.sent).toEqual([])
  })

  it('drops find:execute when no document window is frontmost', () => {
    manager.frontmost = null
    expect(() =>
      invoke(Invoke.findExecute, manager.panel, {
        action: 'find-all',
        findString: 'x',
        replaceString: '',
      }),
    ).not.toThrow()
  })

  it('routes find:report-result from a document window back to the panel', () => {
    const reportPayload = buildFindReport('find-all', 1, [row])
    invoke(Invoke.findReportResult, manager.frontmost, reportPayload)
    expect(manager.panel?.sent).toEqual([{ channel: Push.findResult, payload: reportPayload }])
  })

  it('drops a report when the panel is gone', () => {
    manager.panel = null
    expect(() =>
      invoke(Invoke.findReportResult, manager.frontmost, { summary: 'Not found', count: 0 }),
    ).not.toThrow()
  })

  it('forwards a document window Use Selection for Find to the panel only', () => {
    invoke(Invoke.findSetFieldString, manager.frontmost, { find: 'selected' })
    expect(manager.panel?.sent).toEqual([
      { channel: Push.findFieldChanged, payload: { find: 'selected' } },
    ])
    expect(manager.frontmost?.sent).toEqual([])
  })

  it('mirrors the panel field strings into every document window', () => {
    invoke(Invoke.findSetFieldString, manager.panel, { find: 'typed', replace: 'r' })
    for (const doc of manager.documents) {
      expect(doc.sent).toEqual([
        { channel: Push.findFieldChanged, payload: { find: 'typed', replace: 'r' } },
      ])
    }
    expect(manager.panel?.sent).toEqual([])
  })

  // the Multiple Replace panel is a window of its own too (upstream:
  // MultipleReplacePanelController), and rides exactly this routing
  it('routes multiple-replace:execute to the frontmost document window', () => {
    const request: MultipleReplaceExecuteRequest = { action: 'replace-all', json: '{}' }
    invoke(Invoke.multipleReplaceExecute, manager.replacePanel, request)
    expect(manager.frontmost?.sent).toEqual([
      { channel: Push.multipleReplacePerform, payload: request },
    ])
    expect(manager.replacePanel?.sent).toEqual([])
  })

  it('drops multiple-replace:execute when no document window is frontmost', () => {
    manager.frontmost = null
    expect(() =>
      invoke(Invoke.multipleReplaceExecute, manager.replacePanel, {
        action: 'highlight',
        json: '{}',
      }),
    ).not.toThrow()
  })
})
