import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import type { ResolvedMenuEntry } from './model'
import { MenuList } from './MenuList'
import styles from './Menu.module.css'

export interface AnchorRect {
  x: number
  y: number
  width: number
  height: number
}

export interface OpenMenuOptions {
  entries: ResolvedMenuEntry[]
  anchorRect: AnchorRect
  placement: 'below' | 'right'
  onClose?: () => void
  /** ArrowLeft/Right at the root list without a submenu to enter/leave (menu bar switching) */
  onRootNav?: (delta: 1 | -1) => void
  /** pre-highlight the first enabled entry (keyboard-opened menus) */
  selectFirst?: boolean
}

interface HostState {
  token: number
  current: OpenMenuOptions | null
  openMenu: (options: OpenMenuOptions) => void
  closeMenu: () => void
}

const useHostStore = create<HostState>((set, get) => ({
  token: 0,
  current: null,
  openMenu: (options) => {
    const prev = get().current
    set((s) => ({ current: options, token: s.token + 1 }))
    prev?.onClose?.()
  },
  closeMenu: () => {
    const prev = get().current
    if (!prev) return
    set({ current: null })
    prev.onClose?.()
  },
}))

export function useMenuHost() {
  const openMenu = useHostStore((s) => s.openMenu)
  const closeMenu = useHostStore((s) => s.closeMenu)
  const menuOpen = useHostStore((s) => s.current != null)
  return { openMenu, closeMenu, menuOpen }
}

/** Mount exactly once near the app root; renders the open menu tree in a body portal. */
export function MenuHost() {
  const current = useHostStore((s) => s.current)
  const token = useHostStore((s) => s.token)
  const closeMenu = useHostStore((s) => s.closeMenu)
  if (!current) return null
  return createPortal(
    <MenuLayer key={token} options={current} onCloseRoot={closeMenu} />,
    document.body,
  )
}

function MenuLayer({
  options,
  onCloseRoot,
}: {
  options: OpenMenuOptions
  onCloseRoot: () => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const a = options.anchorRect
    const margin = 8
    let left: number
    let top: number
    if (options.placement === 'right') {
      left = a.x + a.width + 1
      top = a.y
      if (left + r.width > window.innerWidth - margin) left = a.x - r.width - 1
    } else {
      left = a.x
      top = a.y + a.height + 1
      if (top + r.height > window.innerHeight - margin) top = a.y - r.height - 1
    }
    left = Math.min(Math.max(left, margin), Math.max(margin, window.innerWidth - margin - r.width))
    top = Math.min(Math.max(top, margin), Math.max(margin, window.innerHeight - margin - r.height))
    setPos({ left, top })
  }, [options])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target
      if (!(target instanceof Node)) return
      if (rootRef.current?.contains(target)) return
      // submenu flyouts are body portals, not descendants of the root panel
      if (target instanceof Element && target.closest('[data-menu-flyout]')) return
      // menu bar titles toggle/switch themselves on pointerdown
      if (target instanceof Element && target.closest('[data-menu-anchor]')) return
      onCloseRoot()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRoot()
    }
    const close = () => onCloseRoot()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [onCloseRoot])

  return (
    <div className={styles.layer}>
      <div
        ref={rootRef}
        className={styles.rootPanel}
        style={pos ? { left: pos.left, top: pos.top, visibility: 'visible' } : undefined}
      >
        <MenuList
          entries={options.entries}
          onCloseRoot={onCloseRoot}
          onRootNav={options.onRootNav}
          autoFocus
          selectFirst={options.selectFirst}
        />
      </div>
    </div>
  )
}
