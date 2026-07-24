import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/settings/defaults'
import type { Settings } from '../src/shared/settings/types'
import type { Syntax } from '../src/shared/syntax/model'
import { DocumentSession, syncAnnotation } from '../src/renderer/editor/DocumentSession'
import { buildPaneExtensions, resolveEditorFontOptions } from '../src/renderer/editor/EditorPane'
import { resolveSpellcheckOptions } from '../src/renderer/editor/cm/modeOptions'

const makeSettings = (overrides: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  ...overrides,
})

const makePane = (text: string, overrides: Partial<Settings> = {}) => {
  const session = new DocumentSession('doc-test', text)
  const state = session.createPaneState(
    buildPaneExtensions({
      session,
      paneId: 'pane-1',
      getSettings: () => makeSettings(overrides),
    }),
  )
  return { session, state }
}

describe('buildPaneExtensions (headless)', () => {
  it('creates an EditorState from the session document without a DOM', () => {
    const { state } = makePane('hello\nworld')
    expect(state.doc.toString()).toBe('hello\nworld')
  })

  it('honors the tabWidth setting via EditorState.tabSize', () => {
    const { state } = makePane('a', { tabWidth: 8 })
    expect(state.tabSize).toBe(8)

    const { state: defaultState } = makePane('a')
    expect(defaultState.tabSize).toBe(DEFAULT_SETTINGS.tabWidth)
  })

  it('resolves the correct live profile for general, code, and syntax-override modes', () => {
    const settings = makeSettings({
      fontName: 'Segoe UI',
      fontSize: 15,
      shouldAntialias: true,
      ligature: false,
      monospacedFontName: 'Cascadia Code',
      monospacedFontSize: 13,
      monospacedShouldAntialias: false,
      monospacedLigature: true,
    })
    const codeSyntax = { name: 'TypeScript', kind: 'code' } as Syntax

    expect(resolveEditorFontOptions(settings, null)).toMatchObject({
      fontName: 'Segoe UI', fontSize: 15, antialias: true, ligature: false,
    })
    expect(resolveEditorFontOptions(settings, codeSyntax)).toMatchObject({
      fontName: 'Cascadia Code', fontSize: 13, antialias: false, ligature: true,
    })

    const overridden = makeSettings({
      ...settings,
      modes: {
        ...settings.modes,
        syntaxes: { TypeScript: { fontType: 'standard' } },
      },
    })
    expect(resolveEditorFontOptions(overridden, codeSyntax)).toMatchObject({
      fontName: 'Segoe UI', fontSize: 15,
    })
  })

  it('routes doc-changing transactions into the session', () => {
    const { session, state } = makePane('hello\nworld')
    const tr = state.update({
      changes: { from: 5, to: 5, insert: '!' },
      userEvent: 'input.type',
    })
    session.applyFromPane('pane-1', tr)

    expect(session.getText()).toBe('hello!\nworld')
    expect(session.doc.toString()).toBe(tr.newDoc.toString())
    expect(session.isDirty).toBe(true)
    expect(session.canUndo).toBe(true)
  })

  it('ignores sync-annotated transactions (replays never loop back)', () => {
    const { session, state } = makePane('hello\nworld')
    const tr = state.update({
      changes: { from: 0, to: 0, insert: 'x' },
      annotations: syncAnnotation.of(true),
    })
    session.applyFromPane('pane-1', tr)

    expect(session.getText()).toBe('hello\nworld')
    expect(session.isDirty).toBe(false)
    expect(session.canUndo).toBe(false)
  })

  it('session.undo restores the text changed through a pane', () => {
    const { session, state } = makePane('hello\nworld')
    const tr = state.update({
      changes: { from: 5, to: 5, insert: '!' },
      userEvent: 'input.type',
    })
    session.applyFromPane('pane-1', tr)

    expect(session.undo('pane-1')).toBe(true)
    expect(session.getText()).toBe('hello\nworld')
    expect(session.isDirty).toBe(false)
    expect(session.canRedo).toBe(true)
  })
})

describe('resolveSpellcheckOptions', () => {
  it('resolves from the general mode for a null syntax', () => {
    const settings = makeSettings()
    expect(resolveSpellcheckOptions(settings, null)).toEqual({
      spellcheck: settings.modes.general.continuousSpellChecking,
      autocorrect: settings.modes.general.automaticSpellingCorrection,
    })
  })

  it('resolves from the code mode for a code syntax', () => {
    const settings = makeSettings()
    const codeSyntax = { name: 'TypeScript', kind: 'code' } as Syntax
    expect(resolveSpellcheckOptions(settings, codeSyntax)).toEqual({
      spellcheck: settings.modes.code.continuousSpellChecking,
      autocorrect: settings.modes.code.automaticSpellingCorrection,
    })
  })

  it('layers a per-syntax override on top of the kind default', () => {
    const codeSyntax = { name: 'TypeScript', kind: 'code' } as Syntax
    const settings = makeSettings({
      modes: {
        ...DEFAULT_SETTINGS.modes,
        syntaxes: {
          TypeScript: { continuousSpellChecking: true, automaticSpellingCorrection: true },
        },
      },
    })
    expect(resolveSpellcheckOptions(settings, codeSyntax)).toEqual({
      spellcheck: true,
      autocorrect: true,
    })
  })
})
