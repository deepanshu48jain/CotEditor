/**
 * Where a newly opened document goes: a window of its own or a tab of the
 * frontmost window (Swift: `NSWindow.userTabbingPreference` +
 * `DocumentController.openDocument`).
 *
 * The `windowTabbing` setting mirrors `NSWindow.UserTabbingPreference`:
 *   -1 = respect the system preference, 0 = manual, 1 = always, 2 = inFullScreen.
 * Windows has no system-wide tabbing preference, so -1 resolves the same way as
 * the macOS factory default (inFullScreen): tab only while the frontmost window
 * is full screen.
 *
 * Pure and dependency-free so both processes and the tests can use it.
 */

/** the destination of a newly opened document */
export type TabbingMode = 'window' | 'tab'

/** a per-command override (File > New Window / New Tab) that beats the preference */
export type TabbingOverride = 'manual' | 'always'

/**
 * Resolve where a document should open.
 *
 * An `override` wins outright: 'manual' always makes a new window, 'always'
 * always makes a tab. Otherwise `pref` decides; 2 (inFullScreen), -1 (respect
 * the system) and any unknown value fall back to the frontmost window's
 * full-screen state.
 */
export function resolveTabbing(
  pref: number,
  frontmostFullscreen: boolean,
  override?: TabbingOverride,
): TabbingMode {
  if (override === 'manual') return 'window'
  if (override === 'always') return 'tab'
  if (pref === 0) return 'window'
  if (pref === 1) return 'tab'
  return frontmostFullscreen ? 'tab' : 'window'
}
