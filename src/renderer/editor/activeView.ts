import type { EditorView } from '@codemirror/view'

/**
 * The currently focused editor view. Editor-menu commands (Split Selection by
 * Lines, Select Line, Select Column …) act on whichever pane last had focus, so
 * the integrator calls {@link setActiveView} from each pane's focus handler and
 * command handlers read it back through {@link getActiveView}.
 */

let activeView: EditorView | null = null

/** Record the focused view (or `null` when no pane is focused / on teardown). */
export function setActiveView(view: EditorView | null): void {
  activeView = view
}

/** Clear the active view only if it is still `view` (safe to call on blur/destroy). */
export function clearActiveView(view: EditorView): void {
  if (activeView === view) activeView = null
}

/** The last focused editor view, or `null` when none. */
export function getActiveView(): EditorView | null {
  return activeView
}
