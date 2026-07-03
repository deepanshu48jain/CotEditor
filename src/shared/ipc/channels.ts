/**
 * Typed IPC contract shared between main, preload, and renderer.
 *
 * Invoke channels: renderer -> main request/response.
 * Push channels: main -> renderer one-way broadcasts.
 */

export type Appearance = 'system' | 'light' | 'dark'

export interface WindowState {
  maximized: boolean
  focused: boolean
  fullscreen: boolean
  /** resolved from the per-window appearance + OS theme */
  effectiveDark: boolean
  appearance: Appearance
  alwaysOnTop: boolean
  opacity: number
}

/** renderer -> main */
export const Invoke = {
  winMinimize: 'win:minimize',
  winToggleMaximize: 'win:toggle-maximize',
  winClose: 'win:close',
  winGetState: 'win:get-state',
  winSetAppearance: 'win:set-appearance',
  winSetAlwaysOnTop: 'win:set-always-on-top',
  winSetOpacity: 'win:set-opacity',
  winToggleFullscreen: 'win:toggle-fullscreen',
  winNew: 'win:new',

  settingsGetAll: 'settings:get-all',
  settingsSet: 'settings:set',

  shellOpenExternal: 'shell:open-external',
} as const

/** main -> renderer */
export const Push = {
  winStateChanged: 'win:state-changed',
  settingsChanged: 'settings:changed',
  menuCommand: 'menu:command',
} as const

export interface SettingsChangedPayload {
  key: string
  value: unknown
}
