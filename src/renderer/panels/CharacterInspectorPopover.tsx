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
    // upstream anchors the popover on the inspected character with the arrow
    // pointing down at it, so the glyph itself stays visible above the panel
    <Popover anchorRect={anchor} placement="above" onClose={close} className={styles.popover}>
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
                  <ScalarDetail info={info} />
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </Popover>
  )
}

/**
 * The labelled detail grid of upstream's `ScalarDetailView`: right-aligned
 * labels ("Code Point:", "Block:", "Category:", "Version:" — the source strings
 * of CharacterInspector.xcstrings) against their values.
 */
function ScalarDetail({ info }: { info: ScalarInfo }) {
  return (
    <dl className={styles.meta}>
      <dt>Code Point:</dt>
      <dd className={styles.mono}>{codePointValue(info)}</dd>
      <dt>Block:</dt>
      <dd>{info.block}</dd>
      <dt>Category:</dt>
      <dd>{`${info.category} (${info.categoryCode})`}</dd>
      {info.age !== undefined ? (
        <>
          <dt>Version:</dt>
          <dd>{`Unicode ${info.age}`}</dd>
        </>
      ) : null}
    </dl>
  )
}

/** 'U+0041', or 'U+1F4AC (U+D83D U+DCAC)' when the scalar needs a surrogate pair */
function codePointValue(info: ScalarInfo): string {
  if (info.surrogates === undefined) return info.display
  return `${info.display} (U+${info.surrogates[0]} U+${info.surrogates[1]})`
}
