import { useEffect, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import type {
  FileScope,
  FileScopeCondition,
  FileScopePredicate,
  FileScopeSubject,
} from '@shared/find/fileScope'
import { setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import styles from './FileScopeEditor.module.css'
import {
  deleteScope,
  duplicateScope,
  emptyScope,
  resolveSelectedScope,
  saveScope,
  sortedScopeNames,
  uniqueScopeName,
} from './folderFindModel'

/**
 * Saved file scopes (Swift: `FolderFindSavedScopesView` plus the
 * `FolderFindFileScopeView` sheet it presents). A named scope narrows a folder
 * search; the list on the left manages the names, the detail on the right edits
 * the selected scope's conditions.
 *
 * Storage is the `folderFindSavedScopes` record, keyed by scope name, exactly
 * as upstream keys its `[String: FileScope]` defaults dictionary — so a rename
 * moves the key, and every edit is written straight through and persists
 * immediately. The list's context menu carries upstream's Duplicate / Delete
 * (plus Rename, which upstream reaches by opening the edit sheet).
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

interface FileScopeEditorProps {
  /**
   * The scope to open on. `null` means "Save as Named Scope…": a fresh scope is
   * created under a unique name and selected.
   */
  initialName?: string | null
  onClose: () => void
}

export function FileScopeEditor({ initialName = null, onClose }: FileScopeEditorProps) {
  const savedScopes = useSettingsStore((s) => s.settings.folderFindSavedScopes)
  const selectedSetting = useSettingsStore((s) => s.settings.folderFindSelectedScope)
  const names = sortedScopeNames(savedScopes)
  const { openMenu } = useMenuHost()
  const [selected, setSelected] = useState<string | null>(initialName)

  // "Save as Named Scope…" starts with a brand-new, empty, uniquely named scope
  useEffect(() => {
    if (initialName !== null) return
    const scopes = useSettingsStore.getState().settings.folderFindSavedScopes
    const name = uniqueScopeName(scopes, 'New Scope')
    setSetting('folderFindSavedScopes', saveScope(scopes, name, emptyScope(name)))
    setSetting('folderFindSelectedScope', name)
    setSelected(name)
  }, [initialName])

  /** the row actually shown, after deletions/renames move things around */
  const current = selected !== null && names.includes(selected) ? selected : (names[0] ?? null)
  const scope: FileScope | undefined = current !== null ? savedScopes[current] : undefined

  const commit = (scopes: Record<string, FileScope>, selection?: string | null) => {
    setSetting('folderFindSavedScopes', scopes)
    if (selection !== undefined) setSetting('folderFindSelectedScope', selection)
  }

  const addScope = () => {
    const name = uniqueScopeName(savedScopes, 'New Scope')
    commit(saveScope(savedScopes, name, emptyScope(name)), name)
    setSelected(name)
  }

  const removeScope = (name: string) => {
    const stillSelected = resolveSelectedScope(deleteScope(savedScopes, name), selectedSetting)
    commit(deleteScope(savedScopes, name), stillSelected)
    if (selected === name) setSelected(null)
  }

  const duplicate = (name: string) => {
    const result = duplicateScope(savedScopes, name)
    if (!result) return
    commit(result.scopes, result.name)
    setSelected(result.name)
  }

  /** rename moves the record key; the live selection follows it */
  const rename = (name: string, newName: string) => {
    const target = savedScopes[name]
    if (!target || newName === name) return
    const safeName = newName.trim().length > 0 ? newName : name
    commit(
      saveScope(savedScopes, safeName, target, name),
      selectedSetting === name ? safeName : undefined,
    )
    setSelected(safeName)
  }

  const patchScope = (patch: Partial<FileScope>) => {
    if (current === null || !scope) return
    commit(saveScope(savedScopes, current, { ...scope, ...patch }))
  }

  const patchConditions = (conditions: FileScopeCondition[]) => patchScope({ conditions })

  const addCondition = () => {
    if (!scope) return
    patchConditions([
      ...scope.conditions,
      { subject: 'fileName', predicate: 'contains', value: '' },
    ])
  }

  const onRowContextMenu = (event: ReactMouseEvent, name: string) => {
    event.preventDefault()
    event.stopPropagation()
    setSelected(name)
    openMenu({
      entries: [
        {
          kind: 'item',
          id: 'scope:duplicate',
          title: 'Duplicate',
          enabled: true,
          onSelect: () => duplicate(name),
        },
        {
          kind: 'item',
          id: 'scope:use',
          title: 'Use for Search',
          enabled: true,
          state: selectedSetting === name ? 'on' : 'off',
          onSelect: () =>
            setSetting('folderFindSelectedScope', selectedSetting === name ? null : name),
        },
        { kind: 'separator' },
        {
          kind: 'item',
          id: 'scope:delete',
          title: 'Delete',
          enabled: true,
          onSelect: () => removeScope(name),
        },
      ],
      anchorRect: { x: event.clientX, y: event.clientY, width: 0, height: 0 },
      placement: 'below',
    })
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
        aria-label="Saved File Scopes"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>Saved File Scopes</p>
        <div className={styles.body}>
          <div className={styles.list}>
            <div className={styles.listScroll} role="listbox" aria-label="Saved scopes">
              {names.map((name) => (
                <div
                  key={name}
                  role="option"
                  aria-selected={name === current}
                  className={
                    name === current
                      ? `${styles.listItem} ${styles.listItemSelected}`
                      : styles.listItem
                  }
                  onPointerDown={() => setSelected(name)}
                  onContextMenu={(event) => onRowContextMenu(event, name)}
                >
                  <ScopeNameField
                    name={name}
                    inUse={selectedSetting === name}
                    onFocus={() => setSelected(name)}
                    onCommit={(newName) => rename(name, newName)}
                  />
                  <button
                    type="button"
                    className={styles.rowDelete}
                    title="Delete scope"
                    aria-label="Delete scope"
                    onClick={() => removeScope(name)}
                  >
                    ✕
                  </button>
                </div>
              ))}
              {names.length === 0 ? (
                <p className={styles.empty}>No saved scopes.</p>
              ) : null}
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
                disabled={current === null}
                onClick={() => current !== null && removeScope(current)}
              >
                −
              </button>
              <button
                type="button"
                className={styles.stepButton}
                title="Duplicate scope"
                aria-label="Duplicate scope"
                disabled={current === null}
                onClick={() => current !== null && duplicate(current)}
              >
                ⧉
              </button>
            </div>
          </div>

          <div className={styles.detail}>
            {scope && current !== null ? (
              <>
                <div className={styles.matchRow}>
                  <label className={styles.radioLabel}>
                    <input
                      type="radio"
                      name="cot-scope-match"
                      checked={scope.matchAll}
                      onChange={() => patchScope({ matchAll: true })}
                    />
                    Match all of the following conditions
                  </label>
                  <label className={styles.radioLabel}>
                    <input
                      type="radio"
                      name="cot-scope-match"
                      checked={!scope.matchAll}
                      onChange={() => patchScope({ matchAll: false })}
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
                    <button type="button" className={styles.push} onClick={addCondition}>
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
          <button
            type="button"
            className={styles.push}
            disabled={current === null}
            onClick={() => setSetting('folderFindSelectedScope', current)}
          >
            Use for Search
          </button>
          <button type="button" className={styles.primary} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * The name field. Renaming moves the record key, so the edit is buffered
 * locally and committed on blur/Enter — writing on every keystroke would
 * re-key the record (and lose focus) after each character.
 */
function ScopeNameField({
  name,
  inUse,
  onFocus,
  onCommit,
}: {
  name: string
  inUse: boolean
  onFocus: () => void
  onCommit: (newName: string) => void
}) {
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])

  return (
    <input
      className={styles.nameInput}
      value={value}
      aria-label="Scope name"
      title={inUse ? 'Used for the next search' : undefined}
      spellCheck={false}
      onFocus={onFocus}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onCommit(value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') onCommit(value)
        if (e.key === 'Escape') setValue(name)
      }}
    />
  )
}
