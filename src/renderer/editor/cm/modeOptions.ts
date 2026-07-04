import type { ModeOptions, Settings } from '@shared/settings/types'
import type { Syntax } from '@shared/syntax/model'

/**
 * Resolves the effective {@link ModeOptions} for a document, mirroring
 * CotEditor's `ModeManager.setting(for:)`: start from the per-kind default
 * (`general` or `code`) and layer any per-syntax overrides on top.
 *
 * A `null` syntax (no syntax resolved yet) falls back to the `general` mode.
 */
export function resolveModeOptions(settings: Settings, syntax: Syntax | null): ModeOptions {
  const kind = syntax?.kind ?? 'general'
  const base = settings.modes[kind]
  const override = syntax ? settings.modes.syntaxes?.[syntax.name] : undefined
  return override ? { ...base, ...override } : base
}
