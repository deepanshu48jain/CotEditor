import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Popover, type PopoverAnchorRect } from '@renderer/ui/Popover/Popover'
import { getActiveView } from '@renderer/editor/activeView'
import { insertPlainText, parseUnicodeInput } from '@renderer/editor/cm/textCommands'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import styles from './UnicodeInputPanel.module.css'

/**
 * The Unicode input panel (Swift: UnicodeInputViewController): type a code
 * point (U+20AC, 0x1F600, 2022 …) at the insertion point, see the resolved
 * character live, and insert it with Return. Recent inputs are kept in the
 * `unicodeHistory` setting.
 */

interface PanelState {
  open: boolean
  anchor: PopoverAnchorRect | null
  close: () => void
}

const useUnicodePanel = create<PanelState>((set) => ({
  open: false,
  anchor: null,
  close: () => set({ open: false, anchor: null }),
}))

/** Open the panel anchored at the focused editor's cursor. */
export function showUnicodeInputPanel(): void {
  const view = getActiveView()
  if (!view || view.state.readOnly) return
  const head = view.state.selection.main.head
  const coords = view.coordsAtPos(head)
  const anchor: PopoverAnchorRect = coords
    ? { x: coords.left, y: coords.top, width: 0, height: coords.bottom - coords.top }
    : { x: window.innerWidth / 2, y: window.innerHeight / 3, width: 0, height: 0 }
  useUnicodePanel.setState({ open: true, anchor })
}

export function UnicodeInputPanelHost() {
  const open = useUnicodePanel((s) => s.open)
  const anchor = useUnicodePanel((s) => s.anchor)
  const close = useUnicodePanel((s) => s.close)
  const [input, setInput] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setInput(getSetting('unicodeHistory')[0] ?? '')
      // focus after the popover positions itself
      window.setTimeout(() => inputRef.current?.select(), 0)
    }
  }, [open])

  if (!open || !anchor) return null

  const resolved = parseUnicodeInput(input)

  const commit = () => {
    if (resolved === null) return
    const view = getActiveView()
    close()
    if (view && !view.state.readOnly && insertPlainText(resolved)(view)) {
      view.focus()
      const normalized = input.trim()
      const history = [
        normalized,
        ...getSetting('unicodeHistory').filter((item) => item !== normalized),
      ]
      setSetting('unicodeHistory', history.slice(0, 20))
    }
  }

  return (
    <Popover anchorRect={anchor} placement="below" onClose={close} className={styles.popover}>
      <div className={styles.content} role="dialog" aria-label="Unicode Input">
        <input
          ref={inputRef}
          className={styles.field}
          placeholder="U+1F600"
          aria-label="Unicode code point"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') close()
          }}
        />
        <div className={styles.preview} aria-live="polite">
          {resolved !== null ? (
            <>
              <span className={styles.glyph}>{resolved}</span>
              <span className={styles.hint}>Return to insert</span>
            </>
          ) : (
            <span className={styles.hint}>
              {input.trim() === '' ? 'Type a hexadecimal code point' : 'Invalid code point'}
            </span>
          )}
        </div>
      </div>
    </Popover>
  )
}
