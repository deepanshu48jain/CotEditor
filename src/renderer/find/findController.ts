import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { TextFind } from '@shared/find/textFind'
import type { FindMatch, Scope } from '@shared/find/types'
import { RegexCompileError } from '@shared/syntax/regexTranslate'
import { getActiveView } from '@renderer/editor/activeView'
import { getSetting } from '@renderer/app/stores/settingsStore'
import {
  commitFindHistory,
  commitReplaceHistory,
  currentFindOptions,
  useFindStore,
} from './findStore'
import { matchesToResultItems, type GoToLineTarget } from './findModel'
import {
  clearFindHighlights,
  dispatchFindHighlights,
  setCurrentFindMatch,
} from './findHighlightField'

/**
 * The glue between the Find panel / Find menu and the shared TextFind engine —
 * the port of CotEditor's `TextFinder`. Every action snapshots the ACTIVE
 * editor view (last focused pane), builds an immutable {@link TextFind} from
 * its current text + options, and dispatches ordinary CM transactions back, so
 * edits share the document's single undo stack (Replace All is one change set
 * → one undo step). "Beep" feedback is a red flash of the find field.
 */

const INCREMENTAL_DEBOUNCE_MS = 200

interface Prepared {
  view: EditorView
  textFind: TextFind
}

/**
 * Builds the TextFind snapshot for the active view, or null (with not-found
 * feedback unless `quiet`) when there is no view, no find string, or the regex
 * does not compile.
 */
function prepare(quiet = false): Prepared | null {
  const view = getActiveView()
  if (view === null) return null
  const findString = useFindStore.getState().findString
  if (findString.length === 0) {
    if (!quiet) useFindStore.getState().flashNotFound()
    return null
  }
  const options = currentFindOptions()
  const scopes: Scope[] = options.inSelection
    ? view.state.selection.ranges.map((range) => ({ from: range.from, to: range.to }))
    : []
  try {
    return { view, textFind: new TextFind(view.state.doc.toString(), findString, options, scopes) }
  } catch (error) {
    if (error instanceof RegexCompileError) {
      if (!quiet) useFindStore.getState().flashNotFound()
      return null
    }
    throw error
  }
}

/** Selects `match`, scrolls it centered, and marks it as the current match. */
function selectMatch(view: EditorView, match: FindMatch, focus: boolean): void {
  view.dispatch({
    selection: EditorSelection.single(match.from, match.to),
    effects: [
      EditorView.scrollIntoView(EditorSelection.range(match.from, match.to), { y: 'center' }),
      setCurrentFindMatch.of({ from: match.from, to: match.to }),
    ],
  })
  if (focus) view.focus()
}

// MARK: Panel

/** Find > Find…: opens the panel (or re-focuses its find field when open). */
export function openFindPanel(): void {
  useFindStore.getState().showPanel()
}

/** whether the last all-match highlights came from the incremental search */
let incrementalMarked = false

/**
 * Called when the panel closes: stop pending searches, drop incremental
 * marks, and hand focus back to the editor.
 */
export function onFindPanelClosed(): void {
  if (incrementalTimer !== 0) {
    window.clearTimeout(incrementalTimer)
    incrementalTimer = 0
  }
  const view = getActiveView()
  if (incrementalMarked) {
    incrementalMarked = false
    if (view !== null) clearFindHighlights(view)
  }
  view?.focus()
}

// MARK: Find

function findStep(forward: boolean, focusEditor: boolean): boolean {
  const prepared = prepare()
  if (prepared === null) return false
  const { view, textFind } = prepared
  const store = useFindStore.getState()
  const selection = view.state.selection.main
  const matches = textFind.findAll()
  store.setLastResult({ action: 'find', count: matches.length })
  commitFindHistory()

  const result = textFind.findNext(forward ? selection.to : selection.from, forward)
  if (result === null) {
    store.showHud(forward ? 'reachBottom' : 'reachTop')
    store.flashNotFound()
    return false
  }
  selectMatch(view, result.match, focusEditor)
  if (result.wrapped) store.showHud(forward ? 'wrapForward' : 'wrapBackward')
  return true
}

/**
 * Pass `focusEditor: false` when triggered from inside the panel (Enter in
 * the find field, the ‹ › buttons) so the panel keeps keyboard focus, like
 * CotEditor's find panel staying the key window.
 */
export function findNext(focusEditor = true): boolean {
  return findStep(true, focusEditor)
}

export function findPrevious(focusEditor = true): boolean {
  return findStep(false, focusEditor)
}

/** Find All: highlight every match and show the result list. */
export function findAll(): void {
  const prepared = prepare()
  if (prepared === null) return
  const { view, textFind } = prepared
  const store = useFindStore.getState()
  const matches = textFind.findAll()
  store.setLastResult({ action: 'find', count: matches.length })
  commitFindHistory()
  if (matches.length === 0) {
    store.flashNotFound()
    return
  }
  incrementalMarked = false
  dispatchFindHighlights(view, matches)
  store.showResults(matchesToResultItems(textFind.text, matches), textFind.pattern)
}

/** Highlight All: highlight every match without the result list. */
export function highlightAll(): void {
  const prepared = prepare()
  if (prepared === null) return
  const { view, textFind } = prepared
  const store = useFindStore.getState()
  const matches = textFind.findAll()
  store.setLastResult({ action: 'find', count: matches.length })
  commitFindHistory()
  if (matches.length === 0) {
    store.flashNotFound()
    return
  }
  incrementalMarked = false
  dispatchFindHighlights(view, matches)
}

export function removeHighlights(): void {
  const view = getActiveView()
  if (view !== null) clearFindHighlights(view)
}

/** Select All Find Matches: one selection range per match. */
export function selectAllMatches(): void {
  const prepared = prepare()
  if (prepared === null) return
  const { view, textFind } = prepared
  const store = useFindStore.getState()
  const matches = textFind.findAll()
  store.setLastResult({ action: 'find', count: matches.length })
  commitFindHistory()
  if (matches.length === 0) {
    store.flashNotFound()
    return
  }
  view.dispatch({
    selection: EditorSelection.create(
      matches.map((match) => EditorSelection.range(match.from, match.to)),
    ),
    scrollIntoView: true,
  })
  view.focus()
}

/** Jump from a Find All result row to its (clamped) match range. */
export function jumpToResult(from: number, to: number): void {
  const view = getActiveView()
  if (view === null) return
  const max = view.state.doc.length
  const a = Math.min(from, max)
  const b = Math.min(to, max)
  view.dispatch({
    selection: EditorSelection.single(a, b),
    effects: [
      EditorView.scrollIntoView(EditorSelection.range(a, b), { y: 'center' }),
      setCurrentFindMatch.of({ from: a, to: b }),
    ],
  })
}

// MARK: Replace

/**
 * Replaces the current selection when it is a match (port of
 * `replaceSelected`); returns whether a replacement happened.
 */
export function replaceSelected(): boolean {
  const prepared = prepare()
  if (prepared === null) return false
  const { view, textFind } = prepared
  const store = useFindStore.getState()
  commitFindHistory()
  commitReplaceHistory()
  const selection = view.state.selection.main
  const match = textFind
    .findAll()
    .find((m) => m.from === selection.from && m.to === selection.to)
  if (match === undefined) return false
  const insert = textFind.replacementText(match, store.replaceString)
  view.dispatch({
    changes: { from: match.from, to: match.to, insert },
    selection: EditorSelection.single(match.from, match.from + insert.length),
    scrollIntoView: true,
    userEvent: 'input.replace',
  })
  store.setLastResult({ action: 'replace', count: 1 })
  return true
}

/** The panel's Replace button / ⌥⌘G: replace the selected match, then find next. */
export function replaceAndFindNext(focusEditor = true): void {
  replaceSelected()
  findStep(true, focusEditor)
}

/** Replace All in ONE transaction (a single undo step); shows the "N replaced" HUD. */
export function replaceAll(): void {
  const prepared = prepare()
  if (prepared === null) return
  const { view, textFind } = prepared
  const store = useFindStore.getState()
  commitFindHistory()
  commitReplaceHistory()
  const { changes, count } = textFind.replaceAll(store.replaceString)
  store.setLastResult({ action: 'replace', count })
  if (count === 0) {
    store.flashNotFound()
    return
  }
  view.dispatch({ changes, userEvent: 'input.replaceAll' })
  store.showHud('replaced', count)
}

// MARK: Selection helpers

/** ⌘E: puts the selected text into the find string (and the history). */
export function useSelectionForFind(): void {
  const view = getActiveView()
  if (view === null) return
  const selection = view.state.selection.main
  if (selection.empty) {
    useFindStore.getState().flashNotFound()
    return
  }
  useFindStore.getState().setFindString(view.state.doc.sliceString(selection.from, selection.to))
  commitFindHistory()
}

/** ⇧⌘E: puts the selected text into the replacement string (and the history). */
export function useSelectionForReplace(): void {
  const view = getActiveView()
  if (view === null) return
  const selection = view.state.selection.main
  useFindStore
    .getState()
    .setReplaceString(view.state.doc.sliceString(selection.from, selection.to))
  commitReplaceHistory()
}

/** ⌘J: scrolls the current selection to the center of the view. */
export function jumpToSelection(): void {
  const view = getActiveView()
  if (view === null) return
  view.dispatch({
    effects: EditorView.scrollIntoView(view.state.selection.main, { y: 'center' }),
  })
  view.focus()
}

// MARK: Go to Line

/** Applies a parsed Go to Line target: cursor to the line (: column) + scroll. */
export function goToLine(target: GoToLineTarget): boolean {
  const view = getActiveView()
  if (view === null) return false
  const doc = view.state.doc
  const currentLine = doc.lineAt(view.state.selection.main.head).number
  const lineNumber = Math.max(
    1,
    Math.min(doc.lines, target.relative ? currentLine + target.line : target.line),
  )
  const line = doc.line(lineNumber)
  const head =
    target.column !== null
      ? Math.min(line.from + Math.max(0, target.column - 1), line.to)
      : line.from
  view.dispatch({
    selection: EditorSelection.cursor(head),
    effects: EditorView.scrollIntoView(head, { y: 'center' }),
  })
  view.focus()
  return true
}

// MARK: Incremental search

let incrementalTimer = 0

/**
 * Debounced incremental search, invoked on every find-string edit in the
 * panel. Runs only while the panel is open, incremental search is enabled and
 * the scope is not In Selection; an invalid regex is silently ignored while
 * typing. Highlights all matches and selects the first from the caret
 * (without stealing focus or recording history).
 */
export function scheduleIncrementalSearch(): void {
  if (incrementalTimer !== 0) {
    window.clearTimeout(incrementalTimer)
    incrementalTimer = 0
  }
  if (!useFindStore.getState().panelVisible) return
  if (!getSetting('findSearchesIncrementally')) return
  if (getSetting('findInSelection')) return
  incrementalTimer = window.setTimeout(() => {
    incrementalTimer = 0
    runIncrementalSearch()
  }, INCREMENTAL_DEBOUNCE_MS)
}

function runIncrementalSearch(): void {
  const view = getActiveView()
  if (view === null) return
  const store = useFindStore.getState()
  if (store.findString.length === 0) {
    if (incrementalMarked) {
      incrementalMarked = false
      clearFindHighlights(view)
    }
    return
  }
  const prepared = prepare(true)
  if (prepared === null) return
  const matches = prepared.textFind.findAll()
  store.setLastResult({ action: 'find', count: matches.length })
  dispatchFindHighlights(view, matches)
  incrementalMarked = true
  if (matches.length === 0) return
  const result = prepared.textFind.findNext(view.state.selection.main.from, true, true)
  if (result !== null) selectMatch(view, result.match, false)
}
