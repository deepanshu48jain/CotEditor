import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { Push, type MultipleReplaceExecuteRequest } from '@shared/ipc/channels'
import {
  applyMultipleReplace,
  findAllMultipleReplace,
  parseMultipleReplace,
  type MultipleReplaceDefinition,
} from '@shared/find/multipleReplace'
import { activeSession } from '@renderer/app/stores/docStore'
import { getActiveView } from '@renderer/editor/activeView'
import { plural, useMultipleReplaceStore } from './multipleReplaceStore'
import styles from './MultipleReplacePanel.module.css'

/**
 * The DOCUMENT WINDOW's half of Multiple Replace.
 *
 * The panel itself is a separate floating window now (`MultipleReplaceWindow`,
 * mounted by `panelBootstrap` in the `?panel=multipleReplace` window), matching
 * upstream's `MultipleReplacePanelController` — a singleton utility `NSPanel`.
 * What stays here is what acts on, and draws over, the document: applying a
 * definition, highlighting its matches, and the result HUD.
 *
 * Definitions arrive either from the Find ▸ Multiple Replace submenu (in-window)
 * or from the panel window over `multiple-replace:perform`; both land in the
 * same two entry points below, so the HUD reads the same either way.
 */

// MARK: Highlighting

/**
 * The find-highlight decoration layer used by the panel's Highlight action,
 * appended lazily to whichever view it first highlights in.
 */
const setHighlightsEffect = StateEffect.define<{ from: number; to: number }[]>()

const highlightMark = Decoration.mark({
  attributes: { style: 'background-color: rgba(255, 200, 0, 0.4); border-radius: 2px' },
})

const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) => {
    let next = value.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setHighlightsEffect)) {
        next = Decoration.set(
          effect.value
            .filter((range) => range.to > range.from)
            .map((range) => highlightMark.range(range.from, range.to)),
          true,
        )
      }
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

function highlightRangesInView(view: EditorView, ranges: { from: number; to: number }[]): void {
  const effects: StateEffect<unknown>[] = []
  if (view.state.field(highlightField, false) === undefined) {
    effects.push(StateEffect.appendConfig.of(highlightField))
  }
  effects.push(setHighlightsEffect.of(ranges))
  view.dispatch({ effects })
}

// MARK: Apply

/**
 * Batch-replaces the active document with `definition` as ONE undo step and
 * shows the result HUD. Shared by the panel window's Replace All button and the
 * Find > Multiple Replace menu items.
 */
export function applyDefinitionToActiveSession(definition: MultipleReplaceDefinition): void {
  const { showHud } = useMultipleReplaceStore.getState()
  const session = activeSession()
  if (session === null) {
    showHud('No document to replace in')
    return
  }
  const result = applyMultipleReplace(session.getText(), definition)
  if (result.count > 0) session.replaceAll(result.text)
  const ruleCount = result.perRule.filter((count) => count > 0).length
  showHud(`${plural(result.count, 'replacement')} in ${plural(ruleCount, 'rule')}`)
}

/** Finds all matches of `definition` in the active document and highlights them. */
export function highlightDefinitionInActiveView(definition: MultipleReplaceDefinition): void {
  const { showHud } = useMultipleReplaceStore.getState()
  const session = activeSession()
  const view = getActiveView()
  if (session === null || view === null) {
    showHud('No document to highlight in')
    return
  }
  const { ranges } = findAllMultipleReplace(session.getText(), definition)
  highlightRangesInView(view, ranges)
  showHud(`${plural(ranges.length, 'match')} found`)
}

/**
 * Runs one panel-window request against the active editor. Exported so the
 * mapping is unit-testable without an IPC bridge.
 */
export function performMultipleReplaceRequest(request: MultipleReplaceExecuteRequest): void {
  let definition: MultipleReplaceDefinition
  try {
    definition = parseMultipleReplace(request.json)
  } catch {
    useMultipleReplaceStore.getState().showHud('The replacement definition is not valid.')
    return
  }
  if (request.action === 'highlight') highlightDefinitionInActiveView(definition)
  else applyDefinitionToActiveSession(definition)
}

/** Subscribes this document window to the panel window's requests. */
export function listenForMultipleReplaceRequests(): () => void {
  const bridge = (
    window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
  ).cot
  return bridge.on(Push.multipleReplacePerform, (payload) => {
    performMultipleReplaceRequest(payload as MultipleReplaceExecuteRequest)
  })
}

// MARK: HUD

/**
 * Mount once in the app shell. All that Multiple Replace still draws inside a
 * document window: the transient result HUD ("N replacements in M rules").
 */
export function MultipleReplaceHost() {
  const hud = useMultipleReplaceStore((s) => s.hud)
  if (hud === null) return null
  return (
    <div className={styles.hud} role="status">
      {hud}
    </div>
  )
}
