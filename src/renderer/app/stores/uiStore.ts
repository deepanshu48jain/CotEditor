import { create } from 'zustand'

/** Per-window chrome state that is not persisted in settings. */
interface UiStore {
  showTabBar: boolean
  showToolbar: boolean
  preventEditing: boolean
  toggleTabBar: () => void
  toggleToolbar: () => void
  togglePreventEditing: () => void
  /** set Prevent Editing directly (Open as read-only, cot --readonly) */
  setPreventEditing: (value: boolean) => void
}

export const useUiStore = create<UiStore>((set) => ({
  showTabBar: false,
  showToolbar: true,
  preventEditing: false,
  toggleTabBar: () => set((state) => ({ showTabBar: !state.showTabBar })),
  toggleToolbar: () => set((state) => ({ showToolbar: !state.showToolbar })),
  togglePreventEditing: () => set((state) => ({ preventEditing: !state.preventEditing })),
  setPreventEditing: (value) => set({ preventEditing: value }),
}))
