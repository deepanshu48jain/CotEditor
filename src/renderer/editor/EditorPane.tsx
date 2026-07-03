import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  Compartment,
  EditorSelection,
  EditorState,
  countColumn,
  type Extension,
  type StateEffect,
} from '@codemirror/state'
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
  type KeyBinding,
  type ViewUpdate,
} from '@codemirror/view'
import { defaultKeymap } from '@codemirror/commands'
import type { Settings } from '@shared/settings/types'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import { DocumentSession, syncAnnotation } from './DocumentSession'
import { editorTheme } from './cm/editorTheme'

/**
 * One CM6 view attached to a DocumentSession. All doc-changing transactions
 * flow through the session (single undo stack per document), so Phase 5 split
 * views only need to mount a second EditorPane with another paneId.
 */

export interface EditorSelectionSnapshot {
  ranges: { from: number; to: number }[]
  mainHead: number
}

export interface EditorPaneProps {
  session: DocumentSession
  paneId: string
  onSelectionChange?: (sel: EditorSelectionSnapshot) => void
  onFocus?: () => void
}

/** compartments for the settings that reconfigure a live view */
export interface PaneCompartments {
  wrap: Compartment
  tab: Compartment
  font: Compartment
}

export function createPaneCompartments(): PaneCompartments {
  return { wrap: new Compartment(), tab: new Compartment(), font: new Compartment() }
}

export interface PaneExtensionOptions {
  session: DocumentSession
  paneId: string
  /** live settings source; defaults to the zustand settings store */
  getSettings?: () => Settings
  /** pass persistent compartments to reconfigure later; fresh ones are used when omitted */
  compartments?: PaneCompartments
  updateListener?: (update: ViewUpdate) => void
}

/**
 * NO history()/historyKeymap here: undo/redo live in the DocumentSession so
 * that all panes of a document share one undo stack.
 */
const UNDO_REDO_KEYS = new Set([
  'Mod-z',
  'Mod-y',
  'Mod-Shift-z',
  'Shift-Mod-z',
  'Ctrl-Shift-z',
  'Mod-u',
  'Alt-u',
  'Mod-Shift-u',
  'Shift-Mod-u',
])

/** defaultKeymap with any undo/redo-ish bindings stripped (defensive; none today) */
const editingKeymap: readonly KeyBinding[] = defaultKeymap.filter(
  (binding) =>
    ![binding.key, binding.mac, binding.win, binding.linux].some(
      (key) => key !== undefined && UNDO_REDO_KEYS.has(key),
    ),
)

/** Tab: hard tab, or spaces up to the next tab stop when autoExpandTab is on */
function insertTab(view: EditorView, settings: Settings): boolean {
  if (!settings.autoExpandTab) {
    view.dispatch({
      ...view.state.replaceSelection('\t'),
      scrollIntoView: true,
      userEvent: 'input',
    })
    return true
  }
  const tabWidth = Math.max(1, settings.tabWidth)
  const changes = view.state.changeByRange((range) => {
    const line = view.state.doc.lineAt(range.from)
    const column = countColumn(view.state.doc.sliceString(line.from, range.from), tabWidth)
    const insert = ' '.repeat(tabWidth - (column % tabWidth))
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.cursor(range.from + insert.length),
    }
  })
  view.dispatch({ ...changes, scrollIntoView: true, userEvent: 'input' })
  return true
}

function sessionKeymap(
  session: DocumentSession,
  paneId: string,
  getSettings: () => Settings,
): KeyBinding[] {
  return [
    { key: 'Mod-z', run: () => session.undo(paneId), preventDefault: true },
    { key: 'Mod-y', run: () => session.redo(paneId), preventDefault: true },
    { key: 'Mod-Shift-z', run: () => session.redo(paneId), preventDefault: true },
    { key: 'Tab', run: (view) => insertTab(view, getSettings()), preventDefault: true },
    // dedent arrives with the indentation commands in Phase 5; consume the key for now
    { key: 'Shift-Tab', run: () => true, preventDefault: true },
  ]
}

function fontTheme(fontName: string, fontSize: number): Extension {
  return EditorView.theme({
    '.cm-scroller': {
      fontFamily: `'${fontName}', var(--editor-font)`,
      fontSize: `${fontSize}px`,
    },
  })
}

/** exported separately so tests can build an EditorState without a DOM */
export function buildPaneExtensions(options: PaneExtensionOptions): Extension[] {
  const { session, paneId } = options
  const getSettings = options.getSettings ?? (() => useSettingsStore.getState().settings)
  const compartments = options.compartments ?? createPaneCompartments()
  const settings = getSettings()

  return [
    keymap.of([...sessionKeymap(session, paneId, getSettings), ...editingKeymap]),
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    crosshairCursor(),
    // Ctrl-click adds a caret: the Windows stand-in for CotEditor's Cmd-click
    EditorView.clickAddsSelectionRange.of((event) => event.ctrlKey),
    compartments.tab.of(EditorState.tabSize.of(settings.tabWidth)),
    compartments.wrap.of(settings.wrapLines ? EditorView.lineWrapping : []),
    compartments.font.of(fontTheme(settings.monospacedFontName, settings.monospacedFontSize)),
    options.updateListener ? EditorView.updateListener.of(options.updateListener) : [],
    editorTheme,
  ]
}

export function EditorPane({ session, paneId, onSelectionChange, onFocus }: EditorPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const onFocusRef = useRef(onFocus)

  useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange
    onFocusRef.current = onFocus
  })

  useLayoutEffect(() => {
    const parent = containerRef.current
    if (!parent) return

    const compartments = createPaneCompartments()

    let raf = 0
    const emitSelection = (view: EditorView) => {
      if (raf !== 0) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const { selection } = view.state
        onSelectionChangeRef.current?.({
          ranges: selection.ranges.map((range) => ({ from: range.from, to: range.to })),
          mainHead: selection.main.head,
        })
      })
    }

    const view = new EditorView({
      state: session.createPaneState(
        buildPaneExtensions({
          session,
          paneId,
          compartments,
          updateListener: (update) => {
            if (update.selectionSet || update.docChanged) emitSelection(update.view)
            if (update.focusChanged && update.view.hasFocus) onFocusRef.current?.()
          },
        }),
      ),
      parent,
      dispatchTransactions: (trs, view) => {
        view.update(trs)
        for (const tr of trs) {
          if (tr.docChanged && !tr.annotation(syncAnnotation)) session.applyFromPane(paneId, tr)
        }
      },
    })

    const unregisterPane = session.registerPane({
      id: paneId,
      applySync: (spec) => view.dispatch(view.state.update(spec)),
      getSelection: () => view.state.selection,
      setSelection: (selection) =>
        view.dispatch(view.state.update({ selection, scrollIntoView: true })),
      focus: () => view.focus(),
    })

    const unsubscribeSettings = useSettingsStore.subscribe((state, previous) => {
      const next = state.settings
      const prev = previous.settings
      const effects: StateEffect<unknown>[] = []
      if (next.wrapLines !== prev.wrapLines) {
        effects.push(compartments.wrap.reconfigure(next.wrapLines ? EditorView.lineWrapping : []))
      }
      if (next.tabWidth !== prev.tabWidth) {
        effects.push(compartments.tab.reconfigure(EditorState.tabSize.of(next.tabWidth)))
      }
      if (
        next.monospacedFontName !== prev.monospacedFontName ||
        next.monospacedFontSize !== prev.monospacedFontSize
      ) {
        effects.push(
          compartments.font.reconfigure(
            fontTheme(next.monospacedFontName, next.monospacedFontSize),
          ),
        )
      }
      if (effects.length > 0) view.dispatch({ effects })
    })

    return () => {
      unsubscribeSettings()
      unregisterPane()
      if (raf !== 0) cancelAnimationFrame(raf)
      view.destroy()
    }
  }, [session, paneId])

  return (
    <div
      ref={containerRef}
      className="editor-pane"
      style={{ height: '100%', minHeight: 0, overflow: 'hidden' }}
    />
  )
}
