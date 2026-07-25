import { Invoke } from '@shared/ipc/channels'
import type { SessionRestoreItem } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSession, useDocStore } from '@renderer/app/stores/docStore'
import { queueViewStateRestore } from '@renderer/editor/viewStateRestore'

/**
 * Renderer half of crash-safe autosave + launch session restore. A short
 * cadence pushes the text of every dirty document to main, which persists it
 * atomically (AutosaveService); the doc-version bookkeeping ensures a buffer
 * is re-pushed only after it actually changed.
 *
 * The push is unconditional: upstream writes its covert autosave-elsewhere
 * backups whether or not "autosave documents in place" is on — that setting
 * only governs whether edits are written back to the user's own file. Nothing
 * here (or in main) may gate on `enablesAutosaveInPlace`.
 */

const AUTOSAVE_INTERVAL_MS = 4000

export function registerAutosavePusher(): () => void {
  /** docId -> last session version pushed */
  const pushed = new Map<string, number>()

  const timer = window.setInterval(() => {
    const { docIds, contentDirty, metaDirty } = useDocStore.getState()
    for (const docId of docIds) {
      if (!(contentDirty[docId] ?? false) && !(metaDirty[docId] ?? false)) {
        pushed.delete(docId)
        continue
      }
      const session = getSession(docId)
      if (!session) continue
      if (pushed.get(docId) === session.version) continue
      pushed.set(docId, session.version)
      void cotInvoke(Invoke.docAutosave, { docId, text: session.getText() })
    }
  }, AUTOSAVE_INTERVAL_MS)

  return () => window.clearInterval(timer)
}

/** Push every dirty buffer once, right now (window close with keep-windows on). */
export async function autosaveAllDirty(): Promise<void> {
  const { docIds, contentDirty, metaDirty } = useDocStore.getState()
  await Promise.all(
    docIds
      .filter((docId) => (contentDirty[docId] ?? false) || (metaDirty[docId] ?? false))
      .map((docId) => {
        const session = getSession(docId)
        return session
          ? cotInvoke(Invoke.docAutosave, { docId, text: session.getText() })
          : Promise.resolve()
      }),
  )
}

/**
 * Ask main for the launch restore list (session files + autosaved buffers)
 * and materialize each as an open document. Buffers recovered from autosave
 * replace the on-disk text and stay dirty.
 *
 * @returns true when at least one document was restored
 */
export async function restoreSessionDocuments(): Promise<boolean> {
  const items = (await cotInvoke(Invoke.sessionPending)) as SessionRestoreItem[]
  for (const item of items) {
    // hand the remembered caret/scroll to the editor: the pane applies it once
    // it mounts (a background tab restores its position when it is first shown)
    queueViewStateRestore(item.meta.docId, item.viewState)
    // restore never steals the active tab: add in the background, select once below
    useDocStore.getState().addDocument(item.meta, item.text, { activate: false })
    if (item.autosaveText !== null && item.autosaveText !== item.text) {
      // an edit (not markSaved) so the restored buffer reads as unsaved work
      getSession(item.meta.docId)?.replaceAll(item.autosaveText)
    }
  }
  // an explicitly opened document (CLI/second-instance push landing mid-startup)
  // outranks the session's remembered tab; without one, select the marked item
  const store = useDocStore.getState()
  if (store.activeDocId === null && items.length > 0) {
    store.setActive((items.find((item) => item.active) ?? items[items.length - 1]!).meta.docId)
  }
  return items.length > 0
}
