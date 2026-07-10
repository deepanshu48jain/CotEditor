import styles from './TabBar.module.css'

export interface TabDescriptor {
  id: string
  title: string
  edited: boolean
  active: boolean
}

interface TabBarProps {
  tabs: TabDescriptor[]
  onSelect?: (id: string) => void
  onClose?: (id: string) => void
}

/** macOS-style window tab bar; shown via View > Show Tab Bar or when several tabs exist. */
export function TabBar({ tabs, onSelect, onClose }: TabBarProps) {
  return (
    <div className={styles.tabBar} data-testid="tab-bar" role="tablist" aria-label="Document Tabs">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.active}
          aria-label={tab.title}
          className={`${styles.tab} ${tab.active ? styles.active : ''}`}
          onClick={() => onSelect?.(tab.id)}
        >
          <button
            className={styles.close}
            aria-label="Close tab"
            onClick={(event) => {
              event.stopPropagation()
              onClose?.(tab.id)
            }}
          >
            ×
          </button>
          <span className={styles.title}>
            {tab.title}
            {tab.edited ? <span className={styles.editedDot} /> : null}
          </span>
        </div>
      ))}
    </div>
  )
}
