import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands, type CommandState } from '@renderer/commands/registry'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import { Invoke } from '@shared/ipc/channels'
import type { FontType, ModeOptions, Settings, WritingDirection } from '@shared/settings/types'

/** Settings-backed Format/View toggles (Show Invisibles, guides, wrap, line numbers). */

function toggle(key: keyof Pick<
  Settings,
  'showInvisibles' | 'showIndentGuides' | 'showPageGuide' | 'wrapLines' | 'showLineNumbers' | 'showNavigationBar'
>) {
  return {
    run: () => setSetting(key, !getSetting(key)),
    state: () => (getSetting(key) ? ('on' as const) : ('off' as const)),
  }
}

function mixedBooleanState(values: readonly boolean[]): CommandState {
  if (values.every(Boolean)) return 'on'
  if (values.every((value) => !value)) return 'off'
  return 'mixed'
}

function setModeFontType(fontType: FontType): void {
  const modes = getSetting('modes')
  const update = (mode: ModeOptions): ModeOptions => ({ ...mode, fontType })
  setSetting('modes', {
    ...modes,
    general: update(modes.general),
    code: update(modes.code),
  })
}

function fontTypeState(fontType: FontType): CommandState {
  const modes = getSetting('modes')
  const values = [modes.general.fontType === fontType, modes.code.fontType === fontType]
  return mixedBooleanState(values)
}

function adjustFontSize(delta: number): void {
  setSetting('fontSize', Math.max(6, Math.min(72, getSetting('fontSize') + delta)))
  setSetting(
    'monospacedFontSize',
    Math.max(6, Math.min(72, getSetting('monospacedFontSize') + delta)),
  )
}

function resetFontSettings(): void {
  setSetting('fontName', DEFAULT_SETTINGS.fontName)
  setSetting('fontSize', DEFAULT_SETTINGS.fontSize)
  setSetting('shouldAntialias', DEFAULT_SETTINGS.shouldAntialias)
  setSetting('ligature', DEFAULT_SETTINGS.ligature)
  setSetting('monospacedFontName', DEFAULT_SETTINGS.monospacedFontName)
  setSetting('monospacedFontSize', DEFAULT_SETTINGS.monospacedFontSize)
  setSetting('monospacedShouldAntialias', DEFAULT_SETTINGS.monospacedShouldAntialias)
  setSetting('monospacedLigature', DEFAULT_SETTINGS.monospacedLigature)
  setSetting('lineHeight', DEFAULT_SETTINGS.lineHeight)
  setSetting('modes', {
    ...getSetting('modes'),
    general: DEFAULT_SETTINGS.modes.general,
    code: DEFAULT_SETTINGS.modes.code,
  })
}

function toggleAntialias(): void {
  const next = !(
    getSetting('shouldAntialias') &&
    getSetting('monospacedShouldAntialias')
  )
  setSetting('shouldAntialias', next)
  setSetting('monospacedShouldAntialias', next)
}

function toggleLigatures(): void {
  const next = !(getSetting('ligature') && getSetting('monospacedLigature'))
  setSetting('ligature', next)
  setSetting('monospacedLigature', next)
}

function setTabWidth(tabWidth: number): void {
  setSetting('tabWidth', Math.max(1, Math.min(16, Math.trunc(tabWidth))))
}

function tabWidthState(tabWidth: number): CommandState {
  return getSetting('tabWidth') === tabWidth ? 'on' : 'off'
}

function setWritingDirection(direction: WritingDirection): void {
  setSetting('writingDirection', direction)
}

function directionState(direction: WritingDirection): CommandState {
  return getSetting('writingDirection') === direction ? 'on' : 'off'
}

export function registerFormatViewCommands(): () => void {
  return registerCommands({
    [Cmd.format.showFonts]: {
      run: () => void cotInvoke(Invoke.appOpenSettings),
    },
    [Cmd.format.fontStandard]: {
      run: () => setModeFontType('standard'),
      state: () => fontTypeState('standard'),
    },
    [Cmd.format.fontMonospaced]: {
      run: () => setModeFontType('monospaced'),
      state: () => fontTypeState('monospaced'),
    },
    [Cmd.format.fontBigger]: { run: () => adjustFontSize(1) },
    [Cmd.format.fontSmaller]: { run: () => adjustFontSize(-1) },
    [Cmd.format.fontReset]: { run: resetFontSettings },
    [Cmd.format.toggleAntialias]: {
      run: toggleAntialias,
      state: () =>
        mixedBooleanState([getSetting('shouldAntialias'), getSetting('monospacedShouldAntialias')]),
    },
    [Cmd.format.toggleLigatures]: {
      run: toggleLigatures,
      state: () => mixedBooleanState([getSetting('ligature'), getSetting('monospacedLigature')]),
    },
    [Cmd.format.tabWidth2]: {
      run: () => setTabWidth(2),
      state: () => tabWidthState(2),
    },
    [Cmd.format.tabWidth4]: {
      run: () => setTabWidth(4),
      state: () => tabWidthState(4),
    },
    [Cmd.format.tabWidth8]: {
      run: () => setTabWidth(8),
      state: () => tabWidthState(8),
    },
    [Cmd.format.tabWidthCustom]: {
      run: () => {
        const input = window.prompt('Tab width', String(getSetting('tabWidth')))
        if (input === null) return
        const parsed = Number.parseInt(input, 10)
        if (Number.isFinite(parsed)) setTabWidth(parsed)
      },
    },
    [Cmd.format.toggleAutoTabExpand]: {
      run: () => setSetting('autoExpandTab', !getSetting('autoExpandTab')),
      state: () => (getSetting('autoExpandTab') ? 'on' : 'off'),
    },
    [Cmd.format.showInvisibles]: toggle('showInvisibles'),
    [Cmd.format.showIndentGuides]: toggle('showIndentGuides'),
    [Cmd.format.showPageGuide]: toggle('showPageGuide'),
    [Cmd.format.orientationHorizontal]: {
      run: () => setWritingDirection(getSetting('writingDirection') === 'rtl' ? 'rtl' : 'ltr'),
      state: () => (getSetting('writingDirection') === 'vertical' ? 'off' : 'on'),
    },
    [Cmd.format.orientationVertical]: {
      run: () => setWritingDirection('vertical'),
      state: () => directionState('vertical'),
    },
    [Cmd.format.directionLtr]: {
      run: () => setWritingDirection('ltr'),
      state: () => directionState('ltr'),
    },
    [Cmd.format.directionRtl]: {
      run: () => setWritingDirection('rtl'),
      state: () => directionState('rtl'),
    },
    [Cmd.format.wrapLines]: toggle('wrapLines'),
    [Cmd.format.preventEditing]: {
      run: () => useUiStore.getState().togglePreventEditing(),
      state: () => (useUiStore.getState().preventEditing ? 'on' : 'off'),
    },
    [Cmd.view.showLineNumbers]: toggle('showLineNumbers'),
    [Cmd.view.showNavigationBar]: toggle('showNavigationBar'),
  })
}
