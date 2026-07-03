import type { ReactNode } from 'react'
import { TrafficLights } from './TrafficLights'
import styles from './Toolbar.module.css'

function cx(...names: Array<string | undefined>): string {
  return names.filter(Boolean).join(' ')
}

/** Utility class to opt interactive children out of the window-drag region. */
export const noDragClass: string = styles.noDrag ?? ''

interface ToolbarProps {
  /** document title shown in the unified title bar */
  title: string
  /** small secondary line under the title (e.g. file path) */
  subtitle?: ReactNode
  /** toolbar items placed after the title, before the spacer */
  leading?: ReactNode
  /** toolbar items aligned to the right edge */
  trailing?: ReactNode
}

/** Unified 52px title/toolbar row: traffic lights, title area, and item slots. */
export function Toolbar({ title, subtitle, leading, trailing }: ToolbarProps) {
  return (
    <div className={styles.toolbar}>
      <TrafficLights />
      <div className={styles.titleArea}>
        <div className={styles.title}>{title}</div>
        {subtitle != null && subtitle !== '' ? (
          <div className={styles.subtitle}>{subtitle}</div>
        ) : null}
      </div>
      {leading != null ? <div className={styles.slot}>{leading}</div> : null}
      <div className={styles.spacer} />
      {trailing != null ? <div className={styles.slot}>{trailing}</div> : null}
    </div>
  )
}

interface ToolbarIconButtonProps {
  /** tooltip and accessible name */
  title: string
  active?: boolean
  disabled?: boolean
  onClick?: () => void
  /** an inline SVG icon */
  children: ReactNode
}

export function ToolbarIconButton({
  title,
  active = false,
  disabled = false,
  onClick,
  children,
}: ToolbarIconButtonProps) {
  return (
    <button
      type="button"
      className={cx(styles.iconButton, active ? styles.iconButtonActive : undefined)}
      title={title}
      aria-label={title}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
