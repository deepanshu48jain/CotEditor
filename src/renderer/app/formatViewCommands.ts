import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands, type CommandState } from '@renderer/commands/registry'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import { activeMeta } from '@renderer/app/stores/docStore'
import { peekSyntax, useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { DEFAULT_SETTINGS } from '@shared/settings/defaults'
import { Invoke } from '@shared/ipc/channels'
import type { FontType, ModeOptions, Settings, SyntaxKind, WritingDirection } from '@shared/settings/types'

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

interface ActiveFontContext {
  syntaxName: string | null
  kind: SyntaxKind
  mode: ModeOptions
}

function contextFor(syntaxName: string | null, kind: SyntaxKind): ActiveFontContext {
  const modes = getSetting('modes')
  const override = syntaxName ? modes.syntaxes?.[syntaxName] : undefined
  return { syntaxName, kind, mode: { ...modes[kind], ...override } }
}

/** Best effort state for a menu opening before its syntax fetch has resolved. */
function activeFontContext(): ActiveFontContext {
  const syntaxName = activeMeta()?.syntaxName ?? null
  const syntax = syntaxName ? peekSyntax(syntaxName) : null
  // cache miss (first open, or evicted by a library refresh): warm it in the
  // background so the checkmarks target the right font profile from now on
  if (syntaxName !== null && syntax === undefined) {
    void useSyntaxThemeStore.getState().getSyntax(syntaxName)
  }
  return contextFor(syntaxName, syntax?.kind ?? 'general')
}

/** Resolve the active document's syntax before mutating a font setting. */
async function resolveActiveFontContext(): Promise<ActiveFontContext> {
  const syntaxName = activeMeta()?.syntaxName ?? null
  if (!syntaxName) return contextFor(null, 'general')
  const syntax = await useSyntaxThemeStore.getState().getSyntax(syntaxName)
  return contextFor(syntaxName, syntax?.kind ?? 'general')
}

function updateActiveMode(patch: Partial<ModeOptions>): void {
  void resolveActiveFontContext().then(({ syntaxName, kind }) => {
    const modes = getSetting('modes')
    if (syntaxName === null) {
      setSetting('modes', { ...modes, [kind]: { ...modes[kind], ...patch } })
      return
    }
    setSetting('modes', {
      ...modes,
      syntaxes: {
        ...(modes.syntaxes ?? {}),
        [syntaxName]: { ...(modes.syntaxes?.[syntaxName] ?? {}), ...patch },
      },
    })
  })
}

function setModeFontType(fontType: FontType): void {
  updateActiveMode({ fontType })
}

function fontTypeState(fontType: FontType): CommandState {
  return activeFontContext().mode.fontType === fontType ? 'on' : 'off'
}

function adjustFontSize(delta: number): void {
  void resolveActiveFontContext().then(({ mode }) => {
    const key = mode.fontType === 'standard' ? 'fontSize' : 'monospacedFontSize'
    setSetting(key, Math.max(6, Math.min(72, getSetting(key) + delta)))
  })
}

function resetFontSettings(): void {
  void resolveActiveFontContext().then(({ mode }) => {
    if (mode.fontType === 'standard') {
      setSetting('fontName', DEFAULT_SETTINGS.fontName)
      setSetting('fontSize', DEFAULT_SETTINGS.fontSize)
      setSetting('shouldAntialias', DEFAULT_SETTINGS.shouldAntialias)
      setSetting('ligature', DEFAULT_SETTINGS.ligature)
    } else {
      setSetting('monospacedFontName', DEFAULT_SETTINGS.monospacedFontName)
      setSetting('monospacedFontSize', DEFAULT_SETTINGS.monospacedFontSize)
      setSetting('monospacedShouldAntialias', DEFAULT_SETTINGS.monospacedShouldAntialias)
      setSetting('monospacedLigature', DEFAULT_SETTINGS.monospacedLigature)
    }
    setSetting('lineHeight', DEFAULT_SETTINGS.lineHeight)
  })
}

function toggleAntialias(): void {
  void resolveActiveFontContext().then(({ mode }) => {
    const key = mode.fontType === 'standard' ? 'shouldAntialias' : 'monospacedShouldAntialias'
    setSetting(key, !getSetting(key))
  })
}

function toggleLigatures(): void {
  void resolveActiveFontContext().then(({ mode }) => {
    const key = mode.fontType === 'standard' ? 'ligature' : 'monospacedLigature'
    setSetting(key, !getSetting(key))
  })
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
      // no system font panel on Windows: deep-link to Appearance, where the
      // font pickers live (Swift: orderFrontFontPanel:)
      run: () => void cotInvoke(Invoke.appOpenSettings, { pane: 'appearance' }),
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
      state: () => {
        const { mode } = activeFontContext()
        return mode.fontType === 'standard'
          ? (getSetting('shouldAntialias') ? 'on' : 'off')
          : (getSetting('monospacedShouldAntialias') ? 'on' : 'off')
      },
    },
    [Cmd.format.toggleLigatures]: {
      run: toggleLigatures,
      state: () => {
        const { mode } = activeFontContext()
        return mode.fontType === 'standard'
          ? (getSetting('ligature') ? 'on' : 'off')
          : (getSetting('monospacedLigature') ? 'on' : 'off')
      },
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
