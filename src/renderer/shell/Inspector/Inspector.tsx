import type { ReactElement } from 'react'
import type { DocumentMeta } from '@shared/documents/types'
import type { OutlineItem } from '@shared/syntax/highlightParser'
import type { InspectorTab } from '@renderer/app/stores/inspectorStore'
import type { CountsState } from '@renderer/editor/useEditorCounts'
import { OutlineInspector } from './OutlineInspector'
import { WarningsInspector } from './WarningsInspector'
import { DocumentInspector } from './DocumentInspector'
import styles from './Inspector.module.css'

/**
 * The right-hand inspector sidebar (Swift: InspectorViewController). A tab
 * selector across the top switches between Document, Outline, and Warnings
 * panes.
 *
 * Visibility is owned by `inspectorStore`; the parent conditionally mounts this
 * component. The panel is a fixed-min-width (200px) right column.
 */

export interface InspectorProps {
  items: OutlineItem[]
  meta: DocumentMeta
  /** the active document, whose warnings the Warnings pane inspects */
  docId: string
  counts: CountsState
  /** current primary-selection text (capped by the caller) */
  selectedText: string
  activeTab: InspectorTab
  onSelectTab: (tab: InspectorTab) => void
  onSelectItem: (range: [number, number]) => void
}

interface TabDef {
  id: InspectorTab
  label: string
  icon: () => ReactElement
}

const TABS: TabDef[] = [
  { id: 'document', label: 'Document', icon: DocumentIcon },
  { id: 'outline', label: 'Outline', icon: OutlineIcon },
  { id: 'warnings', label: 'Warnings', icon: WarningIcon },
]

export function Inspector({ items, meta, docId, counts, selectedText, activeTab, onSelectTab, onSelectItem }: InspectorProps) {
  return (
    <div className={styles.inspector} role="complementary" aria-label="Inspector">
      <div className={styles.tabBar} role="tablist" aria-label="Inspector Panes">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const selected = tab.id === activeTab
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-label={tab.label}
              title={tab.label}
              className={selected ? `${styles.tab} ${styles.tabActive}` : styles.tab}
              onClick={() => onSelectTab(tab.id)}
            >
              <Icon />
            </button>
          )
        })}
      </div>
      <div className={styles.paneBody}>
        {activeTab === 'outline' ? (
          <OutlineInspector items={items} onSelectItem={onSelectItem} />
        ) : activeTab === 'warnings' ? (
          <WarningsInspector docId={docId} onSelectItem={onSelectItem} />
        ) : (
          <DocumentInspector meta={meta} counts={counts} selectedText={selectedText} />
        )}
      </div>
    </div>
  )
}

function DocumentIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4 1.5h5L12.5 5v9.5H4z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M9 1.5V5h3.5" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" fill="none" />
    </svg>
  )
}

function OutlineIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M6 3.5h7M6 8h7M6 12.5h7M3 3.5h.01M3 8h.01M3 12.5h.01"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}

function WarningIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M8 2l6 11H2z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M8 6.5v3M8 11.5h.01" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
    </svg>
  )
}
