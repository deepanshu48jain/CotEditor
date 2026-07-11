/**
 * Appearance-aware theme resolution (Swift: ThemeManager's
 * `userDefaultSettingName(inDarkMode:)` / `equivalentSettingName(to:forDark:)`).
 * The user's `theme` setting names a base choice; the theme actually applied
 * follows the window appearance by swapping to the " (Dark)" / " (Light)"
 * variant when one is installed — unless `pinsThemeAppearance` fixes it.
 */

/** whether the setting name is a dark theme (Swift: ThemeManager.isDark(name:)) */
export function isDarkThemeName(name: string): boolean {
  return name.endsWith('(Dark)')
}

/**
 * The installed dark or light variant of `name`, or null when none exists.
 * A light variant may be the bare base name ("Anura") or "… (Light)".
 */
export function equivalentThemeName(
  name: string,
  forDark: boolean,
  installed: readonly string[],
): string | null {
  const baseName = name.replace(/ \((?:Dark|Light)\)$/, '')
  const candidate = `${baseName} ${forDark ? '(Dark)' : '(Light)'}`
  if (installed.includes(candidate)) return candidate
  if (!forDark && installed.includes(baseName)) return baseName
  return null
}

/**
 * The theme to apply for the current appearance: the setting's matching
 * variant when available, the setting itself when installed, and the default
 * theme's variant as the last resort.
 */
export function resolveThemeName(
  setting: string,
  usesDark: boolean,
  pinsThemeAppearance: boolean,
  installed: readonly string[],
  defaultName: string,
): string {
  if (pinsThemeAppearance) return setting
  const equivalent = equivalentThemeName(setting, usesDark, installed)
  if (equivalent !== null) return equivalent
  if (installed.includes(setting)) return setting
  return equivalentThemeName(defaultName, usesDark, installed) ?? defaultName
}
