import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ENCODING_PRIORITY,
  DEFAULT_MODE_OPTIONS,
  DEFAULT_SETTINGS,
  ENCODING_DISPLAY_NAMES,
} from '@shared/settings/defaults'

describe('DEFAULT_SETTINGS', () => {
  it('matches CotEditor spot values', () => {
    expect(DEFAULT_SETTINGS.tabWidth).toBe(4)
    // DefaultSettings.swift ships 1.3 (the task brief said 1.2; the Swift source wins)
    expect(DEFAULT_SETTINGS.lineHeight).toBe(1.3)
    expect(DEFAULT_SETTINGS.pageGuideColumn).toBe(80)
    expect(DEFAULT_SETTINGS.wrapLines).toBe(true)
    expect(DEFAULT_SETTINGS.showStatusBarLines).toBe(true)
    expect(DEFAULT_SETTINGS.showStatusBarWords).toBe(false)
    expect(DEFAULT_SETTINGS.showStatusBarColumn).toBe(false)
    expect(DEFAULT_SETTINGS.showLineNumbers).toBe(true)
    expect(DEFAULT_SETTINGS.showInvisibles).toBe(false)
    expect(DEFAULT_SETTINGS.highlightCurrentLine).toBe(false)
    expect(DEFAULT_SETTINGS.autoIndent).toBe(true)
    expect(DEFAULT_SETTINGS.autoExpandTab).toBe(false)
    expect(DEFAULT_SETTINGS.highlightBraces).toBe(true)
    expect(DEFAULT_SETTINGS.selectionInstanceHighlightDelay).toBe(0.5)
    expect(DEFAULT_SETTINGS.theme).toBe('Anura')
    expect(DEFAULT_SETTINGS.syntax).toBe('Plain Text')
    expect(DEFAULT_SETTINGS.lineEnding).toBe('lf')
    expect(DEFAULT_SETTINGS.encoding).toBe('utf-8')
    expect(DEFAULT_SETTINGS.saveUTF8BOM).toBe(false)
    expect(DEFAULT_SETTINGS.windowAlpha).toBe(1.0)
    expect(DEFAULT_SETTINGS.documentAppearance).toBe('system')
    expect(DEFAULT_SETTINGS.findIsWrap).toBe(true)
    expect(DEFAULT_SETTINGS.findRegexIsMultiline).toBe(true)
    expect(DEFAULT_SETTINGS.countUnit).toBe('graphemeCluster')
    expect(DEFAULT_SETTINGS.largeFileAlertThreshold).toBe(200 * 1024 * 1024)
    expect(DEFAULT_SETTINGS.maximumRecentSyntaxCount).toBe(6)
  })

  it('has the Step 0 parity-contract defaults', () => {
    expect(DEFAULT_SETTINGS.fileScopes).toEqual([])
    expect(DEFAULT_SETTINGS.folderFindSelectedScope).toBeNull()
    expect(DEFAULT_SETTINGS.beginCustomSurroundString).toBe('')
    expect(DEFAULT_SETTINGS.endCustomSurroundString).toBe('')
    expect(DEFAULT_SETTINGS.openOptionsShowsHiddenFiles).toBe(false)
  })

  it('uses the Windows font adaptations', () => {
    expect(DEFAULT_SETTINGS.fontName).toBe('Inter')
    expect(DEFAULT_SETTINGS.fontSize).toBe(13)
    expect(DEFAULT_SETTINGS.monospacedFontName).toBe('Consolas')
    expect(DEFAULT_SETTINGS.monospacedFontSize).toBe(12)
  })

  it('has kind-specific mode option defaults', () => {
    expect(DEFAULT_MODE_OPTIONS.general.fontType).toBe('standard')
    expect(DEFAULT_MODE_OPTIONS.general.continuousSpellChecking).toBe(true)
    expect(DEFAULT_MODE_OPTIONS.general.automaticSymbolBalancing).toBe(false)
    expect(DEFAULT_MODE_OPTIONS.general.completionWordTypes).toEqual(['standard', 'document'])
    expect(DEFAULT_MODE_OPTIONS.code.fontType).toBe('monospaced')
    expect(DEFAULT_MODE_OPTIONS.code.continuousSpellChecking).toBe(false)
    expect(DEFAULT_MODE_OPTIONS.code.automaticSymbolBalancing).toBe(true)
    expect(DEFAULT_MODE_OPTIONS.code.completionWordTypes).toEqual(['document', 'syntax'])
    expect(DEFAULT_SETTINGS.modes.general).toEqual(DEFAULT_MODE_OPTIONS.general)
    expect(DEFAULT_SETTINGS.modes.code).toEqual(DEFAULT_MODE_OPTIONS.code)
  })
})

describe('DEFAULT_ENCODING_PRIORITY', () => {
  it('starts with utf-8', () => {
    expect(DEFAULT_ENCODING_PRIORITY[0]).toBe('utf-8')
  })

  it('contains the major CJK encodings', () => {
    for (const label of ['shift_jis', 'euc-jp', 'gb18030', 'big5', 'euc-kr']) {
      expect(DEFAULT_ENCODING_PRIORITY).toContain(label)
    }
  })

  it('has at least 8 null separators', () => {
    const separators = DEFAULT_ENCODING_PRIORITY.filter((entry) => entry === null)
    expect(separators.length).toBeGreaterThanOrEqual(8)
  })

  it('has no duplicate labels', () => {
    const labels = DEFAULT_ENCODING_PRIORITY.filter((entry) => entry !== null)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it('has a display name for every label', () => {
    for (const label of DEFAULT_ENCODING_PRIORITY) {
      if (label === null) continue
      expect(ENCODING_DISPLAY_NAMES[label], label).toBeTruthy()
    }
    expect(ENCODING_DISPLAY_NAMES['utf-8']).toBe('Unicode (UTF-8)')
    expect(ENCODING_DISPLAY_NAMES['shift_jis']).toBe('Japanese (Shift JIS)')
  })

  it('is the default encodingList setting', () => {
    expect(DEFAULT_SETTINGS.encodingList).toEqual(DEFAULT_ENCODING_PRIORITY)
  })
})
