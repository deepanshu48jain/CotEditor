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
  /** close for real, bypassing the dirty-documents interception */
  winDestroy: 'win:destroy',

  settingsGetAll: 'settings:get-all',
  settingsSet: 'settings:set',

  shellOpenExternal: 'shell:open-external',

  docNew: 'doc:new',
  docOpenDialog: 'doc:open-dialog',
  docOpenPath: 'doc:open-path',
  docSave: 'doc:save',
  docClose: 'doc:close',
  docSetDirty: 'doc:set-dirty',
  docSetLineEnding: 'doc:set-line-ending',
  docRevert: 'doc:revert',
  docRecents: 'doc:recents',
  docClearRecents: 'doc:clear-recents',
  docShowInExplorer: 'doc:show-in-explorer',
  docCopyPath: 'doc:copy-path',
  docConfirmClose: 'doc:confirm-close',

  /** list the bundled syntax display names */
  syntaxList: 'syntax:list',
  /** fetch a normalized Syntax by name ({ name } -> Syntax | null) */
  syntaxGet: 'syntax:get',
  /** resolve a syntax name for a document ({ filename?, firstLine? } -> string | null) */
  syntaxResolve: 'syntax:resolve',
  /** list the bundled theme names */
  themeList: 'theme:list',
  /** fetch a raw .cottheme JSON string by name ({ name } -> string | null) */
  themeGet: 'theme:get',
} as const

/** main -> renderer */
export const Push = {
  winStateChanged: 'win:state-changed',
  settingsChanged: 'settings:changed',
  menuCommand: 'menu:command',
  /** main opened a file targeted at this window (drag onto app, second instance, recents) */
  docOpenInWindow: 'doc:open-in-window',
  docMetaChanged: 'doc:meta-changed',
  /** the OS/user asked to close the window; renderer confirms dirty docs then invokes winDestroy */
  winCloseRequested: 'win:close-requested',
} as const

export interface SettingsChangedPayload {
  key: string
  value: unknown
}
