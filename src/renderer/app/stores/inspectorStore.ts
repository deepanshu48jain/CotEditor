import { create } from 'zustand'

/** The three inspector panes (only Outline is functional in this phase). */
export type InspectorTab = 'document' | 'outline' | 'warnings'

/**
 * Per-window inspector chrome state (Swift: InspectorViewController). Visibility
 * is toggled by ⌃⌘I; the three show-pane commands open the sidebar on a specific
 * tab. Not persisted in Settings (matches CotEditor's per-window behavior).
 */
interface InspectorStore {
  visible: boolean
  tab: InspectorTab
  /** flip overall visibility, keeping the current tab */
  toggle: () => void
  setVisible: (visible: boolean) => void
  setTab: (tab: InspectorTab) => void
  /** open the inspector and switch to a specific tab */
  show: (tab: InspectorTab) => void
}

export const useInspectorStore = create<InspectorStore>((set) => ({
  visible: false,
  tab: 'outline',
  toggle: () => set((s) => ({ visible: !s.visible })),
  setVisible: (visible) => set({ visible }),
  setTab: (tab) => set({ tab }),
  show: (tab) => set({ visible: true, tab }),
}))
