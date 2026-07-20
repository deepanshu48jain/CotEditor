import { describe, expect, it } from 'vitest'
import { resolveIndentOptions } from '../src/renderer/editor/cm/modeOptions'
import { DEFAULT_SETTINGS } from '../src/shared/settings/defaults'
import type { Settings } from '../src/shared/settings/types'
import type { Syntax } from '../src/shared/syntax/model'

const codeSyntax = { kind: 'code', name: 'Python' } as Syntax

const withSettings = (overrides: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...overrides })

describe('resolveIndentOptions', () => {
  it('inherits the global indent when the mode defers', () => {
    const s = withSettings({ autoExpandTab: true, tabWidth: 3 })
    expect(resolveIndentOptions(s, null)).toEqual({ useSpaces: true, width: 3 })
  })

  it('lets a base mode override the global style and width', () => {
    const s = withSettings({
      autoExpandTab: false,
      tabWidth: 8,
      modes: {
        ...DEFAULT_SETTINGS.modes,
        code: { ...DEFAULT_SETTINGS.modes.code, indentStyle: 'space', indentWidth: 2 },
      },
    })
    expect(resolveIndentOptions(s, codeSyntax)).toEqual({ useSpaces: true, width: 2 })
  })

  it('lets a per-syntax override win over its base mode', () => {
    const s = withSettings({
      autoExpandTab: false,
      tabWidth: 8,
      modes: { ...DEFAULT_SETTINGS.modes, syntaxes: { Python: { indentStyle: 'space', indentWidth: 4 } } },
    })
    expect(resolveIndentOptions(s, codeSyntax)).toEqual({ useSpaces: true, width: 4 })
  })

  it('treats indentWidth 0 as "inherit the global width"', () => {
    const s = withSettings({
      tabWidth: 6,
      modes: {
        ...DEFAULT_SETTINGS.modes,
        code: { ...DEFAULT_SETTINGS.modes.code, indentStyle: 'tab', indentWidth: 0 },
      },
    })
    expect(resolveIndentOptions(s, codeSyntax)).toEqual({ useSpaces: false, width: 6 })
  })

  it('falls back to the global when legacy mode data lacks the fields', () => {
    const legacyCode = { ...DEFAULT_SETTINGS.modes.code } as Record<string, unknown>
    delete legacyCode.indentStyle
    delete legacyCode.indentWidth
    const s = withSettings({
      autoExpandTab: true,
      tabWidth: 4,
      modes: { ...DEFAULT_SETTINGS.modes, code: legacyCode as never },
    })
    expect(resolveIndentOptions(s, codeSyntax)).toEqual({ useSpaces: true, width: 4 })
  })
})
