import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import styles from './Popover.module.css'

export interface PopoverAnchorRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PopoverProps {
  anchorRect: PopoverAnchorRect
  placement?: 'below' | 'above' | 'right'
  onClose: () => void
  children?: ReactNode
  className?: string
}

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/** Render conditionally: mounting opens the popover, unmounting closes it. */
export function Popover({ anchorRect, placement = 'below', onClose, children, className }: PopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const a = anchorRect
    const margin = 8
    const gap = 6
    let left: number
    let top: number
    if (placement === 'right') {
      left = a.x + a.width + gap
      top = a.y
      if (left + r.width > window.innerWidth - margin) left = a.x - r.width - gap
    } else if (placement === 'above') {
      left = a.x + a.width / 2 - r.width / 2
      top = a.y - r.height - gap
      if (top < margin) top = a.y + a.height + gap
    } else {
      left = a.x + a.width / 2 - r.width / 2
      top = a.y + a.height + gap
      if (top + r.height > window.innerHeight - margin) top = a.y - r.height - gap
    }
    left = Math.min(Math.max(left, margin), Math.max(margin, window.innerWidth - margin - r.width))
    top = Math.min(Math.max(top, margin), Math.max(margin, window.innerHeight - margin - r.height))
    setPos({ left, top })
  }, [anchorRect, placement])

  // basic focus trap: focus first focusable on open, restore on close
  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel = panelRef.current
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE)
    const target = first ?? panel
    target?.focus()
    return () => {
      prev?.focus()
    }
  }, [])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target)) return
      // let toggle buttons handle their own open/close
      if (target instanceof Element && target.closest('[data-popover-anchor]')) return
      onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const close = () => onClose()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', close)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      tabIndex={-1}
      className={className ? `${styles.popover} ${className}` : styles.popover}
      style={pos ? { left: pos.left, top: pos.top, visibility: 'visible' } : undefined}
    >
      {children}
    </div>,
    document.body,
  )
}
