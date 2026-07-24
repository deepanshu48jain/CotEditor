import { useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type {
  FileScope,
  FileScopeCondition,
  FileScopePredicate,
  FileScopeSubject,
} from '@shared/find/fileScope'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import styles from './FileScopeEditor.module.css'

/**
 * File Scope editor (Folder Find > Edit Scopes…): a modal for maintaining the
 * named `fileScopes` used to narrow a folder search. Follows the GoToLineDialog
 * portal/backdrop pattern; edits are written straight through to the
 * `fileScopes` setting so they persist immediately.
 */

const SUBJECTS: { value: FileScopeSubject; label: string }[] = [
  { value: 'fileName', label: 'File name' },
  { value: 'extension', label: 'Extension' },
  { value: 'path', label: 'Path' },
]

const PREDICATES: { value: FileScopePredicate; label: string }[] = [
  { value: 'is', label: 'is' },
  { value: 'isNot', label: 'is not' },
  { value: 'contains', label: 'contains' },
  { value: 'beginsWith', label: 'begins with' },
  { value: 'endsWith', label: 'ends with' },
  { value: 'matchesRegex', label: 'matches regex' },
]

function uniqueName(scopes: FileScope[], base: string): string {
  if (!scopes.some((s) => s.name === base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`
    if (!scopes.some((s) => s.name === candidate)) return candidate
  }
}

export function FileScopeEditor({ onClose }: { onClose: () => void }) {
  const scopes = useSettingsStore((s) => s.settings.fileScopes)
  const [selected, setSelected] = useState(0)

  const commit = (next: FileScope[]) => setSetting('fileScopes', next)

  const index = Math.min(selected, scopes.length - 1)
  const scope: FileScope | undefined = scopes[index]

  const addScope = () => {
    const next = [
      ...scopes,
      { name: uniqueName(scopes, 'New Scope'), matchAll: true, conditions: [] } as FileScope,
    ]
    commit(next)
    setSelected(next.length - 1)
  }

  const deleteScope = (i: number) => {
    commit(scopes.filter((_, k) => k !== i))
    if (i <= index) setSelected(Math.max(0, index - 1))
  }

  const patchScope = (i: number, patch: Partial<FileScope>) => {
    commit(scopes.map((s, k) => (k === i ? { ...s, ...patch } : s)))
  }

  const patchConditions = (conditions: FileScopeCondition[]) => {
    patchScope(index, { conditions })
  }

  const addCondition = () => {
    if (!scope) return
    patchConditions([
      ...scope.conditions,
      { subject: 'fileName', predicate: 'contains', value: '' },
    ])
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    }
  }

  return createPortal(
    <div
      className={styles.backdrop}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal
        aria-label="File Scopes"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>File Scopes</p>
        <div className={styles.body}>
          <div className={styles.list}>
            <div className={styles.listScroll}>
              {scopes.map((s, i) => (
                <div
                  key={i}
                  className={
                    i === index ? `${styles.listItem} ${styles.listItemSelected}` : styles.listItem
                  }
                  onPointerDown={() => setSelected(i)}
                >
                  <input
                    className={styles.nameInput}
                    value={s.name}
                    aria-label="Scope name"
                    spellCheck={false}
                    onFocus={() => setSelected(i)}
                    onChange={(e) => patchScope(i, { name: e.target.value })}
                  />
                  <button
                    type="button"
                    className={styles.rowDelete}
                    title="Delete scope"
                    aria-label="Delete scope"
                    onClick={() => deleteScope(i)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <div className={styles.listFooter}>
              <button
                type="button"
                className={styles.stepButton}
                title="Add scope"
                aria-label="Add scope"
                onClick={addScope}
              >
                +
              </button>
              <button
                type="button"
                className={styles.stepButton}
                title="Remove scope"
                aria-label="Remove scope"
                disabled={!scope}
                onClick={() => scope && deleteScope(index)}
              >
                −
              </button>
            </div>
          </div>

          <div className={styles.detail}>
            {scope ? (
              <>
                <div className={styles.matchRow}>
                  <label className={styles.radioLabel}>
                    <input
                      type="radio"
                      name="cot-scope-match"
                      checked={scope.matchAll}
                      onChange={() => patchScope(index, { matchAll: true })}
                    />
                    Match all of the following conditions
                  </label>
                  <label className={styles.radioLabel}>
                    <input
                      type="radio"
                      name="cot-scope-match"
                      checked={!scope.matchAll}
                      onChange={() => patchScope(index, { matchAll: false })}
                    />
                    any
                  </label>
                </div>

                <div className={styles.conditions}>
                  {scope.conditions.map((cond, ci) => (
                    <div key={ci} className={styles.conditionRow}>
                      <select
                        className={styles.select}
                        aria-label="Subject"
                        value={cond.subject}
                        onChange={(e) =>
                          patchConditions(
                            scope.conditions.map((c, k) =>
                              k === ci ? { ...c, subject: e.target.value as FileScopeSubject } : c,
                            ),
                          )
                        }
                      >
                        {SUBJECTS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <select
                        className={styles.select}
                        aria-label="Predicate"
                        value={cond.predicate}
                        onChange={(e) =>
                          patchConditions(
                            scope.conditions.map((c, k) =>
                              k === ci
                                ? { ...c, predicate: e.target.value as FileScopePredicate }
                                : c,
                            ),
                          )
                        }
                      >
                        {PREDICATES.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <input
                        className={styles.valueInput}
                        aria-label="Value"
                        spellCheck={false}
                        value={cond.value}
                        onChange={(e) =>
                          patchConditions(
                            scope.conditions.map((c, k) =>
                              k === ci ? { ...c, value: e.target.value } : c,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        className={styles.condButton}
                        title="Remove condition"
                        aria-label="Remove condition"
                        onClick={() =>
                          patchConditions(scope.conditions.filter((_, k) => k !== ci))
                        }
                      >
                        −
                      </button>
                      <button
                        type="button"
                        className={styles.condButton}
                        title="Add condition"
                        aria-label="Add condition"
                        onClick={addCondition}
                      >
                        +
                      </button>
                    </div>
                  ))}
                  {scope.conditions.length === 0 ? (
                    <button
                      type="button"
                      className={styles.push}
                      onClick={addCondition}
                    >
                      Add Condition
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <p className={styles.empty}>No scopes. Click + to add one.</p>
            )}
          </div>
        </div>

        <div className={styles.buttons}>
          <button type="button" className={styles.primary} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
