import styles from './StatusBar.module.css'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'

/**
 * Bottom status bar: toggleable editor counts on the left, file size +
 * encoding/line-ending pickers on the right. Live values wire up in Phase 2.
 */
export function StatusBar() {
  const settings = useSettingsStore((s) => s.settings)

  const counts: [string, string][] = []
  if (settings.showStatusBarLines) counts.push(['Lines', '1'])
  if (settings.showStatusBarChars) counts.push(['Characters', '0'])
  if (settings.showStatusBarWords) counts.push(['Words', '0'])
  if (settings.showStatusBarLocation) counts.push(['Location', '0'])
  if (settings.showStatusBarLine) counts.push(['Line', '1'])
  if (settings.showStatusBarColumn) counts.push(['Column', '1'])

  return (
    <div className={styles.statusBar} data-testid="status-bar">
      <div className={styles.counts}>
        {counts.map(([label, value]) => (
          <span key={label} className={styles.count}>
            <span className={styles.countLabel}>{label}: </span>
            {value}
          </span>
        ))}
      </div>
      <div className={styles.fileInfo}>
        <span className={styles.fileSize}>–</span>
        <span className={styles.divider} />
        <button className={styles.picker} disabled>
          UTF-8
        </button>
        <span className={styles.divider} />
        <button className={styles.picker} disabled>
          LF
        </button>
      </div>
    </div>
  )
}
