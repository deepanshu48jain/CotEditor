import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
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
  rectangularSelection,
  type KeyBinding,
  type ViewUpdate,
} from '@codemirror/view'
import { defaultKeymap } from '@codemirror/commands'
import type { Settings } from '@shared/settings/types'
import type { Syntax } from '@shared/syntax/model'
import { Invoke } from '@shared/ipc/channels'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import { DocumentSession, syncAnnotation } from './DocumentSession'
import { editorTheme } from './cm/editorTheme'
import { resolveModeOptions, resolveSpellcheckOptions } from './cm/modeOptions'
import { selectableLineNumbers } from './cm/lineNumberGutter'
import { spellcheckAttributes } from './cm/spellcheckAttr'
import { invisibles } from './cm/invisibles'
import { indentGuides } from './cm/indentGuides'
import { pageGuide } from './cm/pageGuide'
import { hangingIndent } from './cm/hangingIndent'
import { overscroll } from './cm/overscroll'
import { urlLinks } from './cm/urlLinks'
import { smartIndent } from './cm/smartIndent'
import { autoPairs } from './cm/autoPairs'
import { braceFlash } from './cm/braceFlash'
import { instanceHighlight } from './cm/instanceHighlight'
import { completionExtension } from './cm/completion'
import { multiCursorSupport } from './cm/multiCursor'
import { fileDropExtension } from './cm/fileDrop'
import { findHighlightExtension } from '@renderer/find/findHighlightField'
import { setActiveView, clearActiveView } from './activeView'
import { registerPaneView, unregisterPaneView } from './splitStore'
import { forgetViewStateRestore, tryApplyViewStateRestore } from './viewStateRestore'
import './cm/editor-decorations.css'

/**
 * One CM6 view attached to a DocumentSession. All doc-changing transactions
 * flow through the session (single undo stack per document), so split views
 * mount another EditorPane with another paneId against the same session.
 *
 * Phase-5 editor behaviors are wired here. Reconfigurable *visual* layers
 * (invisibles, indent/page guides, hanging indent, overscroll, URL links,
 * active-line highlight) live in compartments and are updated by the settings
 * subscription. The *interactive* behaviors (smart indent, auto-pairing,
 * completion, brace flash, instance highlight, multi-cursor) read settings and
 * syntax live through `getSettings`/`getSyntax`, so they never need
 * reconfiguring — toggling their settings takes effect on the next keystroke.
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
  /** live settings source (defaults to the zustand settings store) */
  getSettings?: () => Settings
  /** live active-syntax source for smart indent / auto-pairs / completion */
  getSyntax?: () => Syntax | null
  /** resolved syntax value, used to refresh the effective font profile live */
  syntax?: Syntax | null
  /** syntax-highlight (or any decoration) extension for this pane */
  highlightExtension?: Extension
}

/** imperative handle exposed via a ref forwarded to the pane */
export interface EditorPaneHandle {
  /** select and scroll to a range (e.g. jumping from the outline) */
  selectRange: (from: number, to: number) => void
  getView: () => EditorView | null
}

/** compartments for the settings that reconfigure a live view */
export interface PaneCompartments {
  wrap: Compartment
  tab: Compartment
  font: Compartment
  direction: Compartment
  readOnly: Compartment
  spellcheck: Compartment
  invisibles: Compartment
  indentGuides: Compartment
  pageGuide: Compartment
  hanging: Compartment
  overscroll: Compartment
  links: Compartment
  activeLine: Compartment
}

export function createPaneCompartments(): PaneCompartments {
  return {
    wrap: new Compartment(),
    tab: new Compartment(),
    font: new Compartment(),
    direction: new Compartment(),
    readOnly: new Compartment(),
    spellcheck: new Compartment(),
    invisibles: new Compartment(),
    indentGuides: new Compartment(),
    pageGuide: new Compartment(),
    hanging: new Compartment(),
    overscroll: new Compartment(),
    links: new Compartment(),
    activeLine: new Compartment(),
  }
}

export interface PaneExtensionOptions {
  session: DocumentSession
  paneId: string
  /** live settings source; defaults to the zustand settings store */
  getSettings?: () => Settings
  /** live active-syntax source; defaults to none */
  getSyntax?: () => Syntax | null
  /** live per-window prevent-editing state; defaults to the UI store */
  getPreventEditing?: () => boolean
  /** pass persistent compartments to reconfigure later; fresh ones are used when omitted */
  compartments?: PaneCompartments
  updateListener?: (update: ViewUpdate) => void
  /** syntax-highlight (or any decoration) extension for this pane */
  highlightExtension?: Extension
  /** open a URL from an auto-detected link (defaults to the shell) */
  onOpenLink?: (url: string) => void
}

/** open an external URL through the main process (auto-link clicks) */
function openExternal(url: string): void {
  void cotInvoke(Invoke.shellOpenExternal, url)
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
  if (view.state.readOnly) return false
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
    // dedent arrives with the indentation commands in Phase 7; consume the key for now
    { key: 'Shift-Tab', run: () => true, preventDefault: true },
  ]
}

function fontTheme(
  fontName: string,
  fontSize: number,
  lineHeight: number,
  antialias: boolean,
  ligature: boolean,
): Extension {
  return EditorView.theme({
    '.cm-scroller': {
      fontFamily: `'${fontName}', var(--editor-font)`,
      fontSize: `${fontSize}px`,
      lineHeight: String(lineHeight),
      fontVariantLigatures: ligature ? 'normal' : 'none',
      fontFeatureSettings: ligature ? 'normal' : '"liga" 0, "calt" 0',
      '-webkit-font-smoothing': antialias ? 'antialiased' : 'auto',
    },
  })
}

// ---- Reconfigurable visual layers (built from settings) --------------------

/** Invisible glyphs: the `showInvisibles` master gates every per-category flag. */
function invisiblesExt(s: Settings): Extension {
  const master = s.showInvisibles
  return invisibles({
    newLine: master && s.showInvisibleNewLine,
    tab: master && s.showInvisibleTab,
    space: master && s.showInvisibleSpace,
    whitespace: master && s.showInvisibleWhitespaces,
    control: master && s.showInvisibleControl,
  })
}

function indentGuidesExt(s: Settings, getSettings: () => Settings): Extension {
  return s.showIndentGuides ? indentGuides(() => getSettings().tabWidth) : []
}

function pageGuideExt(s: Settings): Extension {
  return s.showPageGuide ? pageGuide(s.pageGuideColumn) : []
}

/** Hanging indent only makes sense with soft wrapping on. */
function hangingIndentExt(s: Settings): Extension {
  return s.enablesHangingIndent && s.wrapLines
    ? hangingIndent({ width: s.hangingIndentWidth, tabWidth: s.tabWidth })
    : []
}

function linksExt(s: Settings, onOpen: (url: string) => void): Extension {
  return s.autoLinkDetection ? urlLinks(onOpen) : []
}

function activeLineExt(s: Settings): Extension {
  return s.highlightCurrentLine ? [highlightActiveLine(), highlightActiveLineGutter()] : []
}

export interface EditorFontOptions {
  fontName: string
  fontSize: number
  lineHeight: number
  antialias: boolean
  ligature: boolean
}

/** Resolves the font profile that the current syntax/mode selects. */
export function resolveEditorFontOptions(s: Settings, syntax: Syntax | null): EditorFontOptions {
  const mode = resolveModeOptions(s, syntax)
  const standard = mode.fontType === 'standard'
  return {
    fontName: standard ? s.fontName : s.monospacedFontName,
    fontSize: standard ? s.fontSize : s.monospacedFontSize,
    lineHeight: s.lineHeight,
    antialias: standard ? s.shouldAntialias : s.monospacedShouldAntialias,
    ligature: standard ? s.ligature : s.monospacedLigature,
  }
}

function fontExt(s: Settings, syntax: Syntax | null): Extension {
  const options = resolveEditorFontOptions(s, syntax)
  return fontTheme(options.fontName, options.fontSize, options.lineHeight, options.antialias, options.ligature)
}

function directionExt(s: Settings): Extension {
  if (s.writingDirection === 'vertical') {
    return [
      EditorView.editorAttributes.of({ dir: 'ltr' }),
      EditorView.theme({
        '.cm-content': {
          writingMode: 'vertical-rl',
          textOrientation: 'mixed',
          direction: 'ltr',
        },
        '.cm-line': {
          padding: '2px 0',
        },
      }),
    ]
  }
  const dir = s.writingDirection === 'rtl' ? 'rtl' : 'ltr'
  return [
    EditorView.editorAttributes.of({ dir }),
    EditorView.theme({
      '.cm-content': {
        direction: dir,
        textAlign: dir === 'rtl' ? 'right' : 'left',
        unicodeBidi: 'plaintext',
      },
    }),
  ]
}

function readOnlyExt(preventEditing: boolean): Extension {
  return EditorState.readOnly.of(preventEditing)
}

/** Per-Mode spellcheck / autocorrect content attributes for this document. */
function spellcheckExt(s: Settings, syntax: Syntax | null): Extension {
  return spellcheckAttributes(resolveSpellcheckOptions(s, syntax))
}

/** exported separately so tests can build an EditorState without a DOM */
export function buildPaneExtensions(options: PaneExtensionOptions): Extension[] {
  const { session, paneId } = options
  const getSettings = options.getSettings ?? (() => useSettingsStore.getState().settings)
  const getSyntax = options.getSyntax ?? (() => null)
  const getPreventEditing = options.getPreventEditing ?? (() => useUiStore.getState().preventEditing)
  const onOpenLink = options.onOpenLink ?? openExternal
  const compartments = options.compartments ?? createPaneCompartments()
  const settings = getSettings()
  const syntax = getSyntax()

  return [
    // Interactive behaviors first: earlier == higher keymap precedence in CM, so
    // auto-pairing's Backspace (delete-pair) outranks the base defaultKeymap
    // Backspace, and smart-indent / completion Enter bindings win over the base
    // newline. `completionExtension`/`smartIndent` also self-order via explicit
    // Prec; these read settings/syntax live, so they never need reconfiguring.
    completionExtension({ getSyntax, getSettings }),
    smartIndent({ getSyntax, getSettings }),
    autoPairs({ getSyntax, getSettings }),
    braceFlash({ getSettings }),
    instanceHighlight({ getSettings }),
    multiCursorSupport(),
    keymap.of([...sessionKeymap(session, paneId, getSettings), ...editingKeymap]),
    selectableLineNumbers(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    crosshairCursor(),
    // Ctrl-click adds a caret: the Windows stand-in for CotEditor's Cmd-click
    EditorView.clickAddsSelectionRange.of((event) => event.ctrlKey),
    compartments.tab.of(EditorState.tabSize.of(settings.tabWidth)),
    compartments.wrap.of(settings.wrapLines ? EditorView.lineWrapping : []),
    compartments.font.of(fontExt(settings, syntax)),
    compartments.direction.of(directionExt(settings)),
    compartments.readOnly.of(readOnlyExt(getPreventEditing())),
    compartments.spellcheck.of(spellcheckExt(settings, syntax)),
    compartments.activeLine.of(activeLineExt(settings)),
    compartments.invisibles.of(invisiblesExt(settings)),
    compartments.indentGuides.of(indentGuidesExt(settings, getSettings)),
    compartments.pageGuide.of(pageGuideExt(settings)),
    compartments.hanging.of(hangingIndentExt(settings)),
    compartments.overscroll.of(overscroll(settings.overscrollRate)),
    compartments.links.of(linksExt(settings, onOpenLink)),
    // file-drop insertion reads settings/meta live; no compartment needed
    fileDropExtension({
      getItems: () => getSettings().fileDropArray,
      getSyntaxName: () => useDocStore.getState().metas[session.docId]?.syntaxName ?? null,
      getDocumentPath: () => useDocStore.getState().metas[session.docId]?.path ?? null,
    }),
    options.highlightExtension ?? [],
    findHighlightExtension, // find-match decorations (inert until the finder dispatches)
    options.updateListener ? EditorView.updateListener.of(options.updateListener) : [],
    editorTheme,
  ]
}

export const EditorPane = forwardRef<EditorPaneHandle, EditorPaneProps>(function EditorPane(
  { session, paneId, onSelectionChange, onFocus, getSettings, getSyntax, syntax, highlightExtension },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onSelectionChangeRef = useRef(onSelectionChange)
  const onFocusRef = useRef(onFocus)
  const getSettingsRef = useRef<() => Settings>(
    getSettings ?? (() => useSettingsStore.getState().settings),
  )
  const getSyntaxRef = useRef<() => Syntax | null>(getSyntax ?? (() => null))
  const getPreventEditingRef = useRef<() => boolean>(() => useUiStore.getState().preventEditing)
  const compartmentsRef = useRef<PaneCompartments | null>(null)

  useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange
    onFocusRef.current = onFocus
    getSettingsRef.current = getSettings ?? (() => useSettingsStore.getState().settings)
    getSyntaxRef.current = getSyntax ?? (() => null)
    getPreventEditingRef.current = () => useUiStore.getState().preventEditing
  })

  useImperativeHandle(
    ref,
    () => ({
      selectRange: (from, to) => {
        const view = viewRef.current
        if (!view) return
        const max = view.state.doc.length
        const anchor = Math.max(0, Math.min(from, max))
        const head = Math.max(0, Math.min(to, max))
        view.dispatch({ selection: EditorSelection.single(anchor, head), scrollIntoView: true })
        view.focus()
      },
      getView: () => viewRef.current,
    }),
    [],
  )

  useLayoutEffect(() => {
    const parent = containerRef.current
    if (!parent) return

    const compartments = createPaneCompartments()
    compartmentsRef.current = compartments
    const liveSettings = () => getSettingsRef.current()
    const liveSyntax = () => getSyntaxRef.current()
    const livePreventEditing = () => getPreventEditingRef.current()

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
          getSettings: liveSettings,
          getSyntax: liveSyntax,
          getPreventEditing: livePreventEditing,
          compartments,
          highlightExtension,
          onOpenLink: openExternal,
          updateListener: (update) => {
            if (update.selectionSet || update.docChanged) emitSelection(update.view)
            // a restored document's text can land after its pane mounts (session
            // restore replaces the buffer asynchronously): retry the remembered
            // caret/scroll as soon as there is a document to place it in
            if (update.docChanged) tryApplyViewStateRestore(update.view, session.docId)
            if (update.focusChanged && update.view.hasFocus) {
              setActiveView(update.view)
              onFocusRef.current?.()
            }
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
    viewRef.current = view
    registerPaneView(paneId, view)

    // reopen a session-restored document where it was left (the first pane to
    // mount consumes the position; later splits inherit it from their source)
    tryApplyViewStateRestore(view, session.docId)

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
      const s = liveSettings()
      const effects: StateEffect<unknown>[] = []

      if (next.wrapLines !== prev.wrapLines) {
        effects.push(compartments.wrap.reconfigure(s.wrapLines ? EditorView.lineWrapping : []))
        effects.push(compartments.hanging.reconfigure(hangingIndentExt(s)))
      }
      if (next.tabWidth !== prev.tabWidth) {
        effects.push(compartments.tab.reconfigure(EditorState.tabSize.of(s.tabWidth)))
        effects.push(compartments.indentGuides.reconfigure(indentGuidesExt(s, liveSettings)))
        effects.push(compartments.hanging.reconfigure(hangingIndentExt(s)))
      }
      // per-Mode indentation: a modes change can alter the effective indent width
      if (next.modes !== prev.modes) {
        effects.push(compartments.tab.reconfigure(EditorState.tabSize.of(s.tabWidth)))
        effects.push(compartments.indentGuides.reconfigure(indentGuidesExt(s, liveSettings)))
        effects.push(compartments.hanging.reconfigure(hangingIndentExt(s)))
        // per-Mode spellcheck / autocorrect can change with the Mode too
        effects.push(compartments.spellcheck.reconfigure(spellcheckExt(s, liveSyntax())))
      }
      if (
        next.fontName !== prev.fontName ||
        next.fontSize !== prev.fontSize ||
        next.shouldAntialias !== prev.shouldAntialias ||
        next.ligature !== prev.ligature ||
        next.monospacedFontName !== prev.monospacedFontName ||
        next.monospacedFontSize !== prev.monospacedFontSize ||
        next.monospacedShouldAntialias !== prev.monospacedShouldAntialias ||
        next.monospacedLigature !== prev.monospacedLigature ||
        next.lineHeight !== prev.lineHeight ||
        next.modes !== prev.modes
      ) {
        effects.push(compartments.font.reconfigure(fontExt(s, liveSyntax())))
      }
      if (next.writingDirection !== prev.writingDirection) {
        effects.push(compartments.direction.reconfigure(directionExt(s)))
      }
      if (next.highlightCurrentLine !== prev.highlightCurrentLine) {
        effects.push(compartments.activeLine.reconfigure(activeLineExt(s)))
      }
      if (
        next.showInvisibles !== prev.showInvisibles ||
        next.showInvisibleNewLine !== prev.showInvisibleNewLine ||
        next.showInvisibleTab !== prev.showInvisibleTab ||
        next.showInvisibleSpace !== prev.showInvisibleSpace ||
        next.showInvisibleWhitespaces !== prev.showInvisibleWhitespaces ||
        next.showInvisibleControl !== prev.showInvisibleControl
      ) {
        effects.push(compartments.invisibles.reconfigure(invisiblesExt(s)))
      }
      if (next.showIndentGuides !== prev.showIndentGuides) {
        effects.push(compartments.indentGuides.reconfigure(indentGuidesExt(s, liveSettings)))
      }
      if (
        next.showPageGuide !== prev.showPageGuide ||
        next.pageGuideColumn !== prev.pageGuideColumn
      ) {
        effects.push(compartments.pageGuide.reconfigure(pageGuideExt(s)))
      }
      if (
        next.enablesHangingIndent !== prev.enablesHangingIndent ||
        next.hangingIndentWidth !== prev.hangingIndentWidth
      ) {
        effects.push(compartments.hanging.reconfigure(hangingIndentExt(s)))
      }
      if (next.overscrollRate !== prev.overscrollRate) {
        effects.push(compartments.overscroll.reconfigure(overscroll(s.overscrollRate)))
      }
      if (next.autoLinkDetection !== prev.autoLinkDetection) {
        effects.push(compartments.links.reconfigure(linksExt(s, openExternal)))
      }
      if (effects.length > 0) view.dispatch({ effects })
    })

    const unsubscribeUi = useUiStore.subscribe((state, previous) => {
      if (state.preventEditing === previous.preventEditing) return
      view.dispatch({
        effects: compartments.readOnly.reconfigure(readOnlyExt(state.preventEditing)),
      })
    })

    return () => {
      unsubscribeSettings()
      unsubscribeUi()
      unregisterPane()
      unregisterPaneView(paneId)
      // the document lost its last editor before the remembered position could
      // be applied (tab switched away, document closed): drop it so capture for
      // that document is never blocked by a restore that will not happen
      if (session.paneCount() === 0) forgetViewStateRestore(session.docId)
      clearActiveView(view)
      if (raf !== 0) cancelAnimationFrame(raf)
      view.destroy()
      if (compartmentsRef.current === compartments) compartmentsRef.current = null
      viewRef.current = null
    }
  }, [session, paneId])

  // Syntax resolution is asynchronous. When it completes (or a document's
  // syntax changes), refresh only the mode-selected font compartment in every
  // existing pane rather than rebuilding the view.
  useLayoutEffect(() => {
    const view = viewRef.current
    const compartments = compartmentsRef.current
    if (!view || !compartments) return
    // switching a document's syntax can change its Mode, hence its effective font
    // AND its per-Mode indentation width (tab-size display, guides, hanging indent)
    const s = getSettingsRef.current()
    const live = () => getSettingsRef.current()
    view.dispatch({
      effects: [
        compartments.font.reconfigure(fontExt(s, syntax ?? null)),
        compartments.tab.reconfigure(EditorState.tabSize.of(s.tabWidth)),
        compartments.indentGuides.reconfigure(indentGuidesExt(s, live)),
        compartments.hanging.reconfigure(hangingIndentExt(s)),
        // switching a document's syntax can change its Mode's spellcheck options
        compartments.spellcheck.reconfigure(spellcheckExt(s, syntax ?? null)),
      ],
    })
  }, [syntax])

  return (
    <div
      ref={containerRef}
      className="editor-pane"
      style={{ height: '100%', minHeight: 0, overflow: 'hidden' }}
    />
  )
})
