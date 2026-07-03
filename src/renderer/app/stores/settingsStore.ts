import { create } from 'zustand'
import type { Settings } from '@shared/settings/types'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import { Invoke, Push, type SettingsChangedPayload } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'

interface SettingsStore {
  settings: Settings
  ready: boolean
  /** optimistic local update + persist via main */
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
}

export const useSettingsStore = create<SettingsStore>((set) => ({
  settings: DEFAULT_SETTINGS,
  ready: false,
  set: (key, value) => {
    set((state) => ({ settings: { ...state.settings, [key]: value } }))
    void cotInvoke(Invoke.settingsSet, { key, value })
  },
}))

let initialized = false

/** Fetch settings once and mirror main-process changes into the store. */
export function initSettingsStore(): void {
  if (initialized) return
  initialized = true
  void cotInvoke(Invoke.settingsGetAll).then((all) => {
    useSettingsStore.setState({ settings: all as Settings, ready: true })
  })
  const bridge = (window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }).cot
  bridge.on(Push.settingsChanged, (payload) => {
    const { key, value } = payload as SettingsChangedPayload
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, [key]: value },
    }))
  })
}

export function getSetting<K extends keyof Settings>(key: K): Settings[K] {
  return useSettingsStore.getState().settings[key]
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  useSettingsStore.getState().set(key, value)
}
