import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Invoke, Push, type DocumentWarnings } from '@shared/ipc/channels'
import type { InconsistentLineEndingItem } from '@shared/text/lineEndingScan'
import type { IncompatibleCharacterItem } from '@shared/text/incompatibleScan'
import { LINE_ENDING_LABELS, type LineEnding } from '@shared/documents/types'
import { getSession, useDocStore } from '@renderer/app/stores/docStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import {
  sortIncompatibleCharacters,
  type IncompatibleCharacterSortKey,
  type SortDirection,
} from './incompatibleCharacterSort'
import styles from './WarningsInspector.module.css'

/**
 * The Warnings inspector pane (Swift: WarningInspectorView). Two stacked
 * sections:
 *
 * - Inconsistent Line Endings — the line endings that differ from the document's
 *   majority one. The editor buffer is LF-normalized, so this data cannot be
 *   recovered from it; the main process scans the ORIGINAL decoded file text at
 *   open/save time and we fetch it via `docWarnings` (refreshed on
 *   `docWarningsChanged`). It therefore reflects the file as last opened/saved,
 *   not un-saved edits.
 * - Incompatible Characters — characters the current encoding cannot represent.
 *   This one updates live: we scan the buffer text against the target encoding
 *   through `encodingLossyCheck` (polled, so it coalesces rapid typing).
 *
 * Clicking a row jumps to the location in the editor via `onSelectItem`, the
 * same contract the Outline pane uses.
 */

export interface WarningsInspectorProps {
  docId: string
  onSelectItem: (range: [number, number]) => void
}

/** subscribe to a main->renderer push channel via the preload bridge */
function onBridge(channel: string, callback: (payload: unknown) => void): () => void {
  const bridge = (window as unknown as {
    cot: { on: (ch: string, cb: (p: unknown) => void) => () => void }
  }).cot
  return bridge.on(channel, callback)
}

/** true for characters with no visible glyph (control / separators), shown as U+XXXX */
function isInvisible(char: string): boolean {
  return /^[\p{Cc}\p{Zs}\p{Zl}\p{Zp}]$/u.test(char)
}

function codePointLabel(char: string): string {
  const point = char.codePointAt(0) ?? 0
  return `U+${point.toString(16).toUpperCase().padStart(4, '0')}`
}

/** renders a character cell, substituting a code-point label for invisible glyphs */
function renderGlyph(char: string): ReactNode {
  if (char === '') return null
  if (isInvisible(char)) return <span className={styles.codePoint}>{codePointLabel(char)}</span>
  return char
}

export function WarningsInspector({ docId, onSelectItem }: WarningsInspectorProps) {
  const [base, setBase] = useState<LineEnding>('lf')
  const [inconsistent, setInconsistent] = useState<InconsistentLineEndingItem[]>([])
  const [incompatible, setIncompatible] = useState<IncompatibleCharacterItem[]>([])
  const [incompatibleSort, setIncompatibleSort] = useState<{
    key: IncompatibleCharacterSortKey
    direction: SortDirection
  }>({ key: 'line', direction: 'ascending' })

  // open/save-time line-ending scan from main; refreshed on save/revert/reinterpret
  useEffect(() => {
    let cancelled = false
    const fetchWarnings = () => {
      void cotInvoke(Invoke.docWarnings, { docId }).then((result) => {
        if (cancelled || !result) return
        const warnings = result as DocumentWarnings
        setBase(warnings.base)
        setInconsistent(warnings.inconsistentLineEndings)
      })
    }
    fetchWarnings()
    const unsubscribe = onBridge(Push.docWarningsChanged, (payload) => {
      if ((payload as { docId: string }).docId === docId) fetchWarnings()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [docId])

  // live incompatible-character scan of the buffer text against the target encoding;
  // polled so it coalesces rapid typing (~300ms) and picks up encoding changes
  useEffect(() => {
    let cancelled = false
    let lastVersion = -1
    let lastEncoding = ''
    let currentRequest = 0
    const run = () => {
      const session = getSession(docId)
      if (!session) return
      const encoding = useDocStore.getState().metas[docId]?.encoding ?? 'utf-8'
      if (session.version === lastVersion && encoding === lastEncoding) return
      lastVersion = session.version
      lastEncoding = encoding
      const version = session.version
      const request = ++currentRequest
      void cotInvoke(Invoke.encodingLossyCheck, { text: session.getText(), encoding }).then((result) => {
        const latestSession = getSession(docId)
        const latestEncoding = useDocStore.getState().metas[docId]?.encoding ?? 'utf-8'
        if (
          cancelled ||
          request !== currentRequest ||
          latestSession?.version !== version ||
          latestEncoding !== encoding
        ) return
        setIncompatible((result as IncompatibleCharacterItem[]) ?? [])
      })
    }
    run()
    const timer = window.setInterval(run, 300)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [docId])

  const jumpToLine = (line: number) => {
    const session = getSession(docId)
    if (!session) return
    const doc = session.doc
    if (line < 1 || line > doc.lines) return
    const position = doc.line(line).to
    onSelectItem([position, position])
  }

  const jumpToChar = (item: IncompatibleCharacterItem) => {
    onSelectItem([item.index, item.index + item.char.length])
  }

  const sortedIncompatible = useMemo(
    () => sortIncompatibleCharacters(incompatible, incompatibleSort),
    [incompatible, incompatibleSort],
  )

  const changeIncompatibleSort = (key: IncompatibleCharacterSortKey) => {
    setIncompatibleSort((current) => ({
      key,
      direction: current.key === key && current.direction === 'ascending' ? 'descending' : 'ascending',
    }))
  }

  const sortLabel = (key: IncompatibleCharacterSortKey): 'none' | SortDirection => {
    return incompatibleSort.key === key ? incompatibleSort.direction : 'none'
  }

  return (
    <div className={styles.warnings}>
      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Inconsistent Line Endings</h2>
        {inconsistent.length === 0 ? (
          <p className={styles.summary}>No issues found.</p>
        ) : (
          <p className={styles.summary}>
            Found {inconsistent.length} line ending{inconsistent.length === 1 ? '' : 's'} other than{' '}
            {LINE_ENDING_LABELS[base]}.
          </p>
        )}
        {inconsistent.length > 0 ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.numCol}>Line</th>
                  <th>Line Ending</th>
                </tr>
              </thead>
              <tbody>
                {inconsistent.map((item, index) => (
                  <tr
                    key={index}
                    className={styles.clickable}
                    onClick={() => jumpToLine(item.line)}
                  >
                    <td className={styles.numCol}>{item.line}</td>
                    <td>{LINE_ENDING_LABELS[item.lineEnding]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {sortedIncompatible.length > 0 ? (
        <section className={styles.section}>
          <h2 className={styles.sectionTitle}>Incompatible Characters</h2>
          <p className={styles.summary}>
            Found {sortedIncompatible.length} incompatible character{sortedIncompatible.length === 1 ? '' : 's'}.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.numCol} aria-sort={sortLabel('line')}>
                    <button className={styles.sortButton} type="button" onClick={() => changeIncompatibleSort('line')}>
                      Line
                    </button>
                  </th>
                  <th className={styles.numCol} aria-sort={sortLabel('column')}>
                    <button className={styles.sortButton} type="button" onClick={() => changeIncompatibleSort('column')}>
                      Column
                    </button>
                  </th>
                  <th aria-sort={sortLabel('char')}>
                    <button className={styles.sortButton} type="button" onClick={() => changeIncompatibleSort('char')}>
                      Character
                    </button>
                  </th>
                  <th aria-sort={sortLabel('converted')}>
                    <button className={styles.sortButton} type="button" onClick={() => changeIncompatibleSort('converted')}>
                      Converted
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedIncompatible.map((item) => (
                  <tr key={`${item.index}:${item.char}`} className={styles.clickable} onClick={() => jumpToChar(item)}>
                    <td className={styles.numCol}>{item.line}</td>
                    <td className={styles.numCol}>{item.column}</td>
                    <td>{renderGlyph(item.char)}</td>
                    <td>{renderGlyph(item.converted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  )
}
