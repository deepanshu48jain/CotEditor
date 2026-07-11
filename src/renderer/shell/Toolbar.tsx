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

interface ToolbarPopupButtonProps {
  /** the displayed selection, e.g. the active syntax name */
  label: string
  /** tooltip and accessible name */
  title: string
  disabled?: boolean
  /** receives the button rect to anchor a menu below it */
  onOpen: (anchor: DOMRect) => void
}

/** macOS-style popup button (label + up/down chevrons), e.g. the syntax picker. */
export function ToolbarPopupButton({ label, title, disabled = false, onOpen }: ToolbarPopupButtonProps) {
  return (
    <button
      type="button"
      className={styles.popupButton}
      title={title}
      aria-label={title}
      aria-haspopup="menu"
      disabled={disabled}
      onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}
    >
      <span className={styles.popupLabel}>{label}</span>
      <svg className={styles.popupChevrons} width="9" height="13" viewBox="0 0 9 13" aria-hidden="true">
        <path
          d="M2 4.5L4.5 2L7 4.5M2 8.5L4.5 11L7 8.5"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    </button>
  )
}
