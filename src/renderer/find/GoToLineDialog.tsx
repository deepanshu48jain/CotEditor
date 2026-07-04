import { useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { getActiveView } from '@renderer/editor/activeView'
import { parseGoToLine } from './findModel'
import { useFindStore } from './findStore'
import { goToLine } from './findController'
import styles from './FindPanel.module.css'

/**
 * The Go to Line dialog (Find > Go to Line…, Ctrl+L): a small centered modal
 * accepting `line`, `line:column`, or a relative `+n` / `-n` jump from the
 * current line, like CotEditor's GoToLineView.
 */

export function GoToLineDialog() {
  const visible = useFindStore((s) => s.goToLineVisible)
  if (!visible) return null
  return <DialogBody />
}

function DialogBody() {
  const [value, setValue] = useState(() => {
    const view = getActiveView()
    if (view === null) return ''
    return String(view.state.doc.lineAt(view.state.selection.main.head).number)
  })
  const [invalid, setInvalid] = useState(false)

  const close = () => useFindStore.getState().hideGoToLine()

  const submit = () => {
    const target = parseGoToLine(value)
    if (target === null) {
      setInvalid(true)
      return
    }
    close()
    goToLine(target)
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
      className={styles.dialogBackdrop}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className={styles.dialog} role="dialog" aria-modal aria-label="Go to Line" onKeyDown={onKeyDown}>
        <p className={styles.dialogTitle}>Go to Line</p>
        <div className={styles.dialogRow}>
          <label htmlFor="cot-goto-line">Line:</label>
          <input
            id="cot-goto-line"
            className={
              invalid ? `${styles.dialogInput} ${styles.fieldFlash}` : styles.dialogInput
            }
            value={value}
            autoFocus
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => {
              setValue(event.target.value)
              setInvalid(false)
            }}
          />
        </div>
        <p className={styles.dialogHint}>line[:column], or +n / −n relative to the current line</p>
        <div className={styles.dialogButtons}>
          <button type="button" className={styles.push} onClick={close}>
            Cancel
          </button>
          <button type="button" className={styles.dialogPrimary} onClick={submit}>
            Go
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
