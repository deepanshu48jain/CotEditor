import { EditorState, type Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import type { Settings } from '@shared/settings/types'
import type { Syntax } from '@shared/syntax/model'
import { resolveModeOptions } from './modeOptions'

/**
 * Bracket / quote auto-pairing, ported from CotEditor's symbol-balancing in
 * `EditorTextView.insertText`. Wraps `@codemirror/autocomplete`'s
 * `closeBrackets()`, which already implements the three behaviors CotEditor has:
 * insert the closing symbol when an opener is typed, type over an
 * auto-inserted closer, and surround a non-empty selection.
 *
 * The bracket set is `()`, `[]`, `{}` plus every single-character string /
 * character delimiter (quotes) of the active syntax. It is supplied through the
 * `closeBrackets` language-data facet and recomputed live on every keystroke, so
 * switching syntax or toggling the Mode `automaticSymbolBalancing` setting takes
 * effect immediately — when balancing is off the bracket set is empty, which
 * makes `closeBrackets` a no-op.
 */

export interface AutoPairsConfig {
  getSyntax: () => Syntax | null
  getSettings: () => Settings
}

/** Characters in front of which a freshly opened bracket is still auto-closed. */
const CLOSE_BEFORE = ")]}:;>’”"

interface CloseBracketsData {
  brackets: string[]
  before: string
  stringPrefixes: string[]
}

/** Builds the live `closeBrackets` config from the current syntax + settings. */
function closeBracketsData(config: AutoPairsConfig): CloseBracketsData {
  const syntax = config.getSyntax()
  const mode = resolveModeOptions(config.getSettings(), syntax)
  if (!mode.automaticSymbolBalancing) {
    return { brackets: [], before: CLOSE_BEFORE, stringPrefixes: [] }
  }

  const brackets = ['(', '[', '{']
  const stringPrefixes: string[] = []
  const seen = new Set(brackets)
  const addQuotes = (delimiters: Syntax['stringDelimiters']): void => {
    for (const delimiter of delimiters) {
      // a symmetric single-character delimiter is a quote we can auto-pair
      if (delimiter.begin.length === 1 && delimiter.begin === delimiter.end && !seen.has(delimiter.begin)) {
        seen.add(delimiter.begin)
        brackets.push(delimiter.begin)
      }
      for (const prefix of delimiter.prefixes ?? []) {
        if (!stringPrefixes.includes(prefix)) stringPrefixes.push(prefix)
      }
    }
  }
  if (syntax) {
    addQuotes(syntax.stringDelimiters)
    addQuotes(syntax.characterDelimiters)
  }

  return { brackets, before: CLOSE_BEFORE, stringPrefixes }
}

export function autoPairs(config: AutoPairsConfig): Extension {
  return [
    EditorState.languageData.of(() => [{ closeBrackets: closeBracketsData(config) }]),
    closeBrackets(),
    // Backspace between an auto-inserted pair deletes both symbols
    keymap.of(closeBracketsKeymap),
  ]
}
