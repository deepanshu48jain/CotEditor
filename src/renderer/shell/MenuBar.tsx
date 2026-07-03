import { useEffect, useRef, useState } from 'react'
import type { ResolvedMenuEntry } from '../ui/Menu/model'
import { useMenuHost, type AnchorRect } from '../ui/Menu/MenuHost'
import styles from './MenuBar.module.css'

export interface MenuBarMenu {
  id: string
  title: string
  /** resolved lazily every time the menu opens */
  entries: () => ResolvedMenuEntry[]
}

export interface MenuBarProps {
  menus: MenuBarMenu[]
}

export function MenuBar({ menus }: MenuBarProps) {
  const { openMenu, closeMenu } = useMenuHost()
  const [openId, setOpenId] = useState<string | null>(null)
  const [focusIndex, setFocusIndex] = useState<number | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const prevFocusRef = useRef<HTMLElement | null>(null)
  // refs mirror state so pointerdown/keyup handlers see current values synchronously
  const openIdRef = useRef<string | null>(null)
  const focusIndexRef = useRef<number | null>(null)
  const menusRef = useRef(menus)
  menusRef.current = menus

  const setFocus = (index: number | null) => {
    focusIndexRef.current = index
    setFocusIndex(index)
  }

  const openFor = (index: number, opts?: { selectFirst?: boolean }) => {
    const menu = menusRef.current[index]
    const button = itemRefs.current[index]
    if (!menu || !button) return
    const r = button.getBoundingClientRect()
    const anchorRect: AnchorRect = { x: r.left, y: r.top, width: r.width, height: r.height }
    openMenu({
      entries: menu.entries(),
      anchorRect,
      placement: 'below',
      selectFirst: opts?.selectFirst,
      onClose: () => {
        openIdRef.current = null
        setOpenId(null)
      },
      onRootNav: (delta) => {
        const list = menusRef.current
        if (list.length === 0) return
        const cur = list.findIndex((m) => m.id === openIdRef.current)
        const next = ((cur === -1 ? index : cur) + delta + list.length) % list.length
        openFor(next, { selectFirst: true })
      },
    })
    openIdRef.current = menu.id
    setOpenId(menu.id)
  }

  const enterKeyboardMode = () => {
    if (menusRef.current.length === 0) return
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setFocus(0)
  }

  const exitKeyboardMode = (restore: boolean) => {
    setFocus(null)
    if (restore) prevFocusRef.current?.focus()
    prevFocusRef.current = null
  }

  const toggleKeyboardMode = () => {
    if (openIdRef.current != null) {
      closeMenu()
      exitKeyboardMode(false)
      return
    }
    if (focusIndexRef.current != null) exitKeyboardMode(true)
    else enterKeyboardMode()
  }
  const toggleRef = useRef(toggleKeyboardMode)
  toggleRef.current = toggleKeyboardMode

  // Alt tap (press + release with no other key in between) toggles menu bar focus
  useEffect(() => {
    let altPending = false
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && !e.repeat) {
        altPending = true
        e.preventDefault()
        return
      }
      altPending = false
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !altPending) return
      altPending = false
      e.preventDefault()
      toggleRef.current()
    }
    const onBlur = () => {
      altPending = false
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useEffect(() => {
    if (focusIndex != null) itemRefs.current[focusIndex]?.focus()
  }, [focusIndex])

  const onTitlePointerDown = (index: number, e: React.PointerEvent) => {
    e.preventDefault()
    const menu = menusRef.current[index]
    if (!menu) return
    if (openIdRef.current === menu.id) closeMenu()
    else openFor(index)
  }

  const onTitlePointerEnter = (index: number) => {
    const menu = menusRef.current[index]
    if (!menu) return
    if (openIdRef.current != null && openIdRef.current !== menu.id) openFor(index)
  }

  const onBarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = focusIndexRef.current
    if (i == null) return
    const count = menusRef.current.length
    if (count === 0) return
    switch (e.key) {
      case 'ArrowRight':
        setFocus((i + 1) % count)
        break
      case 'ArrowLeft':
        setFocus((i - 1 + count) % count)
        break
      case 'ArrowDown':
      case 'Enter':
      case ' ':
        openFor(i, { selectFirst: true })
        break
      case 'Escape':
        exitKeyboardMode(true)
        break
      default:
        return
    }
    e.preventDefault()
  }

  const onBarBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget
    if (next instanceof Node && barRef.current?.contains(next)) return
    focusIndexRef.current = null
    setFocusIndex(null)
  }

  return (
    <div
      ref={barRef}
      role="menubar"
      className={styles.bar}
      onKeyDown={onBarKeyDown}
      onBlur={onBarBlur}
    >
      {menus.map((menu, index) => (
        <button
          key={menu.id}
          ref={(el) => {
            itemRefs.current[index] = el
          }}
          type="button"
          role="menuitem"
          data-menu-anchor="true"
          aria-haspopup="menu"
          aria-expanded={openId === menu.id}
          tabIndex={focusIndex === index ? 0 : -1}
          className={openId === menu.id ? `${styles.item} ${styles.open}` : styles.item}
          onPointerDown={(e) => onTitlePointerDown(index, e)}
          onPointerEnter={() => onTitlePointerEnter(index)}
        >
          {menu.title}
        </button>
      ))}
    </div>
  )
}
