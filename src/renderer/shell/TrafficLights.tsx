import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import styles from './TrafficLights.module.css'

function cx(...names: Array<string | undefined>): string {
  return names.filter(Boolean).join(' ')
}

const glyphClose = (
  <svg className={styles.glyph} viewBox="0 0 8 8" aria-hidden="true">
    <path
      d="M1.7 1.7 L6.3 6.3 M6.3 1.7 L1.7 6.3"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      fill="none"
    />
  </svg>
)

const glyphMinimize = (
  <svg className={styles.glyph} viewBox="0 0 8 8" aria-hidden="true">
    <path
      d="M1.2 4 L6.8 4"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      fill="none"
    />
  </svg>
)

const glyphZoom = (
  <svg className={styles.glyph} viewBox="0 0 8 8" aria-hidden="true">
    <path
      d="M4 1.2 L4 6.8 M1.2 4 L6.8 4"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      fill="none"
    />
  </svg>
)

export interface TrafficLightsProps {
  /** override the close action — panels hide themselves rather than close */
  onClose?: () => void
  /**
   * Lights to draw greyed out and inert. macOS utility panels (the find panel
   * among them) can only be closed, so they disable minimize and zoom.
   */
  disabled?: { minimize?: boolean; zoom?: boolean }
}

export function TrafficLights({ onClose, disabled }: TrafficLightsProps = {}) {
  const minimizeOff = disabled?.minimize === true
  const zoomOff = disabled?.zoom === true
  return (
    <div className={styles.group}>
      <button
        type="button"
        className={cx(styles.light, styles.close)}
        aria-label="Close"
        onClick={onClose ?? (() => void cotInvoke(Invoke.winClose))}
      >
        {glyphClose}
      </button>
      <button
        type="button"
        className={cx(styles.light, styles.minimize, minimizeOff ? styles.disabled : undefined)}
        aria-label="Minimize"
        disabled={minimizeOff}
        onClick={() => void cotInvoke(Invoke.winMinimize)}
      >
        {glyphMinimize}
      </button>
      <button
        type="button"
        className={cx(styles.light, styles.zoom, zoomOff ? styles.disabled : undefined)}
        aria-label="Zoom"
        disabled={zoomOff}
        onClick={() => void cotInvoke(Invoke.winToggleMaximize)}
      >
        {glyphZoom}
      </button>
    </div>
  )
}
