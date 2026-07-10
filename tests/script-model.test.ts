import { describe, expect, it } from 'vitest'
import { parseScriptIO, parseScriptName } from '../src/shared/scripting/model'

describe('parseScriptName', () => {
  it('parses a plain name', () => {
    expect(parseScriptName('Insert Date.py')).toEqual({
      title: 'Insert Date',
      shortcut: null,
      order: null,
    })
  })

  it('strips the numeric order prefix', () => {
    expect(parseScriptName('02) Insert Date.py')).toEqual({
      title: 'Insert Date',
      shortcut: null,
      order: 2,
    })
  })

  it('maps shortcut modifier symbols to Windows keys', () => {
    // @ (Cmd) -> Ctrl
    expect(parseScriptName('Insert Date.@d.py').shortcut).toBe('Ctrl+D')
    // $ (Shift) + @ (Cmd) -> Ctrl+Shift
    expect(parseScriptName('Wrap.$@w.ps1').shortcut).toBe('Ctrl+Shift+W')
    // ~ (Option) -> Alt
    expect(parseScriptName('Run.~r.js').shortcut).toBe('Alt+R')
  })

  it('strips order and shortcut together', () => {
    const parsed = parseScriptName('01) Tidy Up.@t.rb')
    expect(parsed).toEqual({ title: 'Tidy Up', shortcut: 'Ctrl+T', order: 1 })
  })

  it('ignores a bare-key suffix without a modifier', () => {
    // no modifier symbol: not a shortcut extension
    expect(parseScriptName('notes.v1.py').shortcut).toBeNull()
  })
})

describe('parseScriptIO', () => {
  it('reads the input and output directives', () => {
    const source = [
      '#!/usr/bin/env python3',
      '# %%%{CotEditorXInput=Selection}%%%',
      '# %%%{CotEditorXOutput=ReplaceSelection}%%%',
      'import sys',
    ].join('\n')
    expect(parseScriptIO(source)).toEqual({ input: 'selection', output: 'replaceSelection' })
  })

  it('supports the 7.0 CurrentLine keywords', () => {
    const source = [
      '# %%%{CotEditorXInput=CurrentLine}%%%',
      '# %%%{CotEditorXOutput=ReplaceCurrentLine}%%%',
    ].join('\n')
    expect(parseScriptIO(source)).toEqual({ input: 'currentLine', output: 'replaceCurrentLine' })
  })

  it('defaults to none/discard without directives or with unknown values', () => {
    expect(parseScriptIO('echo hello')).toEqual({ input: 'none', output: 'discard' })
    expect(parseScriptIO('# %%%{CotEditorXInput=Bogus}%%%')).toEqual({
      input: 'none',
      output: 'discard',
    })
  })

  it('reads AllText / NewDocument combos', () => {
    const source = [
      '# %%%{CotEditorXInput=AllText}%%%',
      '# %%%{CotEditorXOutput=NewDocument}%%%',
    ].join('\n')
    expect(parseScriptIO(source)).toEqual({ input: 'allText', output: 'newDocument' })
  })
})
