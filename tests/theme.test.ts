import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDarkTheme, parseTheme, themeToCssVars } from '@shared/theme/model'
import { hexToRgba, syntaxHighlightCss } from '@renderer/theme/applyTheme'

const themesDir = join(__dirname, '..', 'resources', 'themes')

function loadTheme(fileName: string) {
  const json = readFileSync(join(themesDir, `${fileName}.cottheme`), 'utf8')
  return parseTheme(fileName, json)
}

describe('parseTheme', () => {
  it('parses Anura syntax and base colors', () => {
    const anura = loadTheme('Anura')
    expect(anura.syntax.keywords).toBe('#1b556b')
    expect(anura.syntax.comments).toBe('#66747a')
    expect(anura.background).toBe('#fafafa')
    expect(anura.text).toBe('#313131')
    expect(anura.selection.usesSystemSetting).toBe(true)
    expect(anura.lineHighlight).toBe('#e3e3e3b3')
  })

  it('parses Anura (Dark) colors and its embedded name', () => {
    const dark = loadTheme('Anura (Dark)')
    expect(dark.name).toBe('Anura (Dark)')
    expect(dark.syntax.keywords).toBe('#5199b3')
    expect(dark.background).toBe('#1f1f1f')
  })

  it('defaults missing keys to neutral gray', () => {
    const theme = parseTheme('Empty', '{}')
    expect(theme.syntax.keywords).toBe('#808080')
    expect(theme.background).toBe('#808080')
    expect(theme.selection.usesSystemSetting).toBe(false)
  })
})

describe('isDarkTheme', () => {
  it('is false for the light Anura theme', () => {
    expect(isDarkTheme(loadTheme('Anura'))).toBe(false)
  })

  it('is true for the dark Anura theme', () => {
    expect(isDarkTheme(loadTheme('Anura (Dark)'))).toBe(true)
  })
})

describe('themeToCssVars', () => {
  it('emits editor and syntax variables', () => {
    const vars = themeToCssVars(loadTheme('Anura'))
    expect(vars['--editor-bg']).toBe('#fafafa')
    expect(vars['--cot-comments']).toBe('#66747a')
    expect(vars['--cot-keywords']).toBe('#1b556b')
    expect(vars['--editor-line-highlight']).toBe('#e3e3e3b3')
    expect(vars['--editor-highlight']).toBe('#5da810')
    // line number is derived (no dedicated entry in the theme file)
    expect(vars['--editor-linenumber']).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('applyTheme helpers', () => {
  it('maps every syntax class to its color variable', () => {
    const css = syntaxHighlightCss()
    expect(css).toContain('.cm-cot-keywords { color: var(--cot-keywords); }')
    expect(css).toContain('.cm-cot-comments { color: var(--cot-comments); }')
  })

  it('converts hex colors to rgba, preserving alpha', () => {
    expect(hexToRgba('#e3e3e3b3')).toBe('rgba(227, 227, 227, 0.7019607843137254)')
    expect(hexToRgba('#1b556b')).toBe('rgba(27, 85, 107, 1)')
    expect(hexToRgba('#1b556b', 0.5)).toBe('rgba(27, 85, 107, 0.5)')
  })
})
