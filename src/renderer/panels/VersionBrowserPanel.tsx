import { useEffect, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Invoke } from '@shared/ipc/channels'
import type { DocumentVersion, DocumentVersionContent } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSession, useDocStore } from '@renderer/app/stores/docStore'
import { formatByteCount } from '@renderer/shell/StatusBar'
import styles from './VersionBrowserPanel.module.css'

/**
 * File ▸ Browse All Versions… (Swift: `NSDocument.browseVersions(_:)`, the
 * Time Machine-style version browser). Lists the snapshots main keeps for the
 * document's file, newest first, previews the selected one read-only, and
 * restores it into the buffer.
 *
 * Restore follows upstream semantics: the buffer is replaced and left dirty —
 * the file itself is only rewritten when the user saves.
 */

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

/** true when both timestamps fall on the same calendar day */
function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/**
 * A snapshot's human timestamp, macOS-style: "Today at 10:32", "Yesterday
 * at 18:04", otherwise the full date and time.
 */
export function formatVersionTimestamp(savedAt: number, now: number = Date.now()): string {
  const saved = new Date(savedAt)
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const time = timeFormat.format(saved)
  if (sameDay(saved, today)) return `Today at ${time}`
  if (sameDay(saved, yesterday)) return `Yesterday at ${time}`
  return `${dateFormat.format(saved)} at ${time}`
}

/** one row's secondary line: the snapshot's size */
export function formatVersionSize(size: number): string {
  return formatByteCount(size)
}

interface VersionBrowserStore {
  /** the document whose versions are shown; null while closed */
  target: { docId: string; path: string; displayName: string } | null
  close: () => void
}

const useVersionBrowser = create<VersionBrowserStore>((set) => ({
  target: null,
  close: () => set({ target: null }),
}))

/** open the browser for the active document; a no-op for an unsaved document */
export function showVersionBrowser(): void {
  const { activeDocId, metas } = useDocStore.getState()
  const meta = activeDocId ? metas[activeDocId] : undefined
  if (!meta || meta.path === null) return
  useVersionBrowser.setState({
    target: { docId: meta.docId, path: meta.path, displayName: meta.displayName },
  })
}

export function VersionBrowserHost() {
  const target = useVersionBrowser((s) => s.target)
  if (!target) return null
  return <PanelBody target={target} />
}

function PanelBody({ target }: { target: NonNullable<VersionBrowserStore['target']> }) {
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)

  const close = () => useVersionBrowser.getState().close()

  useEffect(() => {
    let cancelled = false
    void (cotInvoke(Invoke.versionsList, { path: target.path }) as Promise<DocumentVersion[]>)
      .catch(() => [] as DocumentVersion[])
      .then((list) => {
        if (cancelled) return
        // newest first, regardless of how main ordered them
        const sorted = [...list].sort((a, b) => b.savedAt - a.savedAt)
        setVersions(sorted)
        setSelectedId(sorted[0]?.id ?? null)
      })
    return () => {
      cancelled = true
    }
  }, [target.path])

  useEffect(() => {
    if (selectedId === null) {
      setPreview(null)
      return
    }
    let cancelled = false
    setPreview(null)
    void (
      cotInvoke(Invoke.versionsRead, {
        path: target.path,
        id: selectedId,
      }) as Promise<DocumentVersionContent | null>
    )
      .catch(() => null)
      .then((content) => {
        if (!cancelled) setPreview(content?.text ?? '')
      })
    return () => {
      cancelled = true
    }
  }, [target.path, selectedId])

  /** upstream restore: the buffer takes the old text and stays unsaved */
  const restore = () => {
    if (preview === null) return
    const session = getSession(target.docId)
    if (!session) return
    session.replaceAll(preview)
    useDocStore.getState().markMetaDirty(target.docId, true)
    close()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  const empty = versions !== null && versions.length === 0

  return createPortal(
    <div
      className={styles.backdrop}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div
        className={styles.panel}
        role="dialog"
        aria-modal
        aria-label="Browse All Versions"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>
          Versions of “{target.displayName}”
        </p>
        <div className={styles.body}>
          <ul className={styles.list} role="listbox" aria-label="Saved versions">
            {(versions ?? []).map((version) => (
              <li key={version.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={version.id === selectedId}
                  className={version.id === selectedId ? styles.rowSelected : styles.row}
                  onClick={() => setSelectedId(version.id)}
                >
                  <span className={styles.rowDate}>{formatVersionTimestamp(version.savedAt)}</span>
                  <span className={styles.rowSize}>{formatVersionSize(version.size)}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className={styles.preview}>
            {empty ? (
              <p className={styles.placeholder}>
                No earlier versions of this document have been saved yet.
              </p>
            ) : versions === null || preview === null ? (
              <p className={styles.placeholder}>Loading…</p>
            ) : (
              <pre className={styles.previewText} aria-readonly aria-label="Version preview">
                {preview}
              </pre>
            )}
          </div>
        </div>
        <div className={styles.buttons}>
          <button type="button" className={styles.push} onClick={close}>
            Done
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={empty || preview === null}
            onClick={restore}
          >
            Restore
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
