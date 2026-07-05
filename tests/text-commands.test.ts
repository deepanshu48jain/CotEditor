import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state'
import {
  enclosingSymbolsRange,
  parseUnicodeInput,
  replaceDashes,
  replaceQuotes,
  replaceTextSubstitutions,
  selectEnclosingSymbols,
  selectWord,
  straightenQuotes,
  transformSelectionOrDocument,
  wordRangeAt,
} from '../src/renderer/editor/cm/textCommands'
import {
  richTextHtml,
  selectedPlainText,
} from '../src/renderer/editor/cm/clipboardCommands'

function stateWith(doc: string, selection: EditorSelection): EditorState {
  return EditorState.create({
    doc,
    selection,
    extensions: [EditorState.allowMultipleSelections.of(true)],
  })
}

function apply(
  command: (target: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean,
  state: EditorState,
): { handled: boolean; next: EditorState | null } {
  let next: EditorState | null = null
  const handled = command({ state, dispatch: (tr) => (next = tr.state) })
  return { handled, next }
}

const spans = (state: EditorState) => state.selection.ranges.map((range) => [range.from, range.to])

describe('word selection helpers', () => {
  it('finds the word touching the caret', () => {
    expect(wordRangeAt('alpha beta', 1)).toEqual({ from: 0, to: 5 })
    expect(wordRangeAt('alpha beta', 5)).toEqual({ from: 0, to: 5 })
    expect(wordRangeAt('alpha beta', 6)).toEqual({ from: 6, to: 10 })
  })

  it('selects the word at each active range head', () => {
    const { next } = apply(selectWord, stateWith('alpha beta', EditorSelection.single(8)))
    expect(spans(next!)).toEqual([[6, 10]])
  })
})

describe('selectEnclosingSymbols', () => {
  it('selects the smallest bracket pair around the cursor', () => {
    const doc = '(one [two])'
    const { next } = apply(selectEnclosingSymbols, stateWith(doc, EditorSelection.single(7)))
    expect(spans(next!)).toEqual([[5, 10]])
  })

  it('expands from an inner pair to the next outer pair', () => {
    const doc = '(one [two])'
    const { next } = apply(selectEnclosingSymbols, stateWith(doc, EditorSelection.single(5, 10)))
    expect(spans(next!)).toEqual([[0, 11]])
  })

  it('handles quote pairs', () => {
    const doc = 'call("value")'
    expect(enclosingSymbolsRange(doc, EditorSelection.cursor(7))).toEqual({ from: 5, to: 12 })
  })
})

describe('Unicode input parsing', () => {
  it('accepts common hexadecimal code point forms', () => {
    expect(parseUnicodeInput('U+2022')).toBe('\u2022')
    expect(parseUnicodeInput('0x20AC')).toBe('\u20ac')
    expect(parseUnicodeInput('1F600')).toBe('\ud83d\ude00')
  })

  it('rejects invalid and surrogate code points', () => {
    expect(parseUnicodeInput('xyz')).toBeNull()
    expect(parseUnicodeInput('D800')).toBeNull()
    expect(parseUnicodeInput('110000')).toBeNull()
  })
})

describe('text substitutions', () => {
  it('replaces straight quotes with directional quotes', () => {
    expect(replaceQuotes('"Hello", it\'s ok')).toBe('\u201cHello\u201d, it\u2019s ok')
  })

  it('straightens curly quotes', () => {
    expect(straightenQuotes('\u201cHello\u201d \u2018there\u2019')).toBe('"Hello" \'there\'')
  })

  it('replaces dash runs', () => {
    expect(replaceDashes('a---b -- c')).toBe('a\u2014b \u2013 c')
  })

  it('applies common Windows text replacements', () => {
    expect(replaceTextSubstitutions('(c) (TM) ... 1/2')).toBe('\u00a9 \u2122 \u2026 \u00bd')
  })

  it('transforms selected text without touching the rest of the document', () => {
    const state = stateWith('before "x" after', EditorSelection.single(7, 10))
    const { next } = apply(transformSelectionOrDocument(replaceQuotes), state)
    expect(next!.doc.toString()).toBe('before \u201cx\u201d after')
  })
})

describe('clipboard helpers', () => {
  it('joins multiple selections with newlines for clipboard text', () => {
    const state = stateWith(
      'alpha beta gamma',
      EditorSelection.create([EditorSelection.range(0, 5), EditorSelection.range(11, 16)]),
    )
    expect(selectedPlainText(state)).toBe('alpha\ngamma')
  })

  it('escapes copied HTML while preserving preformatted text', () => {
    const html = richTextHtml('<tag>&"', {
      fontFamily: 'Consolas',
      fontSize: '12px',
      lineHeight: '16px',
    })
    expect(html).toContain('&lt;tag&gt;&amp;&quot;')
    expect(html).toContain('white-space:pre-wrap')
  })
})
