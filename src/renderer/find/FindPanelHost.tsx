import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { FindPanel } from './FindPanel'
import { GoToLineDialog } from './GoToLineDialog'
import { useFindStore, type FindHudKind } from './findStore'
import { onFindPanelClosed } from './findController'
import styles from './FindPanel.module.css'

/**
 * Mount exactly once near the app root (beside MenuHost): renders the Find &
 * Replace panel, the Go to Line dialog, and the transient find HUD (the
 * wrapped-search arrow / "N replaced" overlay CotEditor shows over the
 * editor).
 */

export function FindPanelHost() {
  const panelVisible = useFindStore((s) => s.panelVisible)

  // stop incremental searches and drop their marks when the panel closes
  useEffect(() => {
    if (!panelVisible) onFindPanelClosed()
  }, [panelVisible])

  return (
    <>
      <FindPanel />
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
