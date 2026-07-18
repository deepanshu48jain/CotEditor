import { create } from 'zustand'
import type { EditorView } from '@codemirror/view'

/**
 * Split-view layout state, one flat ordered list of pane keys per document.
 * CotEditor splits a document into N editors that all share a single
 * `DocumentSession` (and therefore one undo stack and one text buffer); this
 * store only tracks *which* panes exist and which is focused. Orientation is a
 * single global toggle read straight from `settings.splitViewVertical`.
 *
 * A pane's stable key (`'0'`, `'1'`, …) combines with the document id into the
 * CM/session pane id `${docId}#${key}`. Keys are allocated as max+1 so a closed
 * key is never immediately reused (avoids React key / session id collisions).
 */

/** the key of the sole pane a document starts with */
export const FIRST_PANE_KEY = '0'

/** upper bound on panes per document (Swift: maximumNumberOfSplitEditors) */
export const MAX_SPLIT_PANES = 4

/** Compose the CM/session pane id from a document id and a pane key. */
export function paneIdFor(docId: string, key: string): string {
  return `${docId}#${key}`
}

interface SplitStore {
  /** docId -> ordered pane keys (absent ⇒ a single implicit pane) */
  panes: Record<string, string[]>
  /** docId -> focused pane key */
  focused: Record<string, string>
  /** Add a pane after the focused one and focus it; returns the new pane's key, or null at {@link MAX_SPLIT_PANES}. */
  addPane: (docId: string) => string | null
  /** Remove a pane (the focused one by default); never drops below one pane. */
  closePane: (docId: string, key?: string) => void
  setFocused: (docId: string, key: string) => void
  /** Drop all layout state for a closed document. */
  forgetDocument: (docId: string) => void
}

function keysOf(panes: Record<string, string[]>, docId: string): string[] {
  const keys = panes[docId]
  return keys && keys.length > 0 ? keys : [FIRST_PANE_KEY]
}

function nextKey(keys: string[]): string {
  const max = keys.reduce((acc, key) => Math.max(acc, Number.parseInt(key, 10) || 0), 0)
  return String(max + 1)
}

export const useSplitStore = create<SplitStore>((set, get) => ({
  panes: {},
  focused: {},

  addPane: (docId) => {
    const state = get()
    const keys = keysOf(state.panes, docId)
    if (keys.length >= MAX_SPLIT_PANES) return null
    const focusedKey = state.focused[docId] ?? keys[0]!
    const key = nextKey(keys)
    const index = keys.indexOf(focusedKey)
    const insertAt = index < 0 ? keys.length : index + 1
    const next = [...keys.slice(0, insertAt), key, ...keys.slice(insertAt)]
    set({
      panes: { ...state.panes, [docId]: next },
      focused: { ...state.focused, [docId]: key },
    })
    return key
  },

  closePane: (docId, key) =>
    set((state) => {
      const keys = keysOf(state.panes, docId)
      if (keys.length <= 1) return state
      const target = key ?? state.focused[docId] ?? keys[0]!
      const index = keys.indexOf(target)
      if (index < 0) return state
      const next = keys.filter((k) => k !== target)
      const focusedNow = state.focused[docId] ?? keys[0]!
      const focused =
        focusedNow === target ? (next[Math.min(index, next.length - 1)] ?? next[0]!) : focusedNow
      return {
        panes: { ...state.panes, [docId]: next },
        focused: { ...state.focused, [docId]: focused },
      }
    }),

  setFocused: (docId, key) =>
    set((state) =>
      state.focused[docId] === key ? state : { focused: { ...state.focused, [docId]: key } },
    ),

  forgetDocument: (docId) =>
    set((state) => {
      if (!(docId in state.panes) && !(docId in state.focused)) return state
      const panes = { ...state.panes }
      const focused = { ...state.focused }
      delete panes[docId]
      delete focused[docId]
      return { panes, focused }
    }),
}))

/** Non-reactive read of a document's ordered pane keys. */
export function paneKeys(docId: string): string[] {
  return keysOf(useSplitStore.getState().panes, docId)
}

/** Non-reactive read of a document's focused pane key. */
export function focusedKey(docId: string): string {
  const state = useSplitStore.getState()
  return state.focused[docId] ?? keysOf(state.panes, docId)[0]!
}

/**
 * Live registry of mounted pane views, used by the split-focus commands to move
 * focus imperatively. Kept out of the zustand store because views are mutable
 * CM objects, not render state.
 */
const paneViews = new Map<string, EditorView>()

export function registerPaneView(paneId: string, view: EditorView): void {
  paneViews.set(paneId, view)
}

export function unregisterPaneView(paneId: string): void {
  paneViews.delete(paneId)
}

/** Focus the given pane's view; returns whether a view was found. */
export function focusPaneView(paneId: string): boolean {
  const view = paneViews.get(paneId)
  if (!view) return false
  view.focus()
  return true
}
