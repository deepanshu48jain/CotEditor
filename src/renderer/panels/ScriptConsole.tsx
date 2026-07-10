import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import styles from './ScriptConsole.module.css'

/**
 * The script console (Swift: ConsolePanelController), adapted as a bottom
 * strip in the document window: each script run appends a timestamped entry
 * with its stdout/stderr; errors surface the launch failure. Window > Console
 * toggles visibility, and a run with output opens it automatically.
 */

export interface ConsoleEntry {
  id: number
  timestamp: number
  /** script menu title */
  title: string
  stdout: string
  stderr: string
  error: string | null
  exitCode: number | null
}

interface ConsoleStore {
  visible: boolean
  entries: ConsoleEntry[]
  toggle: () => void
  setVisible: (visible: boolean) => void
  append: (entry: Omit<ConsoleEntry, 'id' | 'timestamp'>) => void
  clear: () => void
}

let nextEntryId = 1

export const useConsoleStore = create<ConsoleStore>((set) => ({
  visible: false,
  entries: [],
  toggle: () => set((s) => ({ visible: !s.visible })),
  setVisible: (visible) => set({ visible }),
  append: (entry) =>
    set((s) => ({
      entries: [
        ...s.entries.slice(-199), // keep the last 200 runs
        { ...entry, id: nextEntryId++, timestamp: Date.now() },
      ],
    })),
  clear: () => set({ entries: [] }),
}))

export function ScriptConsole() {
  const visible = useConsoleStore((s) => s.visible)
  const entries = useConsoleStore((s) => s.entries)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [entries, visible])

  if (!visible) return null

  return (
    <div className={styles.console} role="log" aria-label="Console">
      <div className={styles.header}>
        <span className={styles.title}>Console</span>
        <button type="button" onClick={() => useConsoleStore.getState().clear()}>
          Clear
        </button>
        <button
          type="button"
          aria-label="Close Console"
          onClick={() => useConsoleStore.getState().setVisible(false)}
        >
          ✕
        </button>
      </div>
      <div ref={scrollRef} className={styles.body}>
        {entries.length === 0 ? (
          <p className={styles.empty}>Script output appears here.</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className={styles.entry}>
              <div className={styles.entryHead}>
                <span className={styles.entryTitle}>{entry.title}</span>
                <span className={styles.entryTime}>
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </span>
                {entry.exitCode !== null && entry.exitCode !== 0 ? (
                  <span className={styles.entryExit}>exit {entry.exitCode}</span>
                ) : null}
              </div>
              {entry.error ? <pre className={styles.err}>{entry.error}</pre> : null}
              {entry.stdout ? <pre className={styles.out}>{entry.stdout}</pre> : null}
              {entry.stderr ? <pre className={styles.err}>{entry.stderr}</pre> : null}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
