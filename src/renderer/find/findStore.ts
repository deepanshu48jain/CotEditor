import { create } from 'zustand'
import type { FindOptions } from '@shared/find/types'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { appendHistory } from './findModel'

/**
 * DOCUMENT-WINDOW find state. Since the Find & Replace panel became a detached
 * panel window (macOS: a floating NSPanel shared by every document window),
 * this store only keeps what the document window itself needs:
 *
 *   - the mirrored find/replace strings the engine acts on (kept in sync with
 *     the panel through `find:field-changed`, and set by every incoming
 *     `find:perform` request), so the Find menu items work without the panel,
 *   - the transient HUD (wrap-around arrows, "N replaced"),
 *   - the Go to Line dialog's visibility.
 *
 * The panel's own UI state lives in {@link findPanelStore}; the find *options*
 * deliberately live in the settings store (the same `findUsesRegularExpression`
 * … keys CotEditor keeps in UserDefaults), and this module exposes the typed
 * accessors for them.
 */

/** which action produced the current result count */
export type FindResultAction = 'find' | 'replace'

export interface FindResultSummary {
  action: FindResultAction
  count: number
}

export type FindHudKind = 'wrapForward' | 'wrapBackward' | 'reachBottom' | 'reachTop' | 'replaced'

export interface FindHud {
  token: number
  kind: FindHudKind
  count?: number
}

interface FindStore {
  findString: string
  replaceString: string
  goToLineVisible: boolean
  /** the outcome of the last engine run, reported back to the panel */
  lastResult: FindResultSummary | null
  /** bumps on a fruitless search (the "beep"); the panel flashes its find field */
  notFoundToken: number
  hud: FindHud | null

  setFindString: (value: string) => void
  setReplaceString: (value: string) => void
  showGoToLine: () => void
  hideGoToLine: () => void
  setLastResult: (result: FindResultSummary | null) => void
  flashNotFound: () => void
  showHud: (kind: FindHudKind, count?: number) => void
  /** clears the HUD if it is still the one with `token` */
  clearHud: (token: number) => void
}

export const useFindStore = create<FindStore>((set) => ({
  findString: '',
  replaceString: '',
  goToLineVisible: false,
  lastResult: null,
  notFoundToken: 0,
  hud: null,

  // a new find string invalidates the result count (as in CotEditor)
  setFindString: (value) => set({ findString: value, lastResult: null }),
  setReplaceString: (value) =>
    set((s) => ({
      replaceString: value,
      lastResult: s.lastResult?.action === 'replace' ? null : s.lastResult,
    })),
  showGoToLine: () => set({ goToLineVisible: true }),
  hideGoToLine: () => set({ goToLineVisible: false }),
  setLastResult: (result) => set({ lastResult: result }),
  flashNotFound: () => set((s) => ({ notFoundToken: s.notFoundToken + 1 })),
  showHud: (kind, count) =>
    set((s) => ({ hud: { token: (s.hud?.token ?? 0) + 1, kind, count } })),
  clearHud: (token) => set((s) => (s.hud?.token === token ? { hud: null } : s)),
}))

// MARK: Find options (settings-backed)

/** The boolean settings keys behind the panel's toggles, typed. */
export type FindOptionKey =
  | 'findUsesRegularExpression'
  | 'findIgnoresCase'
  | 'findInSelection'
  | 'findIsWrap'
  | 'findSearchesIncrementally'
  | 'findMatchesFullWord'
  | 'findTextIsLiteralSearch'
  | 'findTextIgnoresDiacriticMarks'
  | 'findTextIgnoresWidth'
  | 'findRegexIsSingleline'
  | 'findRegexIsMultiline'
  | 'findRegexUsesUnicodeBoundaries'
  | 'findRegexUnescapesReplacementString'

export function getFindOption(key: FindOptionKey): boolean {
  return getSetting(key)
}

export function setFindOption(key: FindOptionKey, value: boolean): void {
  setSetting(key, value)
}

/** Snapshot of the settings-backed options as the engine's {@link FindOptions}. */
export function currentFindOptions(): FindOptions {
  return {
    usesRegex: getSetting('findUsesRegularExpression'),
    ignoresCase: getSetting('findIgnoresCase'),
    inSelection: getSetting('findInSelection'),
    wraps: getSetting('findIsWrap'),
    matchesFullWord: getSetting('findMatchesFullWord'),
    literal: getSetting('findTextIsLiteralSearch'),
    ignoresDiacritics: getSetting('findTextIgnoresDiacriticMarks'),
    ignoresWidth: getSetting('findTextIgnoresWidth'),
    dotMatchesLineSeparators: getSetting('findRegexIsSingleline'),
    anchorsMatchLines: getSetting('findRegexIsMultiline'),
    usesUnicodeBoundaries: getSetting('findRegexUsesUnicodeBoundaries'),
    unescapesReplacement: getSetting('findRegexUnescapesReplacementString'),
  }
}

// MARK: History

/** Records the current find string into `findHistory` (committed finds only). */
export function commitFindHistory(): void {
  const value = useFindStore.getState().findString
  if (value.length === 0) return
  setSetting('findHistory', appendHistory(getSetting('findHistory'), value))
}

/** Records the current replacement string into `replaceHistory`. */
export function commitReplaceHistory(): void {
  const value = useFindStore.getState().replaceString
  if (value.length === 0) return
  setSetting('replaceHistory', appendHistory(getSetting('replaceHistory'), value))
}
