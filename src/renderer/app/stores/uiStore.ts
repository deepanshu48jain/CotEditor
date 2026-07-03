import { create } from 'zustand'

/** Per-window chrome state that is not persisted in settings. */
interface UiStore {
  showTabBar: boolean
  toggleTabBar: () => void
}

export const useUiStore = create<UiStore>((set) => ({
  showTabBar: false,
  toggleTabBar: () => set((state) => ({ showTabBar: !state.showTabBar })),
}))
