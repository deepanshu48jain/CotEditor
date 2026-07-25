import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { EditorSelection } from '@codemirror/state'
import { Popover, type PopoverAnchorRect } from '@renderer/ui/Popover/Popover'
import { getActiveView } from '@renderer/editor/activeView'
import {
  COLOR_FORMAT_LABELS,
  CSS_COLOR_FORMATS,
  HEX_COLOR_FORMATS,
  colorKeyword,
  formatColorCode,
  parseColorCode,
  type ColorFormat,
} from '@shared/text/colorCode'
import styles from './ColorCodePanel.module.css'

/**
 * The Edit Color Code panel (Swift: ColorCodePanelController): opens on the
 * selection, pre-loaded with the selected color code when there is one, and
 * writes the picked color back in the chosen CSS format.
 */

interface PanelState {
  open: boolean
  anchor: PopoverAnchorRect | null
  /** '#rrggbb' backing the <input type="color"> */
  hex: string
  alpha: number
  format: ColorFormat
  close: () => void
}

const useColorPanel = create<PanelState>((set) => ({
  open: false,
  anchor: null,
  hex: '#999999',
  alpha: 1,
  format: 'hex',
  close: () => set({ open: false, anchor: null }),
}))

/** Open the panel at the focused editor's selection, parsing it when it is a color code. */
export function showColorCodePanel(): void {
  const view = getActiveView()
  if (!view) return
  const range = view.state.selection.main
  const selectedText = view.state.sliceDoc(range.from, Math.min(range.to, range.from + 64))
  const parsed = parseColorCode(selectedText)

  const coords = view.coordsAtPos(range.from)
  const anchor: PopoverAnchorRect = coords
    ? { x: coords.left, y: coords.top, width: 0, height: coords.bottom - coords.top }
    : { x: window.innerWidth / 2, y: window.innerHeight / 3, width: 0, height: 0 }

  useColorPanel.setState({
    open: true,
    anchor,
    hex: parsed
      ? formatColorCode({ r: parsed.r, g: parsed.g, b: parsed.b, a: 1 }, 'hex')
      : useColorPanel.getState().hex,
    alpha: parsed?.a ?? 1,
    format: parsed?.format ?? useColorPanel.getState().format,
  })
}

export function canEditColorCode(): boolean {
  const view = getActiveView()
  return view !== null && !view.state.readOnly
}

/** replace the selection (or insert at the cursor) with the serialized code */
function insertColorCode(code: string): void {
  const view = getActiveView()
  if (!view || view.state.readOnly) return
  const range = view.state.selection.main
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: code },
    selection: EditorSelection.single(range.from, range.from + code.length),
    scrollIntoView: true,
    userEvent: 'input',
  })
  view.focus()
}

/** the picker's two groups, as upstream splits hexTypes from cssTypes */
const FORMAT_GROUPS: Array<{ label: string; formats: readonly ColorFormat[] }> = [
  { label: 'Hexadecimal', formats: HEX_COLOR_FORMATS },
  { label: 'Stylesheet', formats: CSS_COLOR_FORMATS },
]

export function ColorCodePanelHost() {
  const open = useColorPanel((s) => s.open)
  const anchor = useColorPanel((s) => s.anchor)
  const close = useColorPanel((s) => s.close)
  const hex = useColorPanel((s) => s.hex)
  const alpha = useColorPanel((s) => s.alpha)
  const format = useColorPanel((s) => s.format)
  const [code, setCode] = useState('')

  useEffect(() => {
    if (!open) return
    const parsed = parseColorCode(hex)
    if (!parsed) return
    // a color with no CSS keyword drops back to hexadecimal, and the picker
    // follows it there (Swift: ColorCodePanelController.colorCode(for:type:))
    if (format === 'keyword' && colorKeyword(parsed.r, parsed.g, parsed.b) === null) {
      useColorPanel.setState({ format: 'hex' })
      return
    }
    setCode(formatColorCode({ r: parsed.r, g: parsed.g, b: parsed.b, a: alpha }, format))
  }, [open, hex, alpha, format])

  if (!open || !anchor) return null

  return (
    <Popover anchorRect={anchor} placement="below" onClose={close} className={styles.popover}>
      <div className={styles.content} role="dialog" aria-label="Edit Color Code">
        <div className={styles.pickerRow}>
          <input
            type="color"
            className={styles.swatch}
            aria-label="Color"
            value={hex}
            onChange={(e) => useColorPanel.setState({ hex: e.target.value })}
          />
          <label className={styles.alphaLabel}>
            Opacity
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(alpha * 100)}
              aria-label="Opacity"
              onChange={(e) => useColorPanel.setState({ alpha: Number(e.target.value) / 100 })}
            />
            <span className={styles.alphaValue}>{Math.round(alpha * 100)}%</span>
          </label>
        </div>
        <div className={styles.formatRow}>
          <select
            aria-label="Color code format"
            value={format}
            onChange={(e) => useColorPanel.setState({ format: e.target.value as ColorFormat })}
          >
            {FORMAT_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.formats.map((f) => (
                  <option key={f} value={f}>
                    {COLOR_FORMAT_LABELS[f]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <code className={styles.preview}>{code}</code>
        </div>
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={styles.insertButton}
            onClick={() => {
              insertColorCode(code)
              close()
            }}
          >
            Insert
          </button>
        </div>
      </div>
    </Popover>
  )
}
