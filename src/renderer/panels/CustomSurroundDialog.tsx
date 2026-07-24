import { useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { getActiveView } from '@renderer/editor/activeView'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { surround } from '@shared/text/editing'
import type { EditPlan, TextRange } from '@shared/text/editPlan'
import styles from './CustomSurroundDialog.module.css'

/**
 * The Custom Surround dialog (Swift: CustomSurroundView). Begin and End are
 * seeded from — and, on OK, written back to — the remembered
 * beginCustomSurroundString / endCustomSurroundString settings. An empty End
 * reuses Begin. The target view and its non-empty selection are captured when
 * the dialog opens, since focus then moves into the dialog.
 */

interface SurroundStore {
  open: boolean
  view: EditorView | null
  ranges: TextRange[]
  close: () => void
}

const useSurroundDialog = create<SurroundStore>((set) => ({
  open: false,
  view: null,
  ranges: [],
  close: () => set({ open: false, view: null, ranges: [] }),
}))

export function showCustomSurroundDialog(): void {
  const view = getActiveView()
  if (!view || view.state.readOnly) return
  const ranges = view.state.selection.ranges
    .filter((range) => !range.empty)
    .map((range): TextRange => [range.from, range.to])
  if (ranges.length === 0) return
  useSurroundDialog.setState({ open: true, view, ranges })
}

function applyPlan(view: EditorView, plan: EditPlan | null): void {
  if (!plan || plan.changes.length === 0) return
  const selection =
    plan.selections && plan.selections.length > 0
      ? EditorSelection.create(plan.selections.map(([from, to]) => EditorSelection.range(from, to)))
      : undefined
  view.dispatch({ changes: plan.changes, selection, scrollIntoView: true, userEvent: 'input' })
  view.focus()
}

export function CustomSurroundHost() {
  const open = useSurroundDialog((s) => s.open)
  if (!open) return null
  return <DialogBody />
}

function DialogBody() {
  const view = useSurroundDialog((s) => s.view)
  const ranges = useSurroundDialog((s) => s.ranges)
  const close = () => useSurroundDialog.getState().close()

  const [begin, setBegin] = useState(() => getSetting('beginCustomSurroundString'))
  const [end, setEnd] = useState(() => getSetting('endCustomSurroundString'))

  const submit = () => {
    if (begin === '') return
    setSetting('beginCustomSurroundString', begin)
    setSetting('endCustomSurroundString', end)
    if (view && ranges.length > 0) {
      const close2 = end === '' ? begin : end
      applyPlan(view, surround(view.state.doc.toString(), ranges, begin, close2))
    }
    close()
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
        aria-label="Custom Surround"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>Custom Surround</p>
        <div className={styles.row}>
          <label htmlFor="cot-surround-begin">Begin:</label>
          <input
            id="cot-surround-begin"
            className={styles.input}
            value={begin}
            autoFocus
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setBegin(event.target.value)}
          />
        </div>
        <div className={styles.row}>
          <label htmlFor="cot-surround-end">End:</label>
          <input
            id="cot-surround-end"
            className={styles.input}
            value={end}
            spellCheck={false}
            onChange={(event) => setEnd(event.target.value)}
          />
        </div>
        <p className={styles.hint}>An empty End reuses the Begin string.</p>
        <div className={styles.buttons}>
          <button type="button" className={styles.push} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={begin === ''}
            onClick={submit}
          >
            OK
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
