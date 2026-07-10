import { useEffect, useState } from 'react'
import { Invoke } from '@shared/ipc/channels'
import type { FileDropItem, SnippetItem } from '@shared/settings/types'
import { acceleratorFromEvent } from '@renderer/commands/keymap'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import styles from './SnippetsEditorPane.module.css'

/**
 * Structured editors for the Snippets and File Drop settings (Swift:
 * SnippetsSettingsView's two tabs), replacing the raw JSON fields: a row per
 * snippet/rule with a detail editor for the insertion format underneath.
 */

function useSyntaxNames(): string[] {
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    void cotInvoke(Invoke.syntaxList).then((list) => setNames(list as string[]))
  }, [])
  return names
}

export function SnippetsEditorPane() {
  const snippets = useSettingsStore((s) => s.settings.snippets)
  const [selected, setSelected] = useState(0)
  const syntaxNames = useSyntaxNames()
  const current = snippets[selected] ?? null

  const update = (index: number, patch: Partial<SnippetItem>) => {
    const next = snippets.map((item, i) => (i === index ? { ...item, ...patch } : item))
    setSetting('snippets', next)
  }

  return (
    <div className={styles.editor}>
      <div className={styles.tableWrap}>
        <div className={styles.table} role="table" aria-label="Snippets">
          <div className={styles.headRow} role="row">
            <span>Name</span>
            <span>Syntax</span>
            <span>Shortcut</span>
          </div>
          {snippets.map((snippet, index) => (
            <div
              key={index}
              role="row"
              className={index === selected ? `${styles.row} ${styles.rowSelected}` : styles.row}
              onClick={() => setSelected(index)}
            >
              <span>{snippet.name || '(untitled)'}</span>
              <span>{snippet.scope || 'All'}</span>
              <span className={styles.shortcutCell}>{snippet.shortcut ?? ''}</span>
            </div>
          ))}
        </div>
        <div className={styles.tableActions}>
          <button
            type="button"
            aria-label="Add Snippet"
            onClick={() => {
              setSetting('snippets', [
                ...snippets,
                { name: 'New Snippet', format: '' } satisfies SnippetItem,
              ])
              setSelected(snippets.length)
            }}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Remove Snippet"
            disabled={current === null}
            onClick={() => {
              setSetting(
                'snippets',
                snippets.filter((_, i) => i !== selected),
              )
              setSelected((i) => Math.max(0, i - 1))
            }}
          >
            −
          </button>
        </div>
      </div>

      {current ? (
        <div className={styles.detail}>
          <label className={styles.fieldRow}>
            <span>Name</span>
            <input
              value={current.name}
              onChange={(e) => update(selected, { name: e.target.value })}
            />
          </label>
          <label className={styles.fieldRow}>
            <span>Syntax</span>
            <select
              value={current.scope ?? ''}
              onChange={(e) => update(selected, { scope: e.target.value || undefined })}
            >
              <option value="">All</option>
              {syntaxNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.fieldRow}>
            <span>Shortcut</span>
            <input
              placeholder="Click and type shortcut…"
              value={current.shortcut ?? ''}
              readOnly
              onKeyDown={(e) => {
                if (e.key === 'Backspace' || e.key === 'Delete') {
                  update(selected, { shortcut: undefined })
                  return
                }
                if (!e.ctrlKey && !e.altKey) return
                const accel = acceleratorFromEvent(e.nativeEvent)
                if (accel) {
                  e.preventDefault()
                  update(selected, { shortcut: accel })
                }
              }}
            />
          </label>
          <label className={styles.formatField}>
            <span>
              Insertion format — <code>{'<<<CURSOR>>>'}</code> marks the caret,{' '}
              <code>{'<<<SELECTION>>>'}</code> wraps the selection
            </span>
            <textarea
              rows={6}
              value={current.format}
              onChange={(e) => update(selected, { format: e.target.value })}
            />
          </label>
        </div>
      ) : (
        <p className={styles.hint}>Add a snippet with the + button.</p>
      )}
    </div>
  )
}

const FILE_DROP_VARIABLES =
  '<<<FILENAME>>> <<<FILENAME-NOSUFFIX>>> <<<FILEEXTENSION>>> <<<RELATIVE-PATH>>> <<<ABSOLUTE-PATH>>> <<<DIRECTORY>>> <<<IMAGEWIDTH>>> <<<IMAGEHEIGHT>>>'

export function FileDropEditorPane() {
  const items = useSettingsStore((s) => s.settings.fileDropArray)
  const [selected, setSelected] = useState(0)
  const syntaxNames = useSyntaxNames()
  const current = items[selected] ?? null

  const update = (index: number, patch: Partial<FileDropItem>) => {
    const next = items.map((item, i) => (i === index ? { ...item, ...patch } : item))
    setSetting('fileDropArray', next)
  }

  return (
    <div className={styles.editor}>
      <div className={styles.tableWrap}>
        <div className={styles.table} role="table" aria-label="File Drop Rules">
          <div className={styles.headRow} role="row">
            <span>Extensions</span>
            <span>Syntax</span>
            <span />
          </div>
          {items.map((item, index) => (
            <div
              key={index}
              role="row"
              className={index === selected ? `${styles.row} ${styles.rowSelected}` : styles.row}
              onClick={() => setSelected(index)}
            >
              <span>{item.extensions?.join(', ') || 'All files'}</span>
              <span>{item.scope || 'All'}</span>
              <span />
            </div>
          ))}
        </div>
        <div className={styles.tableActions}>
          <button
            type="button"
            aria-label="Add Rule"
            onClick={() => {
              setSetting('fileDropArray', [...items, { format: '' } satisfies FileDropItem])
              setSelected(items.length)
            }}
          >
            +
          </button>
          <button
            type="button"
            aria-label="Remove Rule"
            disabled={current === null}
            onClick={() => {
              setSetting(
                'fileDropArray',
                items.filter((_, i) => i !== selected),
              )
              setSelected((i) => Math.max(0, i - 1))
            }}
          >
            −
          </button>
        </div>
      </div>

      {current ? (
        <div className={styles.detail}>
          <label className={styles.fieldRow}>
            <span>Extensions</span>
            <input
              placeholder="png, jpg, gif (empty = all)"
              value={current.extensions?.join(', ') ?? ''}
              onChange={(e) => {
                const list = e.target.value
                  .split(',')
                  .map((part) => part.trim().replace(/^\./, ''))
                  .filter((part) => part.length > 0)
                update(selected, { extensions: list.length > 0 ? list : undefined })
              }}
            />
          </label>
          <label className={styles.fieldRow}>
            <span>Syntax</span>
            <select
              value={current.scope ?? ''}
              onChange={(e) => update(selected, { scope: e.target.value || undefined })}
            >
              <option value="">All</option>
              {syntaxNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.formatField}>
            <span>Insertion format — variables: {FILE_DROP_VARIABLES}</span>
            <textarea
              rows={6}
              value={current.format}
              onChange={(e) => update(selected, { format: e.target.value })}
            />
          </label>
        </div>
      ) : (
        <p className={styles.hint}>Add a rule with the + button.</p>
      )}
    </div>
  )
}
