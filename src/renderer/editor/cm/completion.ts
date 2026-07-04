import { Prec, type Extension } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import {
  autocompletion,
  completeFromList,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete'
import type { Settings } from '@shared/settings/types'
import { completionWords, type Syntax } from '@shared/syntax/highlightParser'
import { resolveModeOptions } from './modeOptions'

/**
 * Autocompletion, ported from CotEditor's completion (`rangeForUserCompletion`,
 * `CompletionWordTypes`). Two completion sources feed the popup:
 *
 * - document words — every word-like token already present in the document;
 * - syntax words — the syntax's completion list (`completionWords`).
 *
 * Which sources contribute is decided live from the Mode `completionWordTypes`
 * option (`document` / `syntax`; `standard`, the macOS system dictionary, has no
 * Windows equivalent and is a no-op). Automatic (as-you-type) completion follows
 * the Mode `automaticCompletion` option — when it is off the sources only answer
 * explicit (Ctrl-Space) requests, so manual completion always works.
 */

export interface CompletionConfig {
  getSyntax: () => Syntax | null
  getSettings: () => Settings
}

/** A word must be at least this long to trigger completion automatically. */
const MIN_AUTO_LENGTH = 3
/** Word-like token used for both scanning and matching before the caret. */
const WORD = /[\p{L}\p{N}_$]+/u
const WORD_TAIL = /^[\p{L}\p{N}_$]*$/u
/** Cap the scan / option count so completion stays responsive on huge files. */
const MAX_SCAN_CHARS = 2_000_000
const MAX_WORDS = 2_000

function activeMode(config: CompletionConfig): Settings['modes']['general'] {
  return resolveModeOptions(config.getSettings(), config.getSyntax())
}

/** Whether a source of the given word type should answer this request. */
function shouldComplete(
  config: CompletionConfig,
  type: 'document' | 'syntax',
  context: CompletionContext,
): boolean {
  const mode = activeMode(config)
  if (!mode.completionWordTypes.includes(type)) return false
  return context.explicit || mode.automaticCompletion
}

/** Collects distinct word-like tokens from `text`, excluding `typed`. */
function collectDocumentWords(text: string, typed: string): Completion[] {
  const scan = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text
  const regex = new RegExp(WORD.source, 'gu')
  const seen = new Set<string>([typed])
  const options: Completion[] = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(scan)) !== null) {
    const word = match[0]
    if (seen.has(word)) continue
    seen.add(word)
    options.push({ label: word, type: 'text' })
    if (options.length >= MAX_WORDS) break
  }
  return options
}

/** Completion source drawing on the words already present in the document. */
export function documentWordSource(config: CompletionConfig): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    if (!shouldComplete(config, 'document', context)) return null

    const token = context.matchBefore(WORD)
    if (!token || token.from === token.to) return null
    if (!context.explicit && token.to - token.from < MIN_AUTO_LENGTH) return null

    const options = collectDocumentWords(context.state.doc.toString(), token.text)
    if (options.length === 0) return null

    return { from: token.from, options, validFor: WORD_TAIL }
  }
}

/** Completion source drawing on the syntax definition's completion words. */
export function syntaxWordSource(config: CompletionConfig): CompletionSource {
  return (context: CompletionContext) => {
    if (!shouldComplete(config, 'syntax', context)) return null

    const syntax = config.getSyntax()
    if (!syntax) return null
    const words = completionWords(syntax)
    if (words.length === 0) return null

    const token = context.matchBefore(WORD)
    if (!context.explicit && (!token || token.to - token.from < MIN_AUTO_LENGTH)) return null

    return completeFromList(words.map((label) => ({ label, type: 'keyword' })))(context)
  }
}

export function completionExtension(config: CompletionConfig): Extension {
  return [
    autocompletion({
      activateOnTyping: true,
      activateOnTypingDelay: 250,
      override: [documentWordSource(config), syntaxWordSource(config)],
    }),
    // highest precedence so accept-on-Enter beats the smart-indent Enter binding
    Prec.highest(keymap.of(completionKeymap)),
  ]
}
