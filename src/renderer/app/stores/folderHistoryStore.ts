import { create } from 'zustand'

/**
 * Back/forward navigation history for a folder document (CotEditor 7.1: folder
 * document history navigation). Upstream shows this only in folder windows, so
 * the toolbar control is gated on an active folder session.
 *
 * History is keyed on file PATH, not document id: the folder lifecycle releases
 * clean, inactive child documents on deactivation (see main DocumentStore's
 * releaseCleanFolderDocuments), so their ids die the moment you navigate away.
 * Back/forward therefore re-open the path rather than reactivating an id.
 */

const MAX_ENTRIES = 50

export interface FolderHistoryState {
  /** visited folder-child file paths, oldest first */
  entries: string[]
  /** position of the current document within `entries` (-1 when empty) */
  index: number
  /** record a visit; a no-op when it is already the current entry */
  record: (path: string) => void
  /** clear on folder open/switch */
  reset: () => void
  /** step back, returning the path to open (or null at the start) */
  back: () => string | null
  /** step forward, returning the path to open (or null at the end) */
  forward: () => string | null
}

export const useFolderHistory = create<FolderHistoryState>((set, get) => ({
  entries: [],
  index: -1,
  record: (path) => {
    const { entries, index } = get()
    if (index >= 0 && entries[index] === path) return // already current (incl. back/forward landings)
    const kept = [...entries.slice(0, index + 1), path].slice(-MAX_ENTRIES)
    set({ entries: kept, index: kept.length - 1 })
  },
  reset: () => set({ entries: [], index: -1 }),
  back: () => {
    const { entries, index } = get()
    if (index <= 0) return null
    const next = index - 1
    set({ index: next })
    return entries[next] ?? null
  },
  forward: () => {
    const { entries, index } = get()
    if (index >= entries.length - 1) return null
    const next = index + 1
    set({ index: next })
    return entries[next] ?? null
  },
}))

export const canGoBack = (s: FolderHistoryState): boolean => s.index > 0
export const canGoForward = (s: FolderHistoryState): boolean => s.index < s.entries.length - 1
