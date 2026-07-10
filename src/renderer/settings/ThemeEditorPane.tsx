import { useCallback, useEffect, useRef, useState } from 'react'
import { Invoke, Push } from '@shared/ipc/channels'
import type { ThemeListItem, UserDataCreateResult, UserDataWriteResult } from '@shared/ipc/channels'
import { SYNTAX_TERM_TYPES } from '@shared/theme/model'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import styles from './ThemeEditorPane.module.css'

/**
 * The theme list + editor (Swift: ThemeListView / ThemeEditorView in the
 * Appearance settings). Bundled themes are read-only ground truth: the first
 * edit writes a user copy ("customized" badge); Restore deletes that copy.
 * User themes can be renamed/deleted outright. Changes save debounced and
 * broadcast so open windows re-apply live.
 */

/** editable color entry keys of the raw .cottheme JSON */
const BASE_KEYS = ['text', 'background', 'invisibles', 'lineHighlight'] as const
const SYSTEM_KEYS = ['selection', 'insertionPoint', 'highlight'] as const

type RawTheme = Record<string, { color?: string; usesSystemSetting?: boolean } | unknown>

const LABELS: Record<string, string> = {
  text: 'Text',
  background: 'Background',
  invisibles: 'Invisibles',
  lineHighlight: 'Current Line',
  selection: 'Selection',
  insertionPoint: 'Insertion Point',
  highlight: 'Highlight',
  keywords: 'Keywords',
  commands: 'Commands',
  types: 'Types',
  attributes: 'Attributes',
  variables: 'Variables',
  values: 'Values',
  numbers: 'Numbers',
  strings: 'Strings',
  characters: 'Characters',
  comments: 'Comments',
}

/** '#rrggbbaa' -> ['#rrggbb', alpha 0..1]; plain '#rrggbb'/'#rgb' -> alpha 1 */
function splitAlpha(color: string): [string, number] {
  const body = color.replace(/^#/, '')
  if (body.length === 8) {
    return [`#${body.slice(0, 6)}`, parseInt(body.slice(6), 16) / 255]
  }
  if (body.length === 4) {
    const [r, g, b, a] = body
    return [`#${r}${r}${g}${g}${b}${b}`, parseInt(a! + a!, 16) / 255]
  }
  if (body.length === 3) {
    const [r, g, b] = body
    return [`#${r}${r}${g}${g}${b}${b}`, 1]
  }
  return [`#${body.slice(0, 6).padEnd(6, '0')}`, 1]
}

function joinAlpha(hex: string, alpha: number): string {
  if (alpha >= 1) return hex
  const byte = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
  return `${hex}${byte.toString(16).padStart(2, '0')}`
}

function entryColor(raw: RawTheme, key: string): string {
  const entry = raw[key]
  if (entry && typeof entry === 'object' && typeof (entry as { color?: unknown }).color === 'string') {
    return (entry as { color: string }).color
  }
  return '#808080'
}

function entryUsesSystem(raw: RawTheme, key: string): boolean {
  const entry = raw[key]
  return Boolean(
    entry && typeof entry === 'object' && (entry as { usesSystemSetting?: unknown }).usesSystemSetting,
  )
}

export function ThemeEditorPane() {
  const [items, setItems] = useState<ThemeListItem[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [raw, setRaw] = useState<RawTheme | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const activeTheme = useSettingsStore((s) => s.settings.theme)
  const saveTimer = useRef<number | null>(null)

  const refreshList = useCallback(async (keepSelection = true) => {
    const list = (await cotInvoke(Invoke.themeListDetailed)) as ThemeListItem[]
    setItems(list)
    setSelected((current) => {
      if (keepSelection && current && list.some((item) => item.name === current)) return current
      return list[0]?.name ?? null
    })
  }, [])

  useEffect(() => {
    void refreshList()
    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    return bridge.on(Push.themesChanged, () => void refreshList())
  }, [refreshList])

  // load the selected theme's raw JSON
  useEffect(() => {
    if (selected === null) {
      setRaw(null)
      return
    }
    let canceled = false
    void cotInvoke(Invoke.themeGet, { name: selected }).then((json) => {
      if (canceled) return
      try {
        setRaw(typeof json === 'string' ? (JSON.parse(json) as RawTheme) : null)
      } catch {
        setRaw(null)
      }
    })
    return () => {
      canceled = true
    }
  }, [selected])

  const scheduleSave = useCallback(
    (next: RawTheme) => {
      if (selected === null) return
      setRaw(next)
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        void (
          cotInvoke(Invoke.themeSave, {
            name: selected,
            json: JSON.stringify(next, null, 2),
          }) as Promise<UserDataWriteResult>
        ).then((result) => setError(result.ok ? null : result.error))
      }, 250)
    },
    [selected],
  )

  const setColor = (key: string, hex: string, alpha: number) => {
    if (!raw) return
    const entry = raw[key]
    const base = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
    scheduleSave({ ...raw, [key]: { ...base, color: joinAlpha(hex, alpha) } })
  }

  const setUsesSystem = (key: string, value: boolean) => {
    if (!raw) return
    const entry = raw[key]
    const base = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}
    scheduleSave({ ...raw, [key]: { ...base, usesSystemSetting: value } })
  }

  const item = items.find((entry) => entry.name === selected)

  const run = async (promise: Promise<unknown>) => {
    const result = (await promise) as UserDataWriteResult | UserDataCreateResult
    if (!result.ok && result.error !== 'canceled') setError(result.error)
    else setError(null)
    return result
  }

  return (
    <div className={styles.editor}>
      <div className={styles.listColumn}>
        <ul className={styles.list} role="listbox" aria-label="Themes">
          {items.map((entry) => (
            <li key={entry.name}>
              <button
                type="button"
                role="option"
                aria-selected={entry.name === selected}
                className={entry.name === selected ? `${styles.listRow} ${styles.listRowSelected}` : styles.listRow}
                onClick={() => {
                  setSelected(entry.name)
                  setRenaming(false)
                }}
              >
                <span className={styles.listName}>{entry.name}</span>
                {entry.name === activeTheme ? <span className={styles.activeDot} title="Active theme" /> : null}
                {entry.origin !== 'bundled' ? (
                  <span className={styles.badge}>{entry.origin === 'customized' ? 'customized' : 'custom'}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.listActions}>
          <button
            type="button"
            title="Duplicate"
            aria-label="Duplicate Theme"
            disabled={selected === null}
            onClick={() => {
              void run(cotInvoke(Invoke.themeDuplicate, { name: selected })).then((result) => {
                if (result.ok && 'name' in result) setSelected(result.name)
              })
            }}
          >
            +
          </button>
          <button
            type="button"
            title={item?.origin === 'customized' ? 'Restore bundled theme' : 'Delete'}
            aria-label={item?.origin === 'customized' ? 'Restore Theme' : 'Delete Theme'}
            disabled={!item || item.origin === 'bundled'}
            onClick={() => void run(cotInvoke(Invoke.themeDelete, { name: selected }))}
          >
            −
          </button>
          <button
            type="button"
            title="Rename"
            aria-label="Rename Theme"
            disabled={!item || item.origin !== 'user'}
            onClick={() => setRenaming(true)}
          >
            ✎
          </button>
          <span className={styles.actionSpacer} />
          <button type="button" onClick={() => void run(cotInvoke(Invoke.themeImportDialog))}>
            Import…
          </button>
          <button
            type="button"
            disabled={selected === null}
            onClick={() => void run(cotInvoke(Invoke.themeExportDialog, { name: selected }))}
          >
            Export…
          </button>
        </div>
      </div>

      <div className={styles.detailColumn}>
        {renaming && item ? (
          <RenameRow
            name={item.name}
            onDone={(newName) => {
              setRenaming(false)
              if (newName !== null && newName !== item.name) {
                void run(cotInvoke(Invoke.themeRename, { name: item.name, newName })).then((result) => {
                  if (result.ok) setSelected(newName)
                })
              }
            }}
          />
        ) : null}
        {raw && item ? (
          <>
            <div className={styles.detailHeader}>
              <button
                type="button"
                className={styles.useButton}
                disabled={item.name === activeTheme}
                onClick={() => setSetting('theme', item.name)}
              >
                {item.name === activeTheme ? 'Active Theme' : 'Use This Theme'}
              </button>
              {item.origin === 'bundled' ? (
                <span className={styles.hint}>Editing creates a customized copy.</span>
              ) : null}
            </div>
            <div className={styles.wellGrid}>
              {BASE_KEYS.map((key) => (
                <ColorRow
                  key={key}
                  label={LABELS[key]!}
                  color={entryColor(raw, key)}
                  withAlpha={key === 'lineHighlight'}
                  onChange={(hex, alpha) => setColor(key, hex, alpha)}
                />
              ))}
              {SYSTEM_KEYS.map((key) => (
                <ColorRow
                  key={key}
                  label={LABELS[key]!}
                  color={entryColor(raw, key)}
                  withAlpha={key === 'highlight' || key === 'selection'}
                  system={entryUsesSystem(raw, key)}
                  onSystemChange={(value) => setUsesSystem(key, value)}
                  onChange={(hex, alpha) => setColor(key, hex, alpha)}
                />
              ))}
            </div>
            <h3 className={styles.groupTitle}>Syntax</h3>
            <div className={styles.wellGrid}>
              {SYNTAX_TERM_TYPES.map((key) => (
                <ColorRow
                  key={key}
                  label={LABELS[key]!}
                  color={entryColor(raw, key)}
                  onChange={(hex, alpha) => setColor(key, hex, alpha)}
                />
              ))}
            </div>
            {error ? <p className={styles.error}>{error}</p> : null}
          </>
        ) : (
          <p className={styles.hint}>Select a theme to edit.</p>
        )}
      </div>
    </div>
  )
}

function ColorRow({
  label,
  color,
  withAlpha = false,
  system,
  onSystemChange,
  onChange,
}: {
  label: string
  color: string
  withAlpha?: boolean
  system?: boolean
  onSystemChange?: (value: boolean) => void
  onChange: (hex: string, alpha: number) => void
}) {
  const [hex, alpha] = splitAlpha(color)
  return (
    <div className={styles.wellRow}>
      <input
        type="color"
        className={styles.well}
        value={hex}
        aria-label={`${label} color`}
        disabled={system === true}
        onChange={(e) => onChange(e.target.value, alpha)}
      />
      <span className={styles.wellLabel}>{label}</span>
      {withAlpha ? (
        <input
          type="range"
          className={styles.alpha}
          min={5}
          max={100}
          value={Math.round(alpha * 100)}
          aria-label={`${label} opacity`}
          disabled={system === true}
          onChange={(e) => onChange(hex, Number(e.target.value) / 100)}
        />
      ) : null}
      {onSystemChange ? (
        <label className={styles.systemToggle}>
          <input
            type="checkbox"
            checked={system === true}
            onChange={(e) => onSystemChange(e.target.checked)}
          />
          System
        </label>
      ) : null}
    </div>
  )
}

function RenameRow({ name, onDone }: { name: string; onDone: (newName: string | null) => void }) {
  const [value, setValue] = useState(name)
  return (
    <div className={styles.renameRow}>
      <input
        autoFocus
        value={value}
        aria-label="Theme name"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onDone(value.trim() || null)
          if (e.key === 'Escape') onDone(null)
        }}
      />
      <button type="button" onClick={() => onDone(value.trim() || null)}>
        Rename
      </button>
      <button type="button" onClick={() => onDone(null)}>
        Cancel
      </button>
    </div>
  )
}
