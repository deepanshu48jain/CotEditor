import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

/**
 * The launch-restore half of a document's restorable state (Swift:
 * `Document.restorableState` / `NSTextView` state restoration): main hands the
 * remembered caret and scroll offset to the renderer with the session items,
 * this module holds them until the document's first editor pane can apply them.
 *
 * The capture half lives in {@link SplitContainer} (focused pane) and pushes
 * through `pushViewState`; it must stay quiet while a restore is queued or
 * mid-flight, or the pane's initial empty state would overwrite the very
 * position being restored — hence {@link isRestoringViewState}.
 */

/** a document's remembered caret/scroll (SessionRestoreItem.viewState) */
export interface RestorableViewState {
  selection?: { anchor: number; head: number }
  scrollTop?: number
}

/** docId -> position waiting for a pane to apply it */
const queued = new Map<string, RestorableViewState>()
/** docIds whose restore is applied but whose scroll offset is still being measured */
const applying = new Set<string>()

/** Remember a restored document's position until its pane mounts. */
export function queueViewStateRestore(docId: string, state: RestorableViewState | undefined): void {
  if (!state || (state.selection === undefined && state.scrollTop === undefined)) return
  queued.set(docId, state)
}

/** the position still waiting to be applied for this document, if any */
export function peekViewStateRestore(docId: string): RestorableViewState | null {
  return queued.get(docId) ?? null
}

/** Drop a document's queued position (its last pane went away, or it closed). */
export function forgetViewStateRestore(docId: string): void {
  queued.delete(docId)
  applying.delete(docId)
}

/**
 * True while `docId` is being restored: from the moment main handed its
 * position over until the scroll offset has been written. Capture skips these
 * documents so the restore is never clobbered by its own echo.
 */
export function isRestoringViewState(docId: string): boolean {
  return queued.has(docId) || applying.has(docId)
}

/**
 * Clamp a remembered selection to a document that may have changed on disk
 * since the last quit. Returns null when there is nothing to select.
 */
export function clampRestoredSelection(
  selection: { anchor: number; head: number } | undefined,
  docLength: number,
): EditorSelection | null {
  if (!selection) return null
  const clamp = (value: number): number =>
    Number.isFinite(value) ? Math.max(0, Math.min(Math.trunc(value), docLength)) : 0
  return EditorSelection.single(clamp(selection.anchor), clamp(selection.head))
}

/**
 * Apply the queued position to `view` once the document is ready for it.
 *
 * The text can land after the pane mounts (session restore replaces the buffer
 * asynchronously), so an empty buffer that should hold a caret further in is
 * left alone and retried on the next document change. The selection goes in as
 * a selection-only transaction — no change, so no undo entry and no dirty flag
 * — and the scroll offset is written in a `requestMeasure` pass, once CM has
 * laid the content out and `scrollHeight` is meaningful.
 *
 * @returns whether the queued position was consumed
 */
export function tryApplyViewStateRestore(view: EditorView, docId: string): boolean {
  const state = queued.get(docId)
  if (!state) return false

  const length = view.state.doc.length
  const wanted = Math.max(state.selection?.anchor ?? 0, state.selection?.head ?? 0)
  // the buffer is still on its way: wait for the text rather than clamp to 0
  if (length === 0 && wanted > 0) return false

  queued.delete(docId)
  applying.add(docId)

  const selection = clampRestoredSelection(state.selection, length)
  const { scrollTop } = state
  if (selection) {
    // no `changes`: the document is untouched, so nothing reaches the session's
    // undo stack (DocumentSession ignores transactions that do not change the doc)
    view.dispatch({ selection, scrollIntoView: scrollTop === undefined })
  }

  if (scrollTop === undefined) {
    applying.delete(docId)
    return true
  }

  applyScrollTop(view, docId, scrollTop, 0)
  return true
}

/** how many measure passes the scroll offset gets to converge (see below) */
const SCROLL_MEASURE_PASSES = 6

/**
 * Put the scroller back at `scrollTop` in a measure pass, and keep trying while
 * the offset cannot be reached yet.
 *
 * CM measures line heights lazily, so early on `scrollHeight` is an estimate
 * built from the few lines it has seen: a far-down offset clamps short of where
 * it belongs. Scrolling there makes CM measure that region, which corrects the
 * estimate — so re-applying a few times walks the document down to the real
 * position instead of stopping at the first guess.
 */
function applyScrollTop(view: EditorView, docId: string, scrollTop: number, pass: number): void {
  view.requestMeasure({
    read: (measured) => {
      const scroller = measured.scrollDOM
      return Math.max(0, Math.min(scrollTop, scroller.scrollHeight - scroller.clientHeight))
    },
    write: (top, measured) => {
      measured.scrollDOM.scrollTop = top
      if (top < scrollTop && pass + 1 < SCROLL_MEASURE_PASSES) {
        applyScrollTop(view, docId, scrollTop, pass + 1)
        return
      }
      applying.delete(docId)
    },
  })
}
