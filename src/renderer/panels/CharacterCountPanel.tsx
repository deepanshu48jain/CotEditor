import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { Popover, type PopoverAnchorRect } from '@renderer/ui/Popover/Popover'
import { Invoke } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getActiveView } from '@renderer/editor/activeView'
import { activeMeta } from '@renderer/app/stores/docStore'
import { getSetting } from '@renderer/app/stores/settingsStore'
import { prepareCountText, countByUnit, type PrepareCountOptions } from '@shared/text/advancedCount'
import type { CharacterCountUnit, UnicodeNormalizationForm } from '@shared/settings/types'
import styles from './CharacterCountPanel.module.css'

/**
 * Advanced Character Count (Swift: AdvancedCharacterCounterView): a popover
 * with detailed counts of the selection (or the whole document when nothing
 * is selected) — characters with and without whitespace, composed characters,
 * words, lines, and the byte length in the document's encoding.
 */

interface PanelState {
  open: boolean
  anchor: PopoverAnchorRect | null
  close: () => void
}

const usePanel = create<PanelState>((set) => ({
  open: false,
  anchor: null,
  close: () => set({ open: false, anchor: null }),
}))

export function showCharacterCountPanel(): void {
  const view = getActiveView()
  if (!view) return
  const head = view.state.selection.main.head
  const coords = view.coordsAtPos(head)
  const anchor: PopoverAnchorRect = coords
    ? { x: coords.left, y: coords.top, width: 0, height: coords.bottom - coords.top }
    : { x: window.innerWidth / 2, y: window.innerHeight / 3, width: 0, height: 0 }
  usePanel.setState({ open: true, anchor })
}

/** display names matching the Character Count settings pane */
const UNIT_LABELS: Record<CharacterCountUnit, string> = {
  graphemeCluster: 'Grapheme cluster',
  unicodeScalar: 'Unicode scalar',
  utf16: 'UTF-16',
  byte: 'Byte',
}

const NORM_LABELS: Record<UnicodeNormalizationForm, string> = {
  nfd: 'NFD',
  nfc: 'NFC',
  nfkd: 'NFKD',
  nfkc: 'NFKC',
  nfkcCaseFold: 'NFKC Casefold',
  modifiedNFD: 'Modified NFD',
  modifiedNFC: 'Modified NFC',
}

interface Counts {
  scope: 'selection' | 'document'
  characters: number
  charactersNoWhitespace: number
  graphemes: number
  words: number
  lines: number
  bytes: number | null
  /** the configured-unit count (null while a byte count is in flight) */
  headline: number | null
  /** caption naming the configured unit and active normalization */
  headlineCaption: string
}

function computeCounts(
  text: string,
  scope: Counts['scope'],
): Omit<Counts, 'bytes' | 'headline' | 'headlineCaption'> {
  let graphemes = 0
  for (const _ of new Intl.Segmenter().segment(text)) graphemes++
  const words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)].filter(
    (segment) => segment.isWordLike,
  ).length
  return {
    scope,
    characters: [...text].length,
    charactersNoWhitespace: [...text.replace(/\s+/g, '')].length,
    graphemes,
    words,
    lines: text.length === 0 ? 0 : text.split('\n').length,
  }
}

export function CharacterCountHost() {
  const open = usePanel((s) => s.open)
  const anchor = usePanel((s) => s.anchor)
  const close = usePanel((s) => s.close)
  const [counts, setCounts] = useState<Counts | null>(null)

  useEffect(() => {
    if (!open) {
      setCounts(null)
      return
    }
    const view = getActiveView()
    if (!view) return
    const range = view.state.selection.main
    const scope: Counts['scope'] = range.empty ? 'document' : 'selection'
    const text = range.empty
      ? view.state.doc.toString()
      : view.state.sliceDoc(range.from, range.to)
    const base = computeCounts(text, scope)

    // configured headline count (unit + normalization + ignore options)
    const unit = getSetting('countUnit')
    const form = getSetting('countNormalizationForm')
    const normalizes = getSetting('countNormalizes')
    const opts: PrepareCountOptions = {
      countIgnoresNewlines: getSetting('countIgnoresNewlines'),
      countIgnoresWhitespaces: getSetting('countIgnoresWhitespaces'),
      countTreatsConsecutiveWhitespaceAsSingle: getSetting('countTreatsConsecutiveWhitespaceAsSingle'),
      countNormalizes: normalizes,
      countNormalizationForm: form,
    }
    const prepared = prepareCountText(text, opts)
    const headlineCaption = normalizes
      ? `${UNIT_LABELS[unit]} (${NORM_LABELS[form]})`
      : UNIT_LABELS[unit]
    const headline = countByUnit(prepared, unit) // null for the byte unit

    let canceled = false
    setCounts({ ...base, bytes: null, headline, headlineCaption })

    const encoding = activeMeta()?.encoding ?? 'utf-8'
    void cotInvoke(Invoke.textByteCount, { text, encoding }).then((bytes) => {
      if (!canceled) {
        setCounts((prev) =>
          prev ? { ...prev, bytes: typeof bytes === 'number' ? bytes : null } : prev,
        )
      }
    })
    // the byte unit needs the configured count encoding on the prepared text
    if (unit === 'byte') {
      void cotInvoke(Invoke.textByteCount, {
        text: prepared,
        encoding: getSetting('countEncoding'),
      }).then((n) => {
        if (!canceled) {
          setCounts((prev) =>
            prev ? { ...prev, headline: typeof n === 'number' ? n : null } : prev,
          )
        }
      })
    }
    return () => {
      canceled = true
    }
  }, [open])

  if (!open || !anchor || !counts) return null

  const rows: Array<[string, string]> = [
    ['Characters', counts.characters.toLocaleString()],
    ['Characters (no spaces)', counts.charactersNoWhitespace.toLocaleString()],
    ['Composed characters', counts.graphemes.toLocaleString()],
    ['Words', counts.words.toLocaleString()],
    ['Lines', counts.lines.toLocaleString()],
    ['Bytes', counts.bytes !== null ? counts.bytes.toLocaleString() : '–'],
  ]

  return (
    <Popover anchorRect={anchor} placement="below" onClose={close} className={styles.popover}>
      <div className={styles.content} role="dialog" aria-label="Character Count">
        <h3 className={styles.title}>
          {counts.scope === 'selection' ? 'Selection' : 'Document'}
        </h3>
        <div className={styles.headline}>
          <span className={styles.headlineValue}>
            {counts.headline !== null ? counts.headline.toLocaleString() : ''}
          </span>
          <span className={styles.caption}>{counts.headlineCaption}</span>
        </div>
        <dl className={styles.grid}>
          {rows.map(([label, value]) => (
            <div key={label} className={styles.row}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Popover>
  )
}
