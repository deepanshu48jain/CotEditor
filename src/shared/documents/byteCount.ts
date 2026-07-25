/**
 * File sizes the way macOS prints them (`ByteCountFormatter` / SwiftUI's
 * `.byteCount(style: .file)`), which is what upstream uses for the large-file
 * open alert and the preview pane's metadata card: decimal units, at most one
 * decimal place, and no trailing `.0`.
 *
 * Kept in `shared` so the main process and the renderer print the same number
 * for the same file.
 */

const UNITS = ['KB', 'MB', 'GB', 'TB', 'PB'] as const

export function formatByteCount(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1000) {
    const whole = Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0))
    return `${whole} ${whole === 1 ? 'byte' : 'bytes'}`
  }
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  return `${String(Number(value.toFixed(1)))} ${UNITS[unit]}`
}
