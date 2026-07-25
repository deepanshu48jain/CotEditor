import { EditorView } from '@codemirror/view'

/**
 * Base editor look, driven entirely by CSS variables declared in
 * src/renderer/theme/editor-vars.css. Phase 3's theme loader switches themes
 * by rewriting the variable values only; the extension itself never changes.
 */
export const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--editor-bg)',
    color: 'var(--editor-text)',
    fontSize: 'var(--editor-font-size)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--editor-font)',
    lineHeight: 'var(--editor-line-height)',
  },
  '.cm-content': {
    caretColor: 'var(--editor-caret)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--editor-caret)',
  },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    {
      backgroundColor: 'var(--editor-selection)',
    },
  '.cm-activeLine': {
    backgroundColor: 'var(--editor-line-highlight)',
  },
  // upstream's LineNumberView draws the caret line's number bold and in the
  // regular text colour, so it stands out from the dimmed neighbours; both
  // values are theme variables, so this reads correctly in dark mode too.
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--editor-line-highlight)',
    color: 'var(--editor-text)',
    fontWeight: '700',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--editor-linenumber)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    fontSize: '0.85em',
  },
})
