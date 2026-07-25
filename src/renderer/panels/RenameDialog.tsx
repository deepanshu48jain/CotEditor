import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import styles from './RenameDialog.module.css'

/**
 * File ▸ Rename… (Swift: `NSDocument.rename(_:)`, the sheet Finder-style
 * renames the document's file in place). The field is pre-filled with the
 * current file name and opens with the base name selected, so typing replaces
 * the name but keeps the extension — the macOS rename behavior.
 *
 * Validation mirrors the main process's rules so an illegal name is caught
 * before the IPC round trip; a failure reported by main (name taken, permission
 * denied, …) is shown inline and leaves the dialog open.
 */

/** the characters Windows forbids in a file name, plus newlines and controls */
const INVALID_NAME_CHARS = /[\\/:*?"<>|]|[\u0000-\u001f]/

/** the longest file name NTFS accepts */
const MAX_NAME_LENGTH = 255

/**
 * Why a file name is unusable, or null when it is fine. Mirrors the main
 * process's `fileNameRejection` (same rules, same wording) so an illegal name
 * is caught, and explained identically, before the IPC round trip.
 */
export function validateFileName(name: string): string | null {
  if (name.trim().length === 0) return 'The name cannot be empty.'
  if (name.length > MAX_NAME_LENGTH) {
    return `The name must be ${MAX_NAME_LENGTH} characters or fewer.`
  }
  if (INVALID_NAME_CHARS.test(name)) {
    return 'The name cannot contain any of the characters \\ / : * ? " < > |.'
  }
  if (name === '.' || name === '..') return 'The name is reserved.'
  return null
}

/** the part of a file name macOS pre-selects: everything before the extension */
export function baseNameLength(name: string): number {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? dot : name.length
}

interface RenameRequest {
  /** the document's current file name, pre-filled into the field */
  currentName: string
  /** performs the rename; resolves to an error message, or null on success */
  submit: (newName: string) => Promise<string | null>
}

interface RenameStore {
  request: RenameRequest | null
  close: () => void
}

const useRenameDialog = create<RenameStore>((set) => ({
  request: null,
  close: () => set({ request: null }),
}))

export function showRenameDialog(request: RenameRequest): void {
  useRenameDialog.setState({ request })
}

export function RenameDialogHost() {
  const request = useRenameDialog((s) => s.request)
  if (!request) return null
  return <DialogBody request={request} />
}

function DialogBody({ request }: { request: RenameRequest }) {
  const [name, setName] = useState(request.currentName)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const close = () => useRenameDialog.getState().close()

  // open with the base name selected (macOS: the extension stays put)
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(0, baseNameLength(request.currentName))
  }, [request.currentName])

  const submit = () => {
    if (busy) return
    const trimmed = name.trim()
    const invalid = validateFileName(name)
    if (invalid !== null) {
      setError(invalid)
      return
    }
    if (trimmed === request.currentName) {
      close()
      return
    }
    setBusy(true)
    void request.submit(trimmed).then((failure) => {
      setBusy(false)
      if (failure === null) close()
      else setError(failure)
    })
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      submit()
    }
  }

  return createPortal(
    <div
      className={styles.backdrop}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal
        aria-label="Rename"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>Rename</p>
        <div className={styles.row}>
          <label htmlFor="cot-rename-name">Name:</label>
          <input
            id="cot-rename-name"
            ref={inputRef}
            className={styles.input}
            value={name}
            spellCheck={false}
            aria-invalid={error !== null}
            aria-describedby={error !== null ? 'cot-rename-error' : undefined}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
          />
        </div>
        {error !== null ? (
          <p id="cot-rename-error" className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.buttons}>
          <button type="button" className={styles.push} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || validateFileName(name) !== null}
            onClick={submit}
          >
            Rename
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
