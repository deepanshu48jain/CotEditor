import { useMemo, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { getActiveView } from '@renderer/editor/activeView'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import {
  defaultSortOptions,
  numberOfCaptureGroups,
  sortKeyRange,
  validateSortPattern,
  type SortOptions,
  type SortPattern,
  type SortPatternError,
} from '@shared/text/lineSort'
import { sortByPatternPlan } from '@shared/text/sortByPatternPlan'
import { lineRangeFor } from '@shared/text/lines'
import type { EditPlan, TextRange } from '@shared/text/editPlan'
import styles from './SortByPatternDialog.module.css'

/**
 * The Sort by Pattern dialog (Swift: SortPatternView / SortStringViewController).
 * The target view and range are captured when the dialog opens — focus moves
 * into the dialog, so the editor's own selection can no longer be read at OK
 * time. Selection scoping matches the plain Sort Lines command: the whole
 * document when nothing is selected, the selected lines otherwise.
 */

type SortKind = SortPattern['type']

interface SortDialogStore {
  open: boolean
  view: EditorView | null
  range: TextRange | null
  close: () => void
}

const useSortDialog = create<SortDialogStore>((set) => ({
  open: false,
  view: null,
  range: null,
  close: () => set({ open: false, view: null, range: null }),
}))

export function showSortByPatternDialog(): void {
  const view = getActiveView()
  if (!view || view.state.readOnly) return
  const main = view.state.selection.main
  const range: TextRange = main.empty ? [0, view.state.doc.length] : [main.from, main.to]
  useSortDialog.setState({ open: true, view, range })
}

/** apply an EditPlan (whole-document coordinates) to the captured view */
function applyPlan(view: EditorView, plan: EditPlan | null): void {
  if (!plan || plan.changes.length === 0) return
  const selection =
    plan.selections && plan.selections.length > 0
      ? EditorSelection.create(plan.selections.map(([from, to]) => EditorSelection.range(from, to)))
      : undefined
  view.dispatch({ changes: plan.changes, selection, scrollIntoView: true, userEvent: 'input' })
  view.focus()
}

const ERROR_MESSAGES: Record<SortPatternError, string> = {
  emptyPattern: 'Empty pattern',
  invalidRegularExpressionPattern: 'Invalid pattern',
}

export function SortByPatternHost() {
  const open = useSortDialog((s) => s.open)
  if (!open) return null
  return <DialogBody />
}

function DialogBody() {
  const view = useSortDialog((s) => s.view)
  const range = useSortDialog((s) => s.range)
  const close = () => useSortDialog.getState().close()

  const [kind, setKind] = useState<SortKind>('entireLine')
  const [delimiter, setDelimiter] = useState(',')
  const [column, setColumn] = useState(1)
  const [searchPattern, setSearchPattern] = useState('')
  const [usesCaptureGroup, setUsesCaptureGroup] = useState(false)
  const [group, setGroup] = useState(1)
  const [options, setOptions] = useState<SortOptions>(() => defaultSortOptions())

  const sampleLine = useMemo(() => {
    if (!view || !range) return ''
    const lineRange = lineRangeFor(view.state.doc.toString(), range[0], range[1])
    const slice = view.state.sliceDoc(lineRange[0], lineRange[1])
    for (const line of slice.split(/\r\n|\r|\n/)) {
      if (line.length > 0) return line
    }
    return ''
  }, [view, range])

  const pattern: SortPattern = useMemo(() => {
    switch (kind) {
      case 'entireLine':
        return { type: 'entireLine' }
      case 'csv':
        return { type: 'csv', delimiter, column }
      case 'regularExpression':
        return {
          type: 'regularExpression',
          searchPattern,
          ignoresCase: options.ignoresCase,
          usesCaptureGroup,
          group,
        }
    }
  }, [kind, delimiter, column, searchPattern, options.ignoresCase, usesCaptureGroup, group])

  const groupCount = useMemo(
    () =>
      kind === 'regularExpression' && searchPattern !== ''
        ? numberOfCaptureGroups({ searchPattern, ignoresCase: options.ignoresCase })
        : null,
    [kind, searchPattern, options.ignoresCase],
  )

  const validation = validateSortPattern(pattern)
  const keyRange = sortKeyRange(pattern, sampleLine)

  const submit = () => {
    if (validation !== null) return
    if (view && range) {
      applyPlan(view, sortByPatternPlan(view.state.doc.toString(), range, pattern, options))
      if (pattern.type === 'regularExpression' && pattern.searchPattern !== '') {
        const history = getSetting('regexPatternSortHistory')
        const next = [pattern.searchPattern, ...history.filter((p) => p !== pattern.searchPattern)]
        setSetting('regexPatternSortHistory', next.slice(0, 20))
      }
    }
    close()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      submit()
    }
  }

  const setOption = (patch: Partial<SortOptions>) => setOptions((prev) => ({ ...prev, ...patch }))

  return createPortal(
    <div
      className={styles.backdrop}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal
        aria-label="Sort by Pattern"
        onKeyDown={onKeyDown}
      >
        <p className={styles.title}>Sort by Pattern</p>

        <div>
          <div className={styles.sampleLabel}>Sample:</div>
          <div className={styles.sample}>{renderSample(sampleLine, keyRange)}</div>
        </div>

        <div className={styles.group}>
          <div className={styles.radioRow}>
            <label>
              <input
                type="radio"
                name="cot-sort-key"
                checked={kind === 'entireLine'}
                onChange={() => setKind('entireLine')}
              />
              Entire line
            </label>
          </div>

          <div className={styles.radioRow}>
            <label>
              <input
                type="radio"
                name="cot-sort-key"
                checked={kind === 'csv'}
                onChange={() => setKind('csv')}
              />
              Column
            </label>
            <div className={styles.subFields}>
              <label>
                Delimiter:
                <input
                  className={`${styles.text} ${styles.delimiter}`}
                  value={delimiter}
                  disabled={kind !== 'csv'}
                  onFocus={() => setKind('csv')}
                  onChange={(event) => setDelimiter(event.target.value)}
                />
              </label>
              <label>
                Position:
                <input
                  type="number"
                  min={1}
                  className={`${styles.text} ${styles.number}`}
                  value={column}
                  disabled={kind !== 'csv'}
                  onFocus={() => setKind('csv')}
                  onChange={(event) => setColumn(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
            </div>
          </div>

          <div className={styles.radioRow}>
            <label>
              <input
                type="radio"
                name="cot-sort-key"
                checked={kind === 'regularExpression'}
                onChange={() => setKind('regularExpression')}
              />
              Regular expression
            </label>
          </div>
          <div className={styles.regexRow}>
            <input
              className={`${styles.text} ${styles.pattern}`}
              placeholder="Pattern"
              spellCheck={false}
              list="cot-sort-regex-history"
              value={searchPattern}
              disabled={kind !== 'regularExpression'}
              onFocus={() => setKind('regularExpression')}
              onChange={(event) => setSearchPattern(event.target.value)}
            />
            <datalist id="cot-sort-regex-history">
              {getSetting('regexPatternSortHistory').map((entry) => (
                <option key={entry} value={entry} />
              ))}
            </datalist>
            <div className={styles.captureRow}>
              <label>
                <input
                  type="checkbox"
                  checked={usesCaptureGroup}
                  disabled={kind !== 'regularExpression'}
                  onChange={(event) => setUsesCaptureGroup(event.target.checked)}
                />
                Use captured group:
              </label>
              <input
                type="number"
                min={0}
                max={groupCount ?? undefined}
                className={`${styles.text} ${styles.number}`}
                value={group}
                disabled={kind !== 'regularExpression' || !usesCaptureGroup}
                onChange={(event) => setGroup(Math.max(0, Number(event.target.value) || 0))}
              />
            </div>
          </div>
        </div>

        <div className={styles.divider} />

        <div className={styles.options}>
          <label>
            <input
              type="checkbox"
              checked={options.ignoresCase}
              onChange={(event) => setOption({ ignoresCase: event.target.checked })}
            />
            Ignore case
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.numeric}
              onChange={(event) => setOption({ numeric: event.target.checked })}
            />
            Treat numbers as numeric
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.descending}
              onChange={(event) => setOption({ descending: event.target.checked })}
            />
            Descending order
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.keepsFirstLine}
              onChange={(event) => setOption({ keepsFirstLine: event.target.checked })}
            />
            Keep the first line at the top
          </label>
        </div>

        <p className={styles.error}>{validation !== null ? ERROR_MESSAGES[validation] : ''}</p>

        <div className={styles.buttons}>
          <button type="button" className={styles.push} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={validation !== null}
            onClick={submit}
          >
            Sort
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function renderSample(line: string, keyRange: TextRange | null): ReactNode {
  if (line === '') return <span className={styles.sampleEmpty}>(no sample line)</span>
  if (keyRange === null) return line
  const [from, to] = keyRange
  return (
    <>
      {line.slice(0, from)}
      <mark className={styles.mark}>{line.slice(from, to)}</mark>
      {line.slice(to)}
    </>
  )
}
