import { useMemo, useState } from 'react'
import type { OutlineItem } from '@shared/syntax/highlightParser'
import styles from './Inspector.module.css'

/**
 * The Outline inspector pane (Swift: OutlineInspectorView): a filter field over
 * a flat list of outline items. Rows are indented by `item.indent`, emphasized
 * for container/mark kinds, and separators render as dividers. Clicking a row
 * selects its range in the editor via `onSelectItem`.
 */

export interface OutlineInspectorProps {
  items: OutlineItem[]
  onSelectItem: (range: [number, number]) => void
  /** index of the outline item at the caret, for row highlighting (optional) */
  currentIndex?: number
}

function isSeparator(item: OutlineItem): boolean {
  return item.kind === 'separator'
}

function isEmphasized(item: OutlineItem): boolean {
  return item.kind === 'container' || item.kind === 'mark'
}

function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function OutlineInspector({ items, onSelectItem, currentIndex = -1 }: OutlineInspectorProps) {
  const [filter, setFilter] = useState('')
  const query = filter.trim().toLowerCase()

  // when filtering, drop separators and non-matching items; otherwise keep the
  // full list (with original indices so highlighting stays correct)
  const rows = useMemo(() => {
    return items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        if (query === '') return true
        if (isSeparator(item)) return false
        return item.title.toLowerCase().includes(query)
      })
  }, [items, query])

  const noResults = query !== '' && rows.length === 0

  return (
    <div className={styles.outline}>
      <div className={styles.outlineListWrap}>
        {noResults ? (
          <p className={styles.emptyMessage}>No Filter Results</p>
        ) : (
          <ul className={styles.list} role="listbox" aria-label="Outline">
            {rows.map(({ item, index }) =>
              isSeparator(item) ? (
                <li key={index} className={styles.listDivider} role="separator" />
              ) : (
                <li key={index} role="option" aria-selected={index === currentIndex}>
                  <button
                    type="button"
                    className={cx(
                      styles.row,
                      index === currentIndex && styles.current,
                      isEmphasized(item) && styles.bold,
                    )}
                    style={{ paddingLeft: 8 + item.indent * 12 }}
                    onClick={() => onSelectItem(item.range)}
                  >
                    {item.title}
                  </button>
                </li>
              ),
            )}
          </ul>
        )}
      </div>
      <input
        type="search"
        className={styles.filterField}
        placeholder="Filter"
        aria-label="Filter outline"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
    </div>
  )
}
