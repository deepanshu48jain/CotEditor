import { create } from 'zustand'
import type { FindOptions } from '@shared/find/types'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { appendHistory, type FindResultItem } from './findModel'

/**
 * UI state of the Find & Replace panel. The find *options* deliberately live in
 * the settings store (the same `findUsesRegularExpression` … keys CotEditor
 * keeps in UserDefaults); this store only adds the transient panel state and
 * typed accessors for those settings keys.
 */

/** which action produced the current result badge */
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

export interface PanelPosition {
  left: number
  top: number
}

interface FindStore {
  findString: string
  replaceString: string
  panelVisible: boolean
  goToLineVisible: boolean
  /** the Find All result list */
  resultVisible: boolean
  resultItems: FindResultItem[]
  /** the find string the current result list was produced with */
  resultFindString: string
  /** feeds the "N found" / "N replaced" field badges */
  lastResult: FindResultSummary | null
  /** bumps to flash the find field red (the "beep") */
  notFoundToken: number
  /** bumps to focus/select the find field */
  focusToken: number
  hud: FindHud | null
  /** dragged panel position; null = the default top-right placement */
  panelPosition: PanelPosition | null

  setFindString: (value: string) => void
  setReplaceString: (value: string) => void
  showPanel: () => void
  hidePanel: () => void
  showGoToLine: () => void
  hideGoToLine: () => void
  setPanelPosition: (position: PanelPosition) => void
  showResults: (items: FindResultItem[], findString: string) => void
  hideResults: () => void
  setLastResult: (result: FindResultSummary | null) => void
  flashNotFound: () => void
  showHud: (kind: FindHudKind, count?: number) => void
  /** clears the HUD if it is still the one with `token` */
  clearHud: (token: number) => void
}

export const useFindStore = create<FindStore>((set) => ({
  findString: '',
  replaceString: '',
  panelVisible: false,
  goToLineVisible: false,
  resultVisible: false,
  resultItems: [],
  resultFindString: '',
  lastResult: null,
  notFoundToken: 0,
  focusToken: 0,
  hud: null,
  panelPosition: null,

  // a new find string invalidates the result badge (as in CotEditor)
  setFindString: (value) => set({ findString: value, lastResult: null }),
  setReplaceString: (value) =>
    set((s) => ({
      replaceString: value,
      lastResult: s.lastResult?.action === 'replace' ? null : s.lastResult,
    })),
  showPanel: () => set((s) => ({ panelVisible: true, focusToken: s.focusToken + 1 })),
  hidePanel: () => set({ panelVisible: false }),
  showGoToLine: () => set({ goToLineVisible: true }),
  hideGoToLine: () => set({ goToLineVisible: false }),
  setPanelPosition: (position) => set({ panelPosition: position }),
  showResults: (items, findString) =>
    set({ resultVisible: true, resultItems: items, resultFindString: findString }),
  hideResults: () => set({ resultVisible: false }),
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
