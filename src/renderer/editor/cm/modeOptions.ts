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

export interface ResolvedIndent {
  /** insert spaces (true) or a hard tab (false) */
  useSpaces: boolean
  /** indent width in columns */
  width: number
}

/**
 * The effective indentation for a document (CotEditor 7.1: per-Mode indentation
 * style and width). The Mode's own `indentStyle`/`indentWidth` win when set;
 * `'inherit'`/`0` (and legacy settings missing the fields) defer to the global
 * Edit-pane `autoExpandTab`/`tabWidth`. A per-document detected style, when
 * present, is layered on top of this by the editor.
 */
export function resolveIndentOptions(settings: Settings, syntax: Syntax | null): ResolvedIndent {
  const mode = resolveModeOptions(settings, syntax)
  const style = mode.indentStyle ?? 'inherit'
  const useSpaces = style === 'inherit' ? settings.autoExpandTab : style === 'space'
  const width = mode.indentWidth && mode.indentWidth > 0 ? mode.indentWidth : settings.tabWidth
  return { useSpaces, width }
}

export interface ResolvedSpellcheck {
  /** continuous (as-you-type) spell checking */
  spellcheck: boolean
  /** automatic spelling correction */
  autocorrect: boolean
}

/**
 * The effective spellcheck options for a document, resolved from the active
 * Mode's `continuousSpellChecking` / `automaticSpellingCorrection` with the same
 * precedence as {@link resolveIndentOptions} (per-kind default + per-syntax
 * override). A `null` syntax falls back to the `general` mode.
 */
export function resolveSpellcheckOptions(
  settings: Settings,
  syntax: Syntax | null,
): ResolvedSpellcheck {
  const mode = resolveModeOptions(settings, syntax)
  return {
    spellcheck: mode.continuousSpellChecking,
    autocorrect: mode.automaticSpellingCorrection,
  }
}
