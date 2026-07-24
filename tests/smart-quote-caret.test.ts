import { describe, expect, it } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { insertBracket } from '@codemirror/autocomplete'
import { replaceQuotes } from '@renderer/editor/cm/textCommands'

/**
 * Item 3 (upstream fix for a caret jump): typing a quotation mark must leave the
 * insertion point immediately AFTER the just-inserted character — never jumping
 * past an auto-inserted partner or shifting because a substitution changed the
 * text length.
 *
 * Two substitution paths in this port carry that guarantee:
 *
 * 1. Auto-pairing (autoPairs.ts wraps @codemirror/autocomplete's closeBrackets;
 *    `insertBracket` is its pure, view-free core). Typing an opening quote inserts
 *    the pair and drops the caret between the two marks — i.e. immediately after
 *    the character that was typed.
 * 2. Smart-quote text substitution (textCommands.ts `replaceQuotes`): a straight
 *    quote maps to a single curly code point (U+2018/U+2019/U+201C/U+201D are all
 *    BMP, length 1), so it is a 1:1 replacement that cannot move a following caret.
 */

/** language data exposing the quote characters closeBrackets should auto-pair */
const quoteBrackets = EditorState.languageData.of(() => [
  { closeBrackets: { brackets: ['"', "'", '(', '[', '{'] } },
])

describe('auto-pair quote insertion (closeBrackets path)', () => {
  it('leaves the caret immediately after the typed double quote (between the pair)', () => {
    const state = EditorState.create({ doc: 'say ', selection: { anchor: 4 }, extensions: [quoteBrackets] })
    const tr = insertBracket(state, '"')
    expect(tr).not.toBeNull()
    expect(tr!.state.doc.toString()).toBe('say ""')
    // caret sits at 5 = the position right after the inserted opening quote, NOT at 6
    expect(tr!.state.selection.main.head).toBe(5)
    expect(tr!.state.selection.main.empty).toBe(true)
  })

  it('leaves the caret immediately after the typed single quote in an empty document', () => {
    const state = EditorState.create({ doc: '', selection: { anchor: 0 }, extensions: [quoteBrackets] })
    const tr = insertBracket(state, "'")
    expect(tr).not.toBeNull()
    expect(tr!.state.doc.toString()).toBe("''")
    expect(tr!.state.selection.main.head).toBe(1)
  })
})

describe('smart-quote substitution is length-preserving (no caret drift)', () => {
  it('maps each straight quote to a single-code-unit curly quote', () => {
    expect(replaceQuotes('"')).toBe('“') // opening double, length 1
    expect(replaceQuotes('"').length).toBe(1)
    expect(replaceQuotes("'").length).toBe(1)
    // a closing context still yields a single code unit
    expect(replaceQuotes('a"').length).toBe(2)
  })

  it('preserves the offset of text following a substituted quote', () => {
    const source = 'x"yy' // "x" then a typed quote at offset 1, caret would be at 2
    const substituted = replaceQuotes(source)
    // same length -> an insertion point recorded at any offset stays valid/put
    expect(substituted.length).toBe(source.length)
    expect(substituted).toBe('x”yy') // closing curly (prev char is a word char)
    // the caret that had been right after the typed quote (offset 2) still points
    // just past the (now curly) quote and before "yy"
    expect(substituted.slice(0, 2)).toBe('x”')
  })
})
