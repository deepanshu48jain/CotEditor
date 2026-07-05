import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import {
  SETTINGS_ARCHIVE_FORMAT,
  parseSettingsArchive,
  serializeSettingsArchive,
  settingsDifferingFromDefaults,
} from '@shared/settings/archive'

describe('settings archive', () => {
  it('serializes a full self-describing settings archive', () => {
    const json = serializeSettingsArchive(
      { ...DEFAULT_SETTINGS, tabWidth: 2, theme: 'Dendrobates' },
      new Date('2026-07-05T00:00:00.000Z'),
    )
    const parsed = JSON.parse(json) as Record<string, unknown>
    expect(parsed.format).toBe(SETTINGS_ARCHIVE_FORMAT)
    expect(parsed.exportedAt).toBe('2026-07-05T00:00:00.000Z')
    expect((parsed.settings as Record<string, unknown>).tabWidth).toBe(2)
    expect((parsed.settings as Record<string, unknown>).theme).toBe('Dendrobates')
  })

  it('parses archive files as reset-to-archive imports', () => {
    const json = serializeSettingsArchive(
      { ...DEFAULT_SETTINGS, showLineNumbers: false },
      new Date('2026-07-05T00:00:00.000Z'),
    )
    const result = parseSettingsArchive(json)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.resetMissingToDefault).toBe(true)
    expect(result.settings.showLineNumbers).toBe(false)
    expect(result.settings.tabWidth).toBe(DEFAULT_SETTINGS.tabWidth)
  })

  it('accepts old partial settings objects without resetting missing settings', () => {
    const result = parseSettingsArchive(JSON.stringify({ tabWidth: 8, unknownKey: true }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.resetMissingToDefault).toBe(false)
    expect(result.settings).toEqual({ tabWidth: 8 })
    expect(result.warnings).toEqual(['Ignored unknown setting: unknownKey'])
  })

  it('rejects invalid JSON and invalid setting-only files', () => {
    expect(parseSettingsArchive('{').ok).toBe(false)
    expect(parseSettingsArchive(JSON.stringify({ unexpected: true })).ok).toBe(false)
  })

  it('keeps only non-default settings when calculating overrides', () => {
    expect(settingsDifferingFromDefaults({ ...DEFAULT_SETTINGS, tabWidth: 2 })).toEqual({
      tabWidth: 2,
    })
  })
})
