import { useEffect, useMemo, useRef, useState } from 'react'
import { ALL_COMMAND_IDS } from '@renderer/commands/commandIds'
import { COMMAND_TITLES } from '@renderer/commands/commandTitles'
import { effectiveAccelerator } from '@renderer/commands/keymap'
import {
  executeCommand,
  isCommandEnabled,
  isCommandVisible,
  registeredCommandIds,
} from '@renderer/commands/registry'
import styles from './QuickActions.module.css'

interface QuickActionsProps {
  open: boolean
  onClose: () => void
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

export function QuickActions({ open, onClose }: QuickActionsProps) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const entries = useMemo(() => {
    const registered = new Set(registeredCommandIds())
    const needle = normalize(query)
    // isCommandVisible mirrors what the menu bar would draw: without it the
    // autosave-dependent twins (Revert to Saved / Revert To ▸, Duplicate /
    // Save As…) would both be offered here.
    return ALL_COMMAND_IDS.filter(
      (id) => registered.has(id) && isCommandVisible(id) && isCommandEnabled(id),
    )
      .map((id) => ({
        id,
        title: COMMAND_TITLES[id] ?? id,
        accelerator: effectiveAccelerator(id),
      }))
      .filter((entry) => {
        if (needle === '') return true
        return normalize(`${entry.title} ${entry.id}`).includes(needle)
      })
      .slice(0, 80)
  }, [query, open])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelected(0)
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }, [open])

  useEffect(() => {
    if (selected >= entries.length) setSelected(Math.max(0, entries.length - 1))
  }, [entries.length, selected])

  if (!open) return null

  const runSelected = () => {
    const entry = entries[selected]
    if (!entry) return
    onClose()
    executeCommand(entry.id)
  }

  return (
    <div className={styles.backdrop} role="presentation" onMouseDown={onClose}>
      <div
        className={styles.palette}
        role="dialog"
        aria-modal="true"
        aria-label="Quick Actions"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className={styles.search}
          value={query}
          placeholder="Quick Actions"
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onClose()
            } else if (event.key === 'ArrowDown') {
              event.preventDefault()
              setSelected((index) => Math.min(entries.length - 1, index + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setSelected((index) => Math.max(0, index - 1))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              runSelected()
            }
          }}
        />
        <div className={styles.list} role="listbox">
          {entries.length === 0 ? (
            <div className={styles.empty}>No matching commands</div>
          ) : (
            entries.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                className={index === selected ? `${styles.row} ${styles.rowActive}` : styles.row}
                role="option"
                aria-selected={index === selected}
                onMouseEnter={() => setSelected(index)}
                onClick={() => {
                  onClose()
                  executeCommand(entry.id)
                }}
              >
                <span className={styles.title}>{entry.title}</span>
                {entry.accelerator ? <span className={styles.accelerator}>{entry.accelerator}</span> : null}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
