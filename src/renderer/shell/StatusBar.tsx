import styles from './StatusBar.module.css'
import { LINE_ENDING_LABELS, type LineEnding } from '@shared/documents/types'
import { ENCODING_DISPLAY_NAMES } from '@shared/settings/defaults'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import type { Count, CountsState } from '@renderer/editor/useEditorCounts'

/**
 * Bottom status bar (port of CotEditor's StatusBar.swift): toggleable editor
 * counts on the left, file size + encoding/line-ending pickers on the right.
 */

export interface StatusBarMeta {
  /** WHATWG encoding label, e.g. 'utf-8' */
  encoding: string
  lineEnding: LineEnding
  /** on-disk size in bytes; null for untitled documents */
  fileSize: number | null
}

export interface StatusBarProps {
  counts?: CountsState | null
  meta?: StatusBarMeta | null
  onEncodingClick?: (anchor: DOMRect) => void
  onLineEndingClick?: (anchor: DOMRect) => void
}

const integerFormat = new Intl.NumberFormat(undefined, { useGrouping: true })

/**
 * "1,234 (56)": entire count with the selected count in parens, parens only
 * while something is selected; empty until the first count arrives
 * (EditorCounter+Display.swift `Count.formatted`).
 */
function formatCount(count: Count): string {
  if (count.entire === null) return ''
  const entire = integerFormat.format(count.entire)
  return count.selected > 0 ? `${entire} (${integerFormat.format(count.selected)})` : entire
}

function formatPosition(value: number | null | undefined): string {
  return value == null ? '' : integerFormat.format(value)
}

/**
 * macOS-style file size (ByteCountFormatter, .file style): decimal 1000-based
 * units, "Zero bytes" for 0, no fraction for bytes/KB, one for MB, two above.
 */
export function formatByteCount(bytes: number): string {
  if (bytes === 0) return 'Zero bytes'
  if (bytes === 1) return '1 byte'
  if (bytes < 1000) return `${integerFormat.format(bytes)} bytes`

  const units = ['KB', 'MB', 'GB', 'TB', 'PB'] as const
  let value = bytes
  let unitIndex = -1
  // roll over at 999.5 so a value that would round to 1,000 moves up a unit
  while (value >= 999.5 && unitIndex < units.length - 1) {
    value /= 1000
    unitIndex++
  }
  const maximumFractionDigits = unitIndex === 0 ? 0 : unitIndex === 1 ? 1 : 2
  const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(value)
  return `${formatted} ${units[unitIndex]}`
}

/**
 * The up/down chevron pair macOS draws on a pop-up button, matching the
 * toolbar's syntax picker (Toolbar.tsx) at status-bar scale.
 */
function PickerChevrons() {
  return (
    <svg className={styles.pickerChevrons} width="7" height="10" viewBox="0 0 9 13" aria-hidden="true">
      <path
        d="M2 4.5L4.5 2L7 4.5M2 8.5L4.5 11L7 8.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

export function StatusBar({ counts = null, meta = null, onEncodingClick, onLineEndingClick }: StatusBarProps) {
  const settings = useSettingsStore((s) => s.settings)

  // display order follows CotEditor's CountType.allCases
  const items: [string, string][] = []
  if (settings.showStatusBarLines) items.push(['Lines', counts ? formatCount(counts.lines) : ''])
  if (settings.showStatusBarChars) items.push(['Characters', counts ? formatCount(counts.chars) : ''])
  if (settings.showStatusBarWords) items.push(['Words', counts ? formatCount(counts.words) : ''])
  if (settings.showStatusBarLocation) items.push(['Location', formatPosition(counts?.location)])
  if (settings.showStatusBarLine) items.push(['Line', formatPosition(counts?.line)])
  if (settings.showStatusBarColumn) items.push(['Column', formatPosition(counts?.column)])

  return (
    <div className={styles.statusBar} data-testid="status-bar">
      <div className={styles.counts}>
        {items.map(([label, value]) => (
          <span key={label} className={styles.count}>
            <span className={styles.countLabel}>{label}: </span>
            <span className={styles.countValue}>{value}</span>
          </span>
        ))}
      </div>
      <div className={styles.fileInfo}>
        <span className={styles.fileSize} title="File size">
          {meta?.fileSize != null ? formatByteCount(meta.fileSize) : '–'}
        </span>
        <span className={styles.divider} />
        <button
          className={styles.picker}
          disabled={!meta || !onEncodingClick}
          onClick={(e) => onEncodingClick?.(e.currentTarget.getBoundingClientRect())}
          title="Text Encoding"
        >
          <span className={styles.pickerLabel}>
            {meta ? (ENCODING_DISPLAY_NAMES[meta.encoding] ?? meta.encoding.toUpperCase()) : '–'}
          </span>
          <PickerChevrons />
        </button>
        <span className={styles.divider} />
        <button
          className={styles.picker}
          data-testid="statusbar-line-ending"
          disabled={!meta || !onLineEndingClick}
          onClick={(e) => onLineEndingClick?.(e.currentTarget.getBoundingClientRect())}
          title="Line Endings"
        >
          <span className={styles.pickerLabel}>{meta ? LINE_ENDING_LABELS[meta.lineEnding] : '–'}</span>
          <PickerChevrons />
        </button>
      </div>
    </div>
  )
}
