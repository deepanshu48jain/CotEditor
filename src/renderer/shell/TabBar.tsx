import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import { useDocStore } from '@renderer/app/stores/docStore'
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
  /** open a new untitled document as a tab (the macOS tab bar's "+" button) */
  onNewTab?: () => void
  /** commit a drag-to-reorder; defaults to the document store's tab order */
  onReorder?: (from: number, to: number) => void
}

/** a pointer has to travel this far before a click turns into a reorder drag */
const DRAG_THRESHOLD = 4

interface DragState {
  pointerId: number
  /** live index of the dragged tab; follows it as neighbours slide past */
  index: number
  startX: number
  moved: boolean
}

/**
 * macOS-style window tab bar; shown via View ▸ Show Tab Bar or when several
 * tabs exist, and never in a folder window (AppShell decides).
 *
 * Two behaviors stand in for what AppKit gives NSWindow tabs for free:
 * - **Drag to reorder.** Pointer-driven and live: crossing a neighbour's box
 *   commits the move immediately, so the strip slides the way the native one
 *   does instead of waiting for a drop.
 * - **Overflow.** The strip scrolls horizontally once the tabs hit their
 *   minimum width, and a chevron appears listing every tab. Scrolling alone
 *   would hide tabs behind an affordance users have to discover; a menu alone
 *   would lose direct manipulation — macOS offers both, so this does too.
 */
export function TabBar({ tabs, onSelect, onClose, onNewTab, onReorder }: TabBarProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const tabRefs = useRef(new Map<string, HTMLDivElement>())
  const dragRef = useRef<DragState | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overflowing, setOverflowing] = useState(false)
  const { openMenu } = useMenuHost()

  const moveDocument = useDocStore((s) => s.moveDocument)
  const reorder = onReorder ?? moveDocument

  // the strip overflows once the tabs stop fitting at their minimum width
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const measure = () => setOverflowing(strip.scrollWidth > strip.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [tabs.length])

  // keep the selected tab reachable when it is scrolled out of the strip
  const activeId = tabs.find((tab) => tab.active)?.id ?? null
  useEffect(() => {
    if (activeId === null || dragRef.current) return
    tabRefs.current.get(activeId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId])

  /** the index the pointer currently sits over, clamped to the strip's ends */
  const indexAt = useCallback(
    (clientX: number): number => {
      const boxes = tabs.map((tab) => tabRefs.current.get(tab.id)?.getBoundingClientRect())
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i]
        if (box && clientX >= box.left && clientX <= box.right) return i
      }
      const first = boxes[0]
      if (first && clientX < first.left) return 0
      return tabs.length - 1
    },
    [tabs],
  )

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>, index: number): void => {
    if (event.button !== 0) return
    dragRef.current = { pointerId: event.pointerId, index, startX: event.clientX, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) return
      drag.moved = true
      setDragId(tabs[drag.index]?.id ?? null)
    }
    const target = indexAt(event.clientX)
    if (target === drag.index || target < 0) return
    reorder(drag.index, target)
    drag.index = target
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    // a drag that reordered must not also fall through as a click-to-select
    if (drag.moved) setDragId(null)
    dragRef.current = null
  }

  const showOverflowMenu = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    openMenu({
      entries: tabs.map((tab) => ({
        kind: 'item' as const,
        id: `tab:${tab.id}`,
        title: tab.edited ? `${tab.title} — Edited` : tab.title,
        enabled: true,
        state: tab.active ? ('on' as const) : ('off' as const),
        onSelect: () => {
          onSelect?.(tab.id)
          tabRefs.current.get(tab.id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        },
      })),
      anchorRect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      placement: 'below',
    })
  }

  return (
    <div className={styles.tabBar} data-testid="tab-bar" role="tablist" aria-label="Document Tabs">
      <div className={styles.strip} ref={stripRef}>
        {tabs.map((tab, index) => (
          <div
            key={tab.id}
            ref={(element) => {
              if (element) tabRefs.current.set(tab.id, element)
              else tabRefs.current.delete(tab.id)
            }}
            role="tab"
            aria-selected={tab.active}
            aria-label={tab.title}
            className={[
              styles.tab,
              tab.active ? styles.active : '',
              dragId === tab.id ? styles.dragging : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onPointerDown={(event) => onPointerDown(event, index)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onClick={() => {
              // suppress the click that ends a reorder drag
              if (dragId === tab.id) return
              onSelect?.(tab.id)
            }}
          >
            <button
              className={styles.close}
              aria-label="Close tab"
              onPointerDown={(event) => event.stopPropagation()}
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
      {overflowing ? (
        <button
          type="button"
          className={styles.overflow}
          aria-label="All Tabs"
          title="All Tabs"
          aria-haspopup="menu"
          onClick={showOverflowMenu}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path
              d="M2 4.5 4.5 7 7 4.5M6 4.5 8.5 7 11 4.5"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </svg>
        </button>
      ) : null}
      {onNewTab ? (
        <button
          className={styles.plus}
          aria-label="New Tab"
          title="New Tab"
          onClick={onNewTab}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path
              d="M6 1.5v9M1.5 6h9"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
        </button>
      ) : null}
    </div>
  )
}
