import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { create } from 'zustand'
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import {
  Invoke,
  type ReplacementsCreateResult,
  type ReplacementsWriteResult,
} from '@shared/ipc/channels'
import {
  applyMultipleReplace,
  emptyReplacement,
  findAllMultipleReplace,
  parseMultipleReplaceImport,
  parseMultipleReplace,
  serializeMultipleReplace,
  serializeMultipleReplaceTsv,
  validateMultipleReplace,
  type MultipleReplaceDefinition,
  type Replacement,
} from '@shared/find/multipleReplace'
import { activeSession } from '@renderer/app/stores/docStore'
import { getActiveView } from '@renderer/editor/activeView'
import { cotInvoke } from '@renderer/app/useWindowState'
import { Popover, type PopoverAnchorRect } from '@renderer/ui/Popover/Popover'
import styles from './MultipleReplacePanel.module.css'

/**
 * The Multiple Replace panel — the port of CotEditor's Multiple Replace window
 * (Text Finder/Multiple Replace/Views). A floating in-window panel: definition
 * list on the left, the selected definition's rule table on the right, and the
 * Highlight / Replace All actions operating on the active document.
 *
 * Edits auto-save (debounced) through the replacements IPC as `.cotrpl` JSON.
 */

// MARK: Store

const HUD_DURATION_MS = 2800

interface MultipleReplacePanelStore {
  open: boolean
  /** saved definition names, mirrored from main for the panel + dynamic menu */
  names: string[]
  /** transient result message ("N replacements in M rules") */
  hud: string | null
  setOpen: (open: boolean) => void
  setNames: (names: string[]) => void
  showHud: (message: string) => void
}

let hudTimer: ReturnType<typeof setTimeout> | null = null

export const useMultipleReplaceStore = create<MultipleReplacePanelStore>((set) => ({
  open: false,
  names: [],
  hud: null,
  setOpen: (open) => set({ open }),
  setNames: (names) => set({ names }),
  showHud: (message) => {
    if (hudTimer !== null) clearTimeout(hudTimer)
    hudTimer = setTimeout(() => set({ hud: null }), HUD_DURATION_MS)
    set({ hud: message })
  },
}))

export function openMultipleReplacePanel(): void {
  useMultipleReplaceStore.getState().setOpen(true)
}

/** Re-fetches the saved definition names from main into the store. */
export async function refreshReplacementNames(): Promise<string[]> {
  const names = (await cotInvoke(Invoke.replacementsList)) as string[]
  useMultipleReplaceStore.getState().setNames(names)
  return names
}

// MARK: Highlighting

/**
 * The find-highlight decoration layer. The find panel's own highlight field is
 * not available yet, so the multiple-replace panel ships its own minimal field
 * and appends it lazily to whichever view it first highlights in; once the
 * find agent's field lands this block can be swapped for an import of it.
 */
const setHighlightsEffect = StateEffect.define<{ from: number; to: number }[]>()

const highlightMark = Decoration.mark({
  attributes: { style: 'background-color: rgba(255, 200, 0, 0.4); border-radius: 2px' },
})

const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) => {
    let next = value.map(tr.changes)
    for (const effect of tr.effects) {
      if (effect.is(setHighlightsEffect)) {
        next = Decoration.set(
          effect.value
            .filter((range) => range.to > range.from)
            .map((range) => highlightMark.range(range.from, range.to)),
          true,
        )
      }
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

function highlightRangesInView(view: EditorView, ranges: { from: number; to: number }[]): void {
  const effects: StateEffect<unknown>[] = []
  if (view.state.field(highlightField, false) === undefined) {
    effects.push(StateEffect.appendConfig.of(highlightField))
  }
  effects.push(setHighlightsEffect.of(ranges))
  view.dispatch({ effects })
}

// MARK: Apply

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/**
 * Batch-replaces the active document with `definition` as ONE undo step and
 * shows the result HUD. Shared by the panel's Replace All button and the
 * Find > Multiple Replace menu items.
 */
export function applyDefinitionToActiveSession(definition: MultipleReplaceDefinition): void {
  const { showHud } = useMultipleReplaceStore.getState()
  const session = activeSession()
  if (session === null) {
    showHud('No document to replace in')
    return
  }
  const result = applyMultipleReplace(session.getText(), definition)
  if (result.count > 0) session.replaceAll(result.text)
  const ruleCount = result.perRule.filter((count) => count > 0).length
  showHud(`${plural(result.count, 'replacement')} in ${plural(ruleCount, 'rule')}`)
}

/** Finds all matches of `definition` in the active document and highlights them. */
export function highlightDefinitionInActiveView(definition: MultipleReplaceDefinition): void {
  const { showHud } = useMultipleReplaceStore.getState()
  const session = activeSession()
  const view = getActiveView()
  if (session === null || view === null) {
    showHud('No document to highlight in')
    return
  }
  const { ranges } = findAllMultipleReplace(session.getText(), definition)
  highlightRangesInView(view, ranges)
  showHud(`${plural(ranges.length, 'match')} found`)
}

// MARK: Panel

const SAVE_DEBOUNCE_MS = 500
const PANEL_WIDTH = 720

interface PanelPosition {
  x: number
  y: number
}

function initialPosition(): PanelPosition {
  return {
    x: Math.max(16, window.innerWidth - PANEL_WIDTH - 48),
    y: 96,
  }
}

/** Host component: mount once in the app shell (renders the panel + result HUD). */
export function MultipleReplacePanel() {
  const open = useMultipleReplaceStore((s) => s.open)
  const hud = useMultipleReplaceStore((s) => s.hud)
  return (
    <>
      {open ? <PanelBody /> : null}
      {hud !== null ? (
        <div className={styles.hud} role="status">
          {hud}
        </div>
      ) : null}
    </>
  )
}

function PanelBody() {
  const names = useMultipleReplaceStore((s) => s.names)
  const setOpen = useMultipleReplaceStore((s) => s.setOpen)
  const showHud = useMultipleReplaceStore((s) => s.showHud)

  const [selected, setSelected] = useState<string | null>(null)
  const [definition, setDefinition] = useState<MultipleReplaceDefinition | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedRow, setSelectedRow] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<{ name: string; value: string } | null>(null)
  const [advancedAnchor, setAdvancedAnchor] = useState<PopoverAnchorRect | null>(null)
  const [position, setPosition] = useState<PanelPosition>(initialPosition)

  // MARK: Auto-save (debounced)

  const saveTimer = useRef<number | null>(null)
  const pendingSave = useRef<{ name: string; definition: MultipleReplaceDefinition } | null>(null)

  const flushSave = useCallback(async (): Promise<void> => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const pending = pendingSave.current
    pendingSave.current = null
    if (pending === null) return
    const result = (await cotInvoke(Invoke.replacementsSave, {
      name: pending.name,
      json: serializeMultipleReplace(pending.definition),
    })) as ReplacementsWriteResult
    if (!result.ok) showHud(result.error)
  }, [showHud])

  const scheduleSave = useCallback(
    (name: string, def: MultipleReplaceDefinition): void => {
      pendingSave.current = { name, definition: def }
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => void flushSave(), SAVE_DEBOUNCE_MS)
    },
    [flushSave],
  )

  // flush the pending edit when the panel closes/unmounts
  useEffect(() => () => void flushSave(), [flushSave])

  // MARK: Definition loading

  const selectDefinition = useCallback(
    async (name: string | null): Promise<void> => {
      await flushSave()
      setSelected(name)
      setSelectedRow(null)
      setRenaming(null)
      setLoadError(null)
      if (name === null) {
        setDefinition(null)
        return
      }
      const json = (await cotInvoke(Invoke.replacementsGet, { name })) as string | null
      if (json === null) {
        setDefinition(null)
        setLoadError(`Cannot read “${name}”.`)
        return
      }
      try {
        setDefinition(parseMultipleReplace(json))
      } catch (error) {
        setDefinition(null)
        setLoadError(error instanceof Error ? error.message : 'The file is not valid.')
      }
    },
    [flushSave],
  )

  // initial load: fetch the names and select the first definition
  useEffect(() => {
    let cancelled = false
    void refreshReplacementNames().then((loaded) => {
      if (!cancelled) void selectDefinition(loaded[0] ?? null)
    })
    return () => {
      cancelled = true
    }
    // mount-only by design: runs once when the panel opens
  }, [])

  // MARK: Definition CRUD

  const addDefinition = useCallback(async (): Promise<void> => {
    await flushSave()
    const result = (await cotInvoke(Invoke.replacementsCreate)) as ReplacementsCreateResult
    if (!result.ok) {
      showHud(result.error)
      return
    }
    await refreshReplacementNames()
    await selectDefinition(result.name)
  }, [flushSave, selectDefinition, showHud])

  const removeDefinition = useCallback(async (): Promise<void> => {
    if (selected === null) return
    // drop the pending edit of the definition being deleted
    if (pendingSave.current?.name === selected) pendingSave.current = null
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const result = (await cotInvoke(Invoke.replacementsDelete, {
      name: selected,
    })) as ReplacementsWriteResult
    if (!result.ok) {
      showHud(result.error)
      return
    }
    const index = names.indexOf(selected)
    const remaining = names.filter((name) => name !== selected)
    await refreshReplacementNames()
    await selectDefinition(remaining[Math.min(Math.max(index, 0), remaining.length - 1)] ?? null)
  }, [names, selectDefinition, selected, showHud])

  const commitRename = useCallback(async (): Promise<void> => {
    const request = renaming
    setRenaming(null)
    if (request === null) return
    const newName = request.value.trim()
    if (newName.length === 0 || newName === request.name) return
    await flushSave() // pending edits save under the old name first
    const result = (await cotInvoke(Invoke.replacementsRename, {
      name: request.name,
      newName,
    })) as ReplacementsWriteResult
    if (!result.ok) {
      showHud(result.error)
      return
    }
    await refreshReplacementNames()
    if (selected === request.name) setSelected(newName)
  }, [flushSave, renaming, selected, showHud])

  // MARK: Rule editing

  const updateDefinition = useCallback(
    (updater: (def: MultipleReplaceDefinition) => MultipleReplaceDefinition): void => {
      if (selected === null) return
      setDefinition((current) => {
        if (current === null) return current
        const next = updater(current)
        scheduleSave(selected, next)
        return next
      })
    },
    [scheduleSave, selected],
  )

  const updateRule = useCallback(
    (index: number, patch: Partial<Replacement>): void => {
      updateDefinition((def) => ({
        ...def,
        replacements: def.replacements.map((rule, i) =>
          i === index ? { ...rule, ...patch } : rule,
        ),
      }))
    },
    [updateDefinition],
  )

  const addRule = useCallback((): void => {
    if (definition === null) return
    const index = definition.replacements.length
    updateDefinition((def) => ({
      ...def,
      replacements: [...def.replacements, emptyReplacement()],
    }))
    setSelectedRow(index)
  }, [definition, updateDefinition])

  const importRulesFromClipboard = useCallback(async (): Promise<void> => {
    if (definition === null) return
    let imported
    try {
      const text = (await cotInvoke(Invoke.clipboardReadText)) as string
      imported = parseMultipleReplaceImport(text)
    } catch (error) {
      showHud(error instanceof Error ? error.message : 'Could not import replacement rules.')
      return
    }
    const count = imported.definition.replacements.length
    if (imported.format === 'definition') {
      updateDefinition(() => imported.definition)
      setSelectedRow(count > 0 ? 0 : null)
      showHud(`Imported ${plural(count, 'rule')}`)
      return
    }
    const firstImportedRow = definition.replacements.length
    updateDefinition((current) => ({
      ...current,
      replacements: [...current.replacements, ...imported.definition.replacements],
    }))
    setSelectedRow(firstImportedRow)
    showHud(`Imported ${plural(count, 'rule')}`)
  }, [definition, showHud, updateDefinition])

  const exportRulesToClipboard = useCallback(async (): Promise<void> => {
    if (definition === null) return
    const { tsv, exported, skipped } = serializeMultipleReplaceTsv(definition)
    await cotInvoke(Invoke.clipboardWrite, { text: tsv })
    showHud(
      skipped > 0
        ? `Exported ${plural(exported, 'rule')} (${plural(skipped, 'rule')} skipped)`
        : `Exported ${plural(exported, 'rule')}`,
    )
  }, [definition, showHud])

  const removeRule = useCallback((): void => {
    if (selectedRow === null || definition === null) return
    const count = definition.replacements.length
    if (selectedRow >= count) return
    updateDefinition((def) => ({
      ...def,
      replacements: def.replacements.filter((_, i) => i !== selectedRow),
    }))
    setSelectedRow(count <= 1 ? null : Math.min(selectedRow, count - 2))
  }, [definition, selectedRow, updateDefinition])

  const moveRule = useCallback(
    (offset: -1 | 1): void => {
      if (selectedRow === null || definition === null) return
      const target = selectedRow + offset
      if (target < 0 || target >= definition.replacements.length) return
      updateDefinition((def) => {
        const replacements = [...def.replacements]
        const moved = replacements.splice(selectedRow, 1)[0]
        if (moved === undefined) return def
        replacements.splice(target, 0, moved)
        return { ...def, replacements }
      })
      setSelectedRow(target)
    },
    [definition, selectedRow, updateDefinition],
  )

  // MARK: Dragging

  const onHeaderPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return
      if (event.target instanceof Element && event.target.closest('button, input')) return
      const offsetX = event.clientX - position.x
      const offsetY = event.clientY - position.y
      const onMove = (move: PointerEvent): void => {
        setPosition({
          x: Math.min(Math.max(move.clientX - offsetX, -PANEL_WIDTH + 80), window.innerWidth - 80),
          y: Math.min(Math.max(move.clientY - offsetY, 0), window.innerHeight - 40),
        })
      }
      const onUp = (): void => window.removeEventListener('pointermove', onMove)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp, { once: true })
    },
    [position],
  )

  // MARK: Render

  const errors = definition !== null ? validateMultipleReplace(definition) : []
  const canAct =
    definition !== null &&
    definition.replacements.some(
      (rule, i) => rule.isEnabled !== false && rule.findString.length > 0 && errors[i] === null,
    )

  const close = useCallback((): void => {
    void flushSave()
    setOpen(false)
  }, [flushSave, setOpen])

  return (
    <div
      className={styles.panel}
      style={{ left: position.x, top: position.y }}
      role="dialog"
      aria-label="Multiple Replace"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      <div className={styles.header} onPointerDown={onHeaderPointerDown}>
        <button
          type="button"
          className={styles.closeButton}
          aria-label="Close"
          onClick={close}
        />
        <span className={styles.title}>Multiple Replace</span>
        <span className={styles.headerSpacer} />
      </div>

      <div className={styles.body}>
        {/* definition list */}
        <div className={styles.sidebar}>
          <div className={styles.list} role="listbox" aria-label="Definitions">
            {names.length === 0 ? (
              <div className={styles.emptyList}>No definitions</div>
            ) : (
              names.map((name) =>
                renaming?.name === name ? (
                  <input
                    key={name}
                    className={styles.renameInput}
                    value={renaming.value}
                    autoFocus
                    onChange={(event) =>
                      setRenaming({ name, value: event.target.value })
                    }
                    onBlur={() => void commitRename()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void commitRename()
                      else if (event.key === 'Escape') setRenaming(null)
                      event.stopPropagation()
                    }}
                  />
                ) : (
                  <div
                    key={name}
                    role="option"
                    aria-selected={name === selected}
                    className={
                      name === selected
                        ? `${styles.listItem} ${styles.listItemSelected}`
                        : styles.listItem
                    }
                    onClick={() => void selectDefinition(name)}
                    onDoubleClick={() => setRenaming({ name, value: name })}
                    title={name}
                  >
                    {name}
                  </div>
                ),
              )
            )}
          </div>
          <div className={styles.gadgetBar}>
            <button
              type="button"
              className={styles.gadgetButton}
              aria-label="Add definition"
              title="New definition"
              onClick={() => void addDefinition()}
            >
              +
            </button>
            <button
              type="button"
              className={styles.gadgetButton}
              aria-label="Delete definition"
              title="Delete definition"
              disabled={selected === null}
              onClick={() => void removeDefinition()}
            >
              −
            </button>
          </div>
        </div>

        {/* rule table */}
        <div className={styles.main}>
          {definition === null ? (
            <div className={styles.placeholder}>
              {loadError ?? 'Select or create a definition.'}
            </div>
          ) : (
            <>
              <div className={styles.tableScroller}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th className={styles.checkColumn} title="Enabled">
                        ✓
                      </th>
                      <th>Find</th>
                      <th>Replace With</th>
                      <th className={styles.checkColumn} title="Regular Expression">
                        RE
                      </th>
                      <th className={styles.checkColumn} title="Ignore Case">
                        IC
                      </th>
                      <th className={styles.descriptionColumn}>Description</th>
                      <th className={styles.warnColumn} aria-label="Validation" />
                    </tr>
                  </thead>
                  <tbody>
                    {definition.replacements.map((rule, index) => {
                      const error = errors[index] ?? null
                      const warn = error !== null && rule.findString.length > 0
                      return (
                        <tr
                          key={index}
                          className={index === selectedRow ? styles.rowSelected : undefined}
                          onClick={() => setSelectedRow(index)}
                        >
                          <td className={styles.checkColumn}>
                            <input
                              type="checkbox"
                              checked={rule.isEnabled !== false}
                              aria-label="Enabled"
                              onChange={(event) =>
                                updateRule(index, { isEnabled: event.target.checked })
                              }
                            />
                          </td>
                          <td>
                            <input
                              className={styles.cellInput}
                              value={rule.findString}
                              placeholder="Find String"
                              spellCheck={false}
                              onChange={(event) =>
                                updateRule(index, { findString: event.target.value })
                              }
                            />
                          </td>
                          <td>
                            <input
                              className={styles.cellInput}
                              value={rule.replacementString}
                              placeholder="Replacement String"
                              spellCheck={false}
                              onChange={(event) =>
                                updateRule(index, { replacementString: event.target.value })
                              }
                            />
                          </td>
                          <td className={styles.checkColumn}>
                            <input
                              type="checkbox"
                              checked={rule.usesRegularExpression === true}
                              aria-label="Regular Expression"
                              onChange={(event) =>
                                updateRule(index, { usesRegularExpression: event.target.checked })
                              }
                            />
                          </td>
                          <td className={styles.checkColumn}>
                            <input
                              type="checkbox"
                              checked={rule.ignoresCase === true}
                              aria-label="Ignore Case"
                              onChange={(event) =>
                                updateRule(index, { ignoresCase: event.target.checked })
                              }
                            />
                          </td>
                          <td className={styles.descriptionColumn}>
                            <input
                              className={styles.cellInput}
                              value={rule.description ?? ''}
                              placeholder="Description"
                              spellCheck={false}
                              onChange={(event) =>
                                updateRule(index, {
                                  description:
                                    event.target.value.length > 0
                                      ? event.target.value
                                      : undefined,
                                })
                              }
                            />
                          </td>
                          <td className={styles.warnColumn}>
                            {warn ? (
                              <span className={styles.warnIcon} title={error} role="img" aria-label={error}>
                                ⚠
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {definition.replacements.length === 0 ? (
                  <div className={styles.placeholder}>No replacement rules.</div>
                ) : null}
              </div>
              <div className={styles.gadgetBar}>
                <button
                  type="button"
                  className={styles.gadgetButton}
                  aria-label="Add rule"
                  title="Add rule"
                  onClick={addRule}
                >
                  +
                </button>
                <button
                  type="button"
                  className={`${styles.gadgetButton} ${styles.importButton}`}
                  aria-label="Import rules from clipboard"
                  title="Import TSV or JSON rules from clipboard"
                  onClick={() => void importRulesFromClipboard()}
                >
                  Import
                </button>
                <button
                  type="button"
                  className={`${styles.gadgetButton} ${styles.importButton}`}
                  aria-label="Export rules to clipboard"
                  title="Export rules as TSV to the clipboard"
                  disabled={definition.replacements.length === 0}
                  onClick={() => void exportRulesToClipboard()}
                >
                  Export
                </button>
                <button
                  type="button"
                  className={styles.gadgetButton}
                  aria-label="Remove rule"
                  title="Remove selected rule"
                  disabled={selectedRow === null}
                  onClick={removeRule}
                >
                  −
                </button>
                <span className={styles.gadgetSeparator} />
                <button
                  type="button"
                  className={styles.gadgetButton}
                  aria-label="Move rule up"
                  title="Move rule up"
                  disabled={selectedRow === null || selectedRow === 0}
                  onClick={() => moveRule(-1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className={styles.gadgetButton}
                  aria-label="Move rule down"
                  title="Move rule down"
                  disabled={
                    selectedRow === null || selectedRow >= definition.replacements.length - 1
                  }
                  onClick={() => moveRule(1)}
                >
                  ↓
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* bottom bar */}
      <div className={styles.bottomBar}>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Advanced options"
          title="Advanced options"
          data-popover-anchor
          disabled={definition === null}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            setAdvancedAnchor(
              advancedAnchor === null
                ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
                : null,
            )
          }}
        >
          ⚙
        </button>
        <span className={styles.bottomSpacer} />
        <button
          type="button"
          className={styles.actionButton}
          disabled={!canAct}
          onClick={() => {
            if (definition !== null) highlightDefinitionInActiveView(definition)
          }}
        >
          Highlight
        </button>
        <button
          type="button"
          className={`${styles.actionButton} ${styles.primaryButton}`}
          disabled={!canAct}
          onClick={() => {
            void flushSave()
            if (definition !== null) applyDefinitionToActiveSession(definition)
          }}
        >
          Replace All
        </button>
      </div>

      {advancedAnchor !== null && definition !== null ? (
        <Popover
          anchorRect={advancedAnchor}
          placement="above"
          onClose={() => setAdvancedAnchor(null)}
        >
          <div className={styles.advanced}>
            <label className={styles.advancedRow}>
              <input
                type="checkbox"
                checked={definition.settings.matchesFullWord === true}
                onChange={(event) =>
                  updateDefinition((def) => ({
                    ...def,
                    settings: { ...def.settings, matchesFullWord: event.target.checked },
                  }))
                }
              />
              Match only whole word
            </label>
            <label className={styles.advancedRow}>
              <input
                type="checkbox"
                checked={definition.settings.unescapesReplacementString === true}
                onChange={(event) =>
                  updateDefinition((def) => ({
                    ...def,
                    settings: {
                      ...def.settings,
                      unescapesReplacementString: event.target.checked,
                    },
                  }))
                }
              />
              Unescape replacement string
            </label>
          </div>
        </Popover>
      ) : null}
    </div>
  )
}
