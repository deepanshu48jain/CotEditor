import { create } from 'zustand'
import type { DocumentMeta } from '@shared/documents/types'
import { Invoke } from '@shared/ipc/channels'
import { DocumentSession } from '@renderer/editor/DocumentSession'
import { cotInvoke } from '@renderer/app/useWindowState'

/**
 * Per-window document registry. Sessions are mutable class instances and live
 * outside React state; the store holds metadata + tab order and re-renders on
 * meta changes. Dirty = content differs from saved (session) OR file-level
 * properties changed since last save (line ending / encoding).
 */

const sessions = new Map<string, DocumentSession>()

export function getSession(docId: string): DocumentSession | null {
  return sessions.get(docId) ?? null
}

interface DocState {
  /** tab order */
  docIds: string[]
  metas: Record<string, DocumentMeta>
  /** line-ending/encoding changed since last save */
  metaDirty: Record<string, boolean>
  /** content dirty, mirrored from the session for rendering */
  contentDirty: Record<string, boolean>
  activeDocId: string | null

  addDocument: (meta: DocumentMeta, text: string, options?: { activate?: boolean }) => void
  updateMeta: (meta: DocumentMeta) => void
  setActive: (docId: string) => void
  markMetaDirty: (docId: string, dirty: boolean) => void
  removeDocument: (docId: string) => void
  /** reorder the tab strip (drag to reorder in the tab bar) */
  moveDocument: (from: number, to: number) => void
}

export const useDocStore = create<DocState>((set, get) => ({
  docIds: [],
  metas: {},
  metaDirty: {},
  contentDirty: {},
  activeDocId: null,

  addDocument: (meta, text, options) => {
    const session = new DocumentSession(meta.docId, text, {
      onDirtyChanged: (dirty) => {
        set((s) => ({ contentDirty: { ...s.contentDirty, [meta.docId]: dirty } }))
        void cotInvoke(Invoke.docSetDirty, { docId: meta.docId, dirty: dirty || (get().metaDirty[meta.docId] ?? false) })
      },
    })
    sessions.set(meta.docId, session)
    // activate: false (session restore) leaves the active tab untouched
    const activate = options?.activate ?? true
    set((s) => ({
      docIds: [...s.docIds, meta.docId],
      metas: { ...s.metas, [meta.docId]: meta },
      metaDirty: { ...s.metaDirty, [meta.docId]: false },
      contentDirty: { ...s.contentDirty, [meta.docId]: false },
      ...(activate ? { activeDocId: meta.docId } : {}),
    }))
  },

  updateMeta: (meta) => {
    set((s) =>
      s.metas[meta.docId] ? { metas: { ...s.metas, [meta.docId]: meta } } : s,
    )
  },

  setActive: (docId) => {
    if (get().metas[docId]) {
      set({ activeDocId: docId })
    }
  },

  markMetaDirty: (docId, dirty) => {
    set((s) => ({ metaDirty: { ...s.metaDirty, [docId]: dirty } }))
    const contentDirty = get().contentDirty[docId] ?? false
    void cotInvoke(Invoke.docSetDirty, { docId, dirty: dirty || contentDirty })
  },

  removeDocument: (docId) => {
    sessions.delete(docId)
    set((s) => {
      const docIds = s.docIds.filter((id) => id !== docId)
      const metas = { ...s.metas }
      const metaDirty = { ...s.metaDirty }
      const contentDirty = { ...s.contentDirty }
      delete metas[docId]
      delete metaDirty[docId]
      delete contentDirty[docId]
      let activeDocId = s.activeDocId
      if (activeDocId === docId) {
        const index = s.docIds.indexOf(docId)
        activeDocId = docIds[Math.min(index, docIds.length - 1)] ?? null
      }
      return { docIds, metas, metaDirty, contentDirty, activeDocId }
    })
  },

  moveDocument: (from, to) => {
    set((s) => {
      const last = s.docIds.length - 1
      if (last < 1) return s
      const source = Math.trunc(from)
      // clamp rather than reject: a drag past the ends lands on the end tab
      const target = Math.min(last, Math.max(0, Math.trunc(to)))
      if (source < 0 || source > last || source === target) return s
      const docIds = [...s.docIds]
      const [moved] = docIds.splice(source, 1)
      docIds.splice(target, 0, moved!)
      return { docIds }
    })
  },
}))

export function isDocDirty(docId: string): boolean {
  const state = useDocStore.getState()
  return (state.contentDirty[docId] ?? false) || (state.metaDirty[docId] ?? false)
}

export function activeSession(): DocumentSession | null {
  const { activeDocId } = useDocStore.getState()
  return activeDocId ? getSession(activeDocId) : null
}

export function activeMeta(): DocumentMeta | null {
  const { activeDocId, metas } = useDocStore.getState()
  return activeDocId ? (metas[activeDocId] ?? null) : null
}
