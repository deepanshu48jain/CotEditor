import { useMemo, useState } from 'react'
import { ALL_COMMAND_IDS } from '@renderer/commands/commandIds'
import { COMMAND_TITLES } from '@renderer/commands/commandTitles'
import { COMMAND_ACCELERATORS } from '@renderer/commands/menuSpec'
import { acceleratorFromEvent, normalizeAccelerator } from '@renderer/commands/keymap'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import styles from './KeyBindingsEditorPane.module.css'

/**
 * The key-bindings editor (Swift: KeyBindingsSettingsView): every menu command
 * with a shortcut recorder. Overrides persist in the `keyBindings` setting
 * (commandId -> accelerator, '' = removed); modified rows carry a Restore
 * control, and duplicate shortcuts are flagged inline before being accepted.
 */

/** shortcuts Windows or the shell reserve; recording them would be a trap */
const RESERVED = new Set(['Ctrl+Alt+Delete', 'Alt+F4', 'Alt+Tab', 'Ctrl+Escape'])

export function KeyBindingsEditorPane() {
  const overrides = useSettingsStore((s) => s.settings.keyBindings)
  const [filter, setFilter] = useState('')
  const [recording, setRecording] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)

  const rows = useMemo(() => {
    const needle = filter.toLowerCase().trim()
    return ALL_COMMAND_IDS.map((id) => {
      const fallback = COMMAND_ACCELERATORS[id]
      const override = overrides[id]
      const effective = override !== undefined ? (override === '' ? undefined : override) : fallback
      return {
        id,
        title: COMMAND_TITLES[id] ?? id,
        effective,
        modified: override !== undefined && override !== (fallback ?? ''),
      }
    })
      .filter((row) => needle === '' || row.title.toLowerCase().includes(needle))
      .sort((a, b) => a.title.localeCompare(b.title))
  }, [overrides, filter])

  /** the command currently owning `accel`, ignoring `exceptId` */
  const ownerOf = (accel: string, exceptId: string): string | null => {
    const normalized = normalizeAccelerator(accel)
    for (const id of ALL_COMMAND_IDS) {
      if (id === exceptId) continue
      const override = overrides[id]
      const effective =
        override !== undefined ? (override === '' ? undefined : override) : COMMAND_ACCELERATORS[id]
      if (effective !== undefined && normalizeAccelerator(effective) === normalized) return id
    }
    return null
  }

  const record = (commandId: string, event: React.KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') {
      setRecording(null)
      setConflict(null)
      return
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      applyOverride(commandId, '') // remove the shortcut
      setRecording(null)
      setConflict(null)
      return
    }
    const accel = acceleratorFromEvent(event.nativeEvent)
    if (accel === null) return
    // require a modifier (or F-key), same rule the keymap enforces
    const isFKey = /^F([1-9]|1[0-2])$/.test(event.code)
    if (!event.ctrlKey && !event.altKey && !isFKey) {
      setConflict('Shortcuts need Ctrl or Alt (or an F-key).')
      return
    }
    if (RESERVED.has(normalizeAccelerator(accel))) {
      setConflict(`${accel} is reserved by Windows.`)
      return
    }
    const owner = ownerOf(accel, commandId)
    if (owner !== null) {
      setConflict(`${accel} is already used by “${COMMAND_TITLES[owner] ?? owner}”.`)
      return
    }
    applyOverride(commandId, accel)
    setRecording(null)
    setConflict(null)
  }

  const applyOverride = (commandId: string, accel: string) => {
    const fallback = COMMAND_ACCELERATORS[commandId]
    const next = { ...overrides }
    if ((fallback === undefined && accel === '') || accel === fallback) {
      delete next[commandId] // back to default: drop the override
    } else {
      next[commandId] = accel
    }
    setSetting('keyBindings', next)
  }

  const restore = (commandId: string) => {
    const next = { ...overrides }
    delete next[commandId]
    setSetting('keyBindings', next)
  }

  return (
    <div className={styles.pane}>
      <div className={styles.toolbarRow}>
        <input
          type="search"
          className={styles.filter}
          placeholder="Filter commands"
          aria-label="Filter commands"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button
          type="button"
          disabled={Object.keys(overrides).length === 0}
          onClick={() => setSetting('keyBindings', {})}
        >
          Restore Defaults
        </button>
      </div>
      {conflict ? (
        <p className={styles.conflict} role="alert">
          {conflict}
        </p>
      ) : null}
      <div className={styles.table} role="table" aria-label="Key Bindings">
        {rows.map((row) => (
          <div key={row.id} className={styles.row} role="row">
            <span className={styles.title}>{row.title}</span>
            {recording === row.id ? (
              <input
                autoFocus
                className={styles.recorder}
                value=""
                placeholder="Type shortcut…"
                aria-label={`Shortcut for ${row.title}`}
                onKeyDown={(e) => record(row.id, e)}
                onBlur={() => {
                  setRecording(null)
                  setConflict(null)
                }}
                readOnly
              />
            ) : (
              <button
                type="button"
                className={row.modified ? `${styles.shortcut} ${styles.shortcutModified}` : styles.shortcut}
                title="Click to record a new shortcut"
                onClick={() => {
                  setRecording(row.id)
                  setConflict(null)
                }}
              >
                {row.effective ?? '—'}
              </button>
            )}
            {row.modified ? (
              <button
                type="button"
                className={styles.restore}
                title="Restore default"
                aria-label={`Restore default for ${row.title}`}
                onClick={() => restore(row.id)}
              >
                ↺
              </button>
            ) : (
              <span className={styles.restorePlaceholder} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
