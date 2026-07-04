import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ResolvedMenuEntry, ResolvedMenuItem, ResolvedSubmenu } from './model'
import styles from './Menu.module.css'

const SUBMENU_HOVER_DELAY = 120
const SUBMENU_CLOSE_GRACE = 300
const FLASH_INTERVAL = 70
const TYPEAHEAD_RESET = 1000

export interface MenuListProps {
  entries: ResolvedMenuEntry[]
  /** closes the entire menu tree (host-provided at the root) */
  onCloseRoot: () => void
  /** closes only this flyout and returns focus to the parent list (flyouts only) */
  onCloseSubmenu?: () => void
  /** ArrowLeft/Right on the root list with no submenu to enter/leave (menu bar navigation) */
  onRootNav?: (delta: 1 | -1) => void
  /** focus the panel on mount so it receives keyboard events */
  autoFocus?: boolean
  /** pre-highlight the first enabled entry (keyboard-opened menus) */
  selectFirst?: boolean
  depth?: number
}

function isSelectable(entry: ResolvedMenuEntry): entry is ResolvedMenuItem | ResolvedSubmenu {
  return (entry.kind === 'item' || entry.kind === 'submenu') && entry.enabled
}

function firstSelectable(entries: ResolvedMenuEntry[]): number {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry && isSelectable(entry)) return i
  }
  return -1
}

function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function MenuList({
  entries,
  onCloseRoot,
  onCloseSubmenu,
  onRootNav,
  autoFocus,
  selectFirst,
  depth = 0,
}: MenuListProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const rowNodes = useRef<Array<HTMLDivElement | null>>([])
  const [activeIndex, setActiveIndex] = useState(() =>
    selectFirst ? firstSelectable(entries) : -1,
  )
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const [openByKeyboard, setOpenByKeyboard] = useState(false)
  const [flashHidden, setFlashHidden] = useState(false)
  const busyRef = useRef(false)
  const openTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)
  const flashTimers = useRef<number[]>([])
  const typeahead = useRef({ buffer: '', at: 0 })

  const clearOpenTimer = () => {
    if (openTimer.current != null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
  }
  const clearCloseTimer = () => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }

  useEffect(() => {
    if (autoFocus) panelRef.current?.focus()
  }, [autoFocus])

  useEffect(
    () => () => {
      clearOpenTimer()
      clearCloseTimer()
      for (const t of flashTimers.current) window.clearTimeout(t)
    },
    [],
  )

  // regain keyboard focus when our flyout goes away
  const prevOpen = useRef<number | null>(null)
  useEffect(() => {
    if (prevOpen.current != null && openIndex == null) panelRef.current?.focus()
    prevOpen.current = openIndex
  }, [openIndex])

  const openSubmenuAt = (index: number, keyboard: boolean) => {
    clearOpenTimer()
    clearCloseTimer()
    setActiveIndex(index)
    setOpenByKeyboard(keyboard)
    setOpenIndex(index)
  }

  const activate = (index: number) => {
    const entry = entries[index]
    if (!entry || !isSelectable(entry)) return
    if (entry.kind === 'submenu') {
      openSubmenuAt(index, true)
      return
    }
    if (busyRef.current) return
    busyRef.current = true
    clearOpenTimer()
    clearCloseTimer()
    setOpenIndex(null)
    setActiveIndex(index)
    // macOS confirmation blink: highlight off, back on, then close, then act
    setFlashHidden(true)
    flashTimers.current.push(
      window.setTimeout(() => {
        setFlashHidden(false)
        flashTimers.current.push(
          window.setTimeout(() => {
            onCloseRoot()
            window.setTimeout(() => entry.onSelect(), 0)
          }, FLASH_INTERVAL),
        )
      }, FLASH_INTERVAL),
    )
  }

  const move = (delta: 1 | -1) => {
    const count = entries.length
    if (count === 0) return
    let i = activeIndex === -1 ? (delta === 1 ? -1 : 0) : activeIndex
    for (let step = 0; step < count; step++) {
      i = (i + delta + count) % count
      const entry = entries[i]
      if (entry && isSelectable(entry)) {
        setActiveIndex(i)
        return
      }
    }
  }

  const runTypeahead = (char: string) => {
    const state = typeahead.current
    const now = Date.now()
    if (now - state.at > TYPEAHEAD_RESET) state.buffer = ''
    state.at = now
    state.buffer += char.toLowerCase()
    const matches = (i: number): boolean => {
      const entry = entries[i]
      return !!entry && isSelectable(entry) && entry.title.toLowerCase().startsWith(state.buffer)
    }
    if (state.buffer.length > 1 && activeIndex >= 0 && matches(activeIndex)) return
    const count = entries.length
    const start = activeIndex < 0 ? -1 : activeIndex
    for (let step = 1; step <= count; step++) {
      const i = (start + step + count) % count
      if (matches(i)) {
        setActiveIndex(i)
        return
      }
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (busyRef.current) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    let handled = true
    switch (e.key) {
      case 'ArrowDown':
        move(1)
        break
      case 'ArrowUp':
        move(-1)
        break
      case 'Home': {
        const i = firstSelectable(entries)
        if (i >= 0) setActiveIndex(i)
        break
      }
      case 'End': {
        for (let i = entries.length - 1; i >= 0; i--) {
          const entry = entries[i]
          if (entry && isSelectable(entry)) {
            setActiveIndex(i)
            break
          }
        }
        break
      }
      case 'ArrowRight': {
        const entry = activeIndex >= 0 ? entries[activeIndex] : undefined
        if (entry && entry.kind === 'submenu' && entry.enabled) openSubmenuAt(activeIndex, true)
        else if (onRootNav) onRootNav(1)
        else handled = false
        break
      }
      case 'ArrowLeft': {
        if (onCloseSubmenu) onCloseSubmenu()
        else if (onRootNav) onRootNav(-1)
        else handled = false
        break
      }
      case 'Enter':
      case ' ':
        if (activeIndex >= 0) activate(activeIndex)
        break
      case 'Escape':
        onCloseRoot()
        break
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) runTypeahead(e.key)
        else handled = false
    }
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const onRowPointerEnter = (index: number, entry: ResolvedMenuEntry) => {
    if (busyRef.current) return
    clearOpenTimer()
    setActiveIndex(isSelectable(entry) ? index : -1)
    if (entry.kind === 'submenu' && entry.enabled) {
      if (openIndex === index) {
        clearCloseTimer()
        return
      }
      openTimer.current = window.setTimeout(() => {
        openTimer.current = null
        clearCloseTimer()
        setOpenByKeyboard(false)
        setOpenIndex(index)
      }, SUBMENU_HOVER_DELAY)
    } else if (openIndex != null && closeTimer.current == null) {
      closeTimer.current = window.setTimeout(() => {
        closeTimer.current = null
        setOpenIndex(null)
      }, SUBMENU_CLOSE_GRACE)
    }
  }

  const onRowClick = (index: number, entry: ResolvedMenuEntry, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!isSelectable(entry)) return
    if (entry.kind === 'submenu') openSubmenuAt(index, false)
    else activate(index)
  }

  const onPanelPointerLeave = () => {
    clearOpenTimer()
    if (busyRef.current) return
    setActiveIndex(openIndex ?? -1)
  }

  return (
    <div
      ref={panelRef}
      role="menu"
      tabIndex={-1}
      className={styles.panel}
      onKeyDown={onKeyDown}
      onPointerLeave={onPanelPointerLeave}
    >
      {entries.map((entry, index) => {
        if (entry.kind === 'separator')
          return <div key={`sep-${index}`} role="separator" className={styles.separator} />
        if (entry.kind === 'header')
          return (
            <div key={`hdr-${index}`} className={styles.header}>
              {entry.title}
            </div>
          )
        const submenu = entry.kind === 'submenu'
        const checkable = entry.kind === 'item' && entry.state !== undefined
        const isActive = index === activeIndex || index === openIndex
        const showHighlight =
          entry.enabled && isActive && !(flashHidden && index === activeIndex)
        return (
          <div
            key={entry.id}
            ref={(node) => {
              // keep the last node through the inline callback's detach(null) cycle:
              // the Flyout's layout effect measures the row in the same commit
              if (node) rowNodes.current[index] = node
            }}
            role={checkable ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={
              checkable ? (entry.state === 'mixed' ? 'mixed' : entry.state === 'on') : undefined
            }
            aria-disabled={!entry.enabled || undefined}
            aria-haspopup={submenu ? 'menu' : undefined}
            aria-expanded={submenu ? openIndex === index : undefined}
            className={cx(
              styles.item,
              showHighlight && styles.active,
              !entry.enabled && styles.disabled,
            )}
            onPointerEnter={() => onRowPointerEnter(index, entry)}
            onClick={(e) => onRowClick(index, entry, e)}
          >
            <span className={styles.check} aria-hidden="true">
              {entry.kind === 'item' && entry.state === 'on' && <CheckIcon />}
              {entry.kind === 'item' && entry.state === 'mixed' && <MixedIcon />}
            </span>
            <span className={styles.titleText}>{entry.title}</span>
            {entry.kind === 'item' && entry.accelerator != null && (
              <span className={styles.accel}>{entry.accelerator}</span>
            )}
            {submenu && (
              <span className={styles.chevron} aria-hidden="true">
                <ChevronIcon />
              </span>
            )}
            {submenu && openIndex === index && (
              <Flyout
                submenu={entry}
                anchor={() => rowNodes.current[index] ?? null}
                depth={depth + 1}
                onCloseRoot={onCloseRoot}
                onClose={() => setOpenIndex(null)}
                selectFirst={openByKeyboard}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

interface FlyoutProps {
  submenu: ResolvedSubmenu
  /** the parent row the flyout is anchored to */
  anchor: () => HTMLDivElement | null
  depth: number
  onCloseRoot: () => void
  onClose: () => void
  selectFirst: boolean
}

/**
 * Submenu flyout, rendered in a body portal: the parent panel is a scroll
 * container (long menus scroll), so a flyout nested in the row would be
 * clipped to the panel box — unclickable when it flips or extends past the
 * panel edge. `data-menu-flyout` keeps the host's click-away handler from
 * treating clicks inside it as outside the menu tree.
 */
function Flyout({ submenu, anchor, depth, onCloseRoot, onClose, selectFirst }: FlyoutProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [items] = useState<ResolvedMenuEntry[]>(() => submenu.items())
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    const row = anchor()
    if (!el || !row) return
    const a = row.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const margin = 8
    let left = a.right + 1
    if (left + r.width > window.innerWidth - margin) left = a.left - r.width - 1
    if (left < margin) left = margin
    let top = a.top - 6
    if (top + r.height > window.innerHeight - margin) top = window.innerHeight - margin - r.height
    if (top < margin) top = margin
    setPos({ left, top })
    // position once on mount; the anchor row cannot move while the flyout is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return createPortal(
    <div
      ref={ref}
      className={styles.flyout}
      data-menu-flyout
      style={pos ? { left: pos.left, top: pos.top, visibility: 'visible' } : undefined}
    >
      <MenuList
        entries={items}
        depth={depth}
        onCloseRoot={onCloseRoot}
        onCloseSubmenu={onClose}
        autoFocus
        selectFirst={selectFirst}
      />
    </div>,
    document.body,
  )
}

function CheckIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10">
      <path
        d="M1.5 5.5 4 8l4.5-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function MixedIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10">
      <path
        d="M2 5h6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width="7" height="10" viewBox="0 0 7 10">
      <path
        d="M1.5 1.5 5.5 5l-4 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
