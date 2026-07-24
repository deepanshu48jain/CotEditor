import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

/**
 * Per-view spellcheck attributes (the Windows stand-in for CotEditor's per-Mode
 * `continuousSpellChecking` / `automaticSpellingCorrection` — `spellcheck` and
 * `autocorrect` on the editable content element). `setSpellCheckerEnabled` is
 * per-session and so unusable per-document; autocorrect is best-effort.
 */
export interface SpellcheckOptions {
  spellcheck: boolean
  autocorrect: boolean
}

export function spellcheckAttributes(options: SpellcheckOptions): Extension {
  return EditorView.contentAttributes.of({
    spellcheck: options.spellcheck ? 'true' : 'false',
    autocorrect: options.autocorrect ? 'on' : 'off',
  })
}
