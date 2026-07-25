import type { ChangeDesc } from '@codemirror/state'

/**
 * Window-wide notifications of text edits in open documents.
 *
 * CotEditor's FolderFinder listens to `NSTextStorage.didProcessEditingNotification`
 * for *every* open document so it can remap the folder-find result ranges while
 * the results are on screen. There is no equivalent global notification here —
 * a {@link DocumentSession} only tells its own owner — so sessions publish their
 * changes through this tiny registry instead. It carries the CodeMirror
 * `ChangeDesc` of the edit, which is the direct analogue of upstream's
 * `editedRange`/`changeInLength` pair.
 */

export type DocumentChangeListener = (
  docId: string,
  changes: ChangeDesc,
  docLength: number,
) => void

const listeners = new Set<DocumentChangeListener>()

/** Subscribe to every document edit in this window; returns the unsubscriber. */
export function onDocumentChange(listener: DocumentChangeListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Publish an edit. Called by {@link DocumentSession} after it applies a change. */
export function notifyDocumentChange(
  docId: string,
  changes: ChangeDesc,
  docLength: number,
): void {
  if (listeners.size === 0) return
  for (const listener of [...listeners]) listener(docId, changes, docLength)
}
