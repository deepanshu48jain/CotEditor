import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { Popover, type PopoverAnchorRect } from '@renderer/ui/Popover/Popover'
import { Invoke } from '@shared/ipc/channels'
import type { ScalarInfo } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getActiveView } from '@renderer/editor/activeView'
import styles from './CharacterInspectorPopover.module.css'

/**
 * The Inspect Character popover (Swift: CharacterInspectorView), anchored at
 * the selection in the focused editor pane: a large glyph next to the Unicode
 * name, code point(s), block, and general category of the selected character.
 */

interface InspectorState {
  text: string | null
  anchor: PopoverAnchorRect | null
  close: () => void
}

const useCharacterInspector = create<InspectorState>((set) => ({
  text: null,
  anchor: null,
  close: () => set({ text: null, anchor: null }),
}))

/** Inspect the first character of the focused editor's primary selection. */
export function showCharacterInspector(): void {
  const view = getActiveView()
  if (!view) return
  const range = view.state.selection.main
  if (range.empty) return
  const text = view.state.sliceDoc(range.from, Math.min(range.to, range.from + 64))
  const coords = view.coordsAtPos(range.from)
  const anchor: PopoverAnchorRect = coords
    ? { x: coords.left, y: coords.top, width: 0, height: coords.bottom - coords.top }
    : { x: window.innerWidth / 2, y: window.innerHeight / 3, width: 0, height: 0 }
  useCharacterInspector.setState({ text, anchor })
}

/** whether the focused editor has a non-empty selection to inspect */
export function canInspectCharacter(): boolean {
  const view = getActiveView()
  return view !== null && !view.state.selection.main.empty
}

export function CharacterInspectorHost() {
  const text = useCharacterInspector((s) => s.text)
  const anchor = useCharacterInspector((s) => s.anchor)
  const close = useCharacterInspector((s) => s.close)
  const [scalars, setScalars] = useState<ScalarInfo[] | null>(null)

  useEffect(() => {
    if (text === null) {
      setScalars(null)
      return
    }
    let canceled = false
    void cotInvoke(Invoke.ucdInspect, { text }).then((result) => {
      if (!canceled) setScalars(result as ScalarInfo[])
    })
    return () => {
      canceled = true
    }
  }, [text])

  if (text === null || anchor === null) return null

  return (
    <Popover anchorRect={anchor} placement="below" onClose={close} className={styles.popover}>
      <div className={styles.content} role="dialog" aria-label="Character Inspector">
        <div className={styles.glyph} aria-hidden="true">
          {text}
        </div>
        <div className={styles.details}>
          {scalars === null ? (
            <p className={styles.note}>Loading…</p>
          ) : scalars.length === 0 ? (
            <p className={styles.note}>No character information.</p>
          ) : (
            <>
              {scalars.length > 1 ? (
                <p className={styles.note}>
                  A character consisting of {scalars.length} Unicode characters
                </p>
              ) : null}
              {scalars.map((info, index) => (
                <div key={`${info.codePoint}-${index}`} className={styles.scalar}>
                  <div className={styles.name}>
                    {info.name}
                    {info.deprecated ? (
                      <span className={styles.deprecated}>deprecated</span>
                    ) : null}
                  </div>
                  <div className={styles.meta}>
                    <span>{info.display}</span>
                    <span>{info.block}</span>
                    <span>{info.category}</span>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </Popover>
  )
}
