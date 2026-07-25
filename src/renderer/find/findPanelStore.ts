import { create } from 'zustand'
import {
  Invoke,
  type FindAction,
  type FindFieldStrings,
  type FindResultItem,
  type FindResultReport,
} from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting } from '@renderer/app/stores/settingsStore'
import { buildExecuteRequest } from './findBridge'

/**
 * State of the detached find panel WINDOW (macOS: the shared floating find
 * NSPanel). It owns the transient field strings and the result the frontmost
 * document window reported back; the find *options* stay in the settings store,
 * which already fans out to every window.
 */

interface FindPanelStore {
  findString: string
  replaceString: string
  /** the last report from a document window (its summary/count back the badge) */
  result: FindResultReport | null
  /**
   * The Find All rows on screen, or null when no result list is showing.
   *
   * INVARIANT: this is the ONE source of truth for the result view — the panel
   * renders the list exactly when this is non-null, so there is no separate
   * "visible" flag that could disagree with what is drawn. Only an *enumerating*
   * report (one that carries `items`) installs or clears it; stepping to the
   * next match, replacing, and incremental passes all leave it standing, as
   * upstream's `FindPanelResultViewController` does.
   */
  resultItems: FindResultItem[] | null
  /** id of the newest request this panel issued; older reports are stale */
  requestToken: number
  /** bumps to flash the find field red (CotEditor's "beep") */
  notFoundToken: number
  /** bumps to focus + select the find field (Find > Find… while open) */
  focusToken: number

  setFindString: (value: string) => void
  setReplaceString: (value: string) => void
  /** apply strings pushed from a document window (Use Selection for Find) */
  applyFieldStrings: (strings: FindFieldStrings) => void
  applyResult: (report: FindResultReport) => void
  hideResults: () => void
  requestFocus: () => void
  /** claims the next request id (used by {@link sendFindExecute}) */
  nextRequestToken: () => number
}

export const useFindPanelStore = create<FindPanelStore>((set, get) => ({
  findString: '',
  replaceString: '',
  result: null,
  resultItems: null,
  requestToken: 0,
  notFoundToken: 0,
  focusToken: 0,

  // a new find string invalidates the previous result badge AND its rows,
  // which no longer describe what is being searched for (as in CotEditor)
  setFindString: (value) => set({ findString: value, result: null, resultItems: null }),
  setReplaceString: (value) => set({ replaceString: value }),
  applyFieldStrings: (strings) =>
    set((s) => ({
      findString: strings.find ?? s.findString,
      replaceString: strings.replace ?? s.replaceString,
      result: strings.find !== undefined ? null : s.result,
      resultItems: strings.find !== undefined ? null : s.resultItems,
    })),
  applyResult: (report) =>
    set((s) => {
      // a report answering a request a newer one has already superseded (the
      // debounced incremental search landing after a Find All) is dropped
      if (report.token !== undefined && report.token < s.requestToken) return {}
      return {
        result: report,
        resultItems:
          report.items === undefined
            ? s.resultItems // not an enumerating action: keep the list standing
            : report.items.length > 0
              ? report.items
              : null,
        notFoundToken: report.count === 0 ? s.notFoundToken + 1 : s.notFoundToken,
      }
    }),
  hideResults: () => set({ resultItems: null }),
  requestFocus: () => set((s) => ({ focusToken: s.focusToken + 1 })),
  nextRequestToken: () => {
    const token = get().requestToken + 1
    set({ requestToken: token })
    return token
  },
}))

// MARK: Outgoing IPC

/**
 * Asks the frontmost document window to run `action` with the panel's current
 * field strings (main routes it as `find:perform`).
 *
 * Any deliberate action supersedes a still-pending incremental search: the
 * debounced timer is cancelled here, and the request carries a token so an
 * incremental round trip already in flight is discarded when its report lands.
 * Without both, a Find All clicked right after typing could be wiped by the
 * keystroke's own search arriving late.
 */
export function sendFindExecute(
  action: FindAction,
  jump?: { from: number; to: number; path?: string },
): void {
  if (action !== 'incremental') cancelIncrementalFind()
  const store = useFindPanelStore.getState()
  const token = store.nextRequestToken()
  void cotInvoke(
    Invoke.findExecute,
    buildExecuteRequest(action, store.findString, store.replaceString, jump, token),
  )
}

/** Hides the panel window (Esc / the close button). */
export function hideFindPanel(): void {
  // drop the incremental-search marks the document window is showing first
  sendFindExecute('unhighlight')
  void cotInvoke(Invoke.findHidePanel)
}

const FIELD_SYNC_DEBOUNCE_MS = 120
let fieldSyncTimer = 0

/**
 * Mirrors the panel's field strings into every document window, so the Find
 * menu items act on what the panel shows even when the panel is not frontmost
 * (macOS: one app-wide TextFinder). Debounced against per-keystroke IPC.
 */
export function scheduleFieldStringSync(): void {
  if (fieldSyncTimer !== 0) window.clearTimeout(fieldSyncTimer)
  fieldSyncTimer = window.setTimeout(() => {
    fieldSyncTimer = 0
    const { findString, replaceString } = useFindPanelStore.getState()
    void cotInvoke(Invoke.findSetFieldString, { find: findString, replace: replaceString })
  }, FIELD_SYNC_DEBOUNCE_MS)
}

const INCREMENTAL_DEBOUNCE_MS = 200
let incrementalTimer = 0

/**
 * Debounced incremental search while typing, when the corresponding setting is
 * on (CotEditor's "Search incrementally"). In Selection scope is excluded, as
 * upstream.
 */
export function scheduleIncrementalFind(): void {
  cancelIncrementalFind()
  if (!getSetting('findSearchesIncrementally')) return
  if (getSetting('findInSelection')) return
  incrementalTimer = window.setTimeout(() => {
    incrementalTimer = 0
    sendFindExecute('incremental')
  }, INCREMENTAL_DEBOUNCE_MS)
}

/** Drops a scheduled-but-unfired incremental search. */
export function cancelIncrementalFind(): void {
  if (incrementalTimer !== 0) window.clearTimeout(incrementalTimer)
  incrementalTimer = 0
}

/** Cancels pending debounced work (panel teardown). */
export function cancelPanelTimers(): void {
  if (fieldSyncTimer !== 0) window.clearTimeout(fieldSyncTimer)
  if (incrementalTimer !== 0) window.clearTimeout(incrementalTimer)
  fieldSyncTimer = 0
  incrementalTimer = 0
}
