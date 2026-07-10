import { useEffect, useState } from 'react'
import { Invoke } from '@shared/ipc/channels'
import type { ScalarInfo } from '@shared/ipc/channels'
import type { DocumentMeta } from '@shared/documents/types'
import { LINE_ENDING_DESCRIPTIONS } from '@shared/documents/types'
import { cotInvoke } from '@renderer/app/useWindowState'
import type { CountsState } from '@renderer/editor/useEditorCounts'
import { isSingleCharacter } from '@shared/text/singleCharacter'
import styles from './Inspector.module.css'

/**
 * The Document inspector pane (Swift: DocumentInspectorView): file metadata,
 * text settings, live counts, and — when exactly one character is selected —
 * its Unicode details from the bundled UCD table.
 */

export interface DocumentInspectorProps {
  meta: DocumentMeta
  counts: CountsState
  /** current primary-selection text (capped by the caller) */
  selectedText: string
}

function formatFileSize(size: number | null): string {
  if (size === null) return '–'
  if (size < 1024) return `${size} bytes`
  const kb = size / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(1)} GB`
}

function formatDate(epochMs: number | null): string {
  if (epochMs === null) return '–'
  const date = new Date(epochMs)
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

/** count + "(selected)" annotation, CotEditor style: "1,024 (12)" */
function formatCount(entire: number | null, selected: number): string {
  if (entire === null) return '–'
  const total = entire.toLocaleString()
  return selected > 0 ? `${total} (${selected.toLocaleString()})` : total
}

export function DocumentInspector({ meta, counts, selectedText }: DocumentInspectorProps) {
  const single = isSingleCharacter(selectedText)

  return (
    <div className={styles.documentScroll}>
      <Section title="Document">
        <Row label="Created" value={formatDate(meta.createdAt)} />
        <Row label="Modified" value={formatDate(meta.modifiedAt)} />
        <Row label="File Size" value={formatFileSize(meta.fileSize)} />
        <Row label="Permissions" value={meta.readOnly ? 'Read Only' : 'Read / Write'} />
        <Row label="Full Path" value={meta.path ?? 'Not saved'} title={meta.path ?? undefined} />
      </Section>
      <Section title="Text Settings">
        <Row label="Encoding" value={`${meta.encoding}${meta.hasBOM ? ' with BOM' : ''}`} />
        <Row label="Line Endings" value={LINE_ENDING_DESCRIPTIONS[meta.lineEnding]} />
        <Row label="Syntax" value={meta.syntaxName ?? 'None'} />
      </Section>
      <Section title="Count">
        <Row label="Lines" value={formatCount(counts.lines.entire, counts.lines.selected)} />
        <Row label="Characters" value={formatCount(counts.chars.entire, counts.chars.selected)} />
        <Row label="Words" value={formatCount(counts.words.entire, counts.words.selected)} />
        <Row label="Location" value={counts.location?.toLocaleString() ?? '–'} />
        <Row label="Line" value={counts.line?.toLocaleString() ?? '–'} />
        <Row label="Column" value={counts.column?.toLocaleString() ?? '–'} />
      </Section>
      <Section title="Character">
        {single ? (
          <CharacterDetails text={selectedText} />
        ) : (
          <p className={styles.sectionNote}>
            {selectedText.length === 0
              ? 'Select a single character to inspect.'
              : 'Multiple characters are selected.'}
          </p>
        )}
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <h3 className={styles.sectionTitle}>{title}</h3>
      <dl className={styles.documentPane}>{children}</dl>
    </section>
  )
}

function Row({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className={styles.documentRow}>
      <dt>{label}</dt>
      <dd title={title ?? value}>{value}</dd>
    </div>
  )
}

/** Unicode details of the selected character (one or more scalars). */
export function CharacterDetails({ text }: { text: string }) {
  const [scalars, setScalars] = useState<ScalarInfo[] | null>(null)

  useEffect(() => {
    let canceled = false
    setScalars(null)
    void cotInvoke(Invoke.ucdInspect, { text }).then((result) => {
      if (!canceled) setScalars(result as ScalarInfo[])
    })
    return () => {
      canceled = true
    }
  }, [text])

  if (!scalars) return <p className={styles.sectionNote}>Loading…</p>

  return (
    <>
      {scalars.length > 1 ? (
        <p className={styles.sectionNote}>
          {scalars.length} scalars compose this character.
        </p>
      ) : null}
      {scalars.map((info, index) => (
        <dl className={styles.documentPane} key={`${info.codePoint}-${index}`}>
          <div className={styles.documentRow}>
            <dt>Code Point</dt>
            <dd title={info.display}>{info.display}</dd>
          </div>
          <div className={styles.documentRow}>
            <dt>Name</dt>
            <dd title={info.name}>{info.name}</dd>
          </div>
          <div className={styles.documentRow}>
            <dt>Block</dt>
            <dd title={info.block}>{info.block}</dd>
          </div>
          <div className={styles.documentRow}>
            <dt>Category</dt>
            <dd title={info.category}>{info.category}</dd>
          </div>
        </dl>
      ))}
    </>
  )
}
