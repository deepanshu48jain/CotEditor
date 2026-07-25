import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { GoToLineDialog } from './GoToLineDialog'
import { useFindStore, type FindHudKind } from './findStore'
import styles from './FindPanel.module.css'

/**
 * Mount exactly once near the app root (beside MenuHost). Everything the find
 * feature still draws INSIDE a document window: the transient find HUD (the
 * wrapped-search arrow / "N replaced" overlay CotEditor shows over the editor)
 * and the Go to Line dialog.
 *
 * The Find & Replace panel itself is a separate floating window now
 * (`FindPanelWindow`, mounted by `panelBootstrap` in the `?panel=find` window),
 * matching CotEditor's find NSPanel.
 */

export function FindPanelHost() {
  return (
    <>
      <GoToLineDialog />
      <FindHud />
    </>
  )
}

const HUD_GLYPHS: Record<Exclude<FindHudKind, 'replaced'>, string> = {
  wrapForward: '⤾',
  wrapBackward: '⤿',
  reachBottom: '⤓',
  reachTop: '⤒',
}

const HUD_DURATION_MS = 1300

function FindHud() {
  const hud = useFindStore((s) => s.hud)

  useEffect(() => {
    if (hud === null) return
    const timer = window.setTimeout(
      () => useFindStore.getState().clearHud(hud.token),
      HUD_DURATION_MS,
    )
    return () => window.clearTimeout(timer)
  }, [hud])

  if (hud === null) return null
  return createPortal(
    <div key={hud.token} className={styles.hud} aria-hidden>
      {hud.kind === 'replaced' ? (
        <span className={styles.hudText}>{hud.count ?? 0} replaced</span>
      ) : (
        <span className={styles.hudGlyph}>{HUD_GLYPHS[hud.kind]}</span>
      )}
    </div>,
    document.body,
  )
}
