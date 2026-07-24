import { useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { openViaDialogWithOptions } from '@renderer/app/documentCommands'
import styles from './OpenOptionsDialog.module.css'

/**
 * The Open panel accessory (Swift: OpenPanelAccessory) surfaced as a small
 * pre-dialog before the native open panel. "Show hidden files" persists in the
 * `openOptionsShowsHiddenFiles` setting; "Open as read-only" is transient
 * (default off). Enter fires Open immediately so Ctrl+O, Enter stays fast.
 */

interface OpenOptionsStore {
  open: boolean
  close: () => void
}

const useOpenOptions = create<OpenOptionsStore>((set) => ({
  open: false,
  close: () => set({ open: false }),
}))

export function showOpenOptionsDialog(): void {
  useOpenOptions.setState({ open: true })
}

export function OpenOptionsHost() {
  const open = useOpenOptions((s) => s.open)
  if (!open) return null
  return <DialogBody />
}

function DialogBody() {
  const [showHidden, setShowHidden] = useState(() => getSetting('openOptionsShowsHiddenFiles'))
  const [readOnly, setReadOnly] = useState(false)

  const close = () => useOpenOptions.getState().close()

  const submit = () => {
    setSetting('openOptionsShowsHiddenFiles', showHidden)
    close()
    void openViaDialogWithOptions({ showHiddenFiles: showHidden, readOnly })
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
        aria-label="Open"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>Open</p>
        <div className={styles.options}>
          <label>
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(event) => setShowHidden(event.target.checked)}
            />
            Show Hidden Files
          </label>
          <label>
            <input
              type="checkbox"
              checked={readOnly}
              onChange={(event) => setReadOnly(event.target.checked)}
            />
            Open as Read-Only
          </label>
        </div>
        <div className={styles.buttons}>
          <button type="button" className={styles.push} onClick={close}>
            Cancel
          </button>
          <button type="button" className={styles.primary} autoFocus onClick={submit}>
            Open…
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
