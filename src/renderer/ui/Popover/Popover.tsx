import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  resolvePopoverPosition,
  type ArrowSide,
  type PopoverPlacement,
  type PopoverPosition,
} from './popoverPosition'
import styles from './Popover.module.css'

export interface PopoverAnchorRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PopoverProps {
  anchorRect: PopoverAnchorRect
  placement?: PopoverPlacement
  onClose: () => void
  children?: ReactNode
  className?: string
  /** drop the pointer triangle (it is drawn by default, like an NSPopover) */
  hideArrow?: boolean
}

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

const ARROW_SIDE_CLASS: Record<ArrowSide, string | undefined> = {
  top: styles.arrowTop,
  bottom: styles.arrowBottom,
  left: styles.arrowLeft,
  right: styles.arrowRight,
}

/** Render conditionally: mounting opens the popover, unmounting closes it. */
export function Popover({
  anchorRect,
  placement = 'below',
  onClose,
  children,
  className,
  hideArrow = false,
}: PopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<PopoverPosition | null>(null)

  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos(
      resolvePopoverPosition(
        anchorRect,
        { width: r.width, height: r.height },
        { width: window.innerWidth, height: window.innerHeight },
        placement,
      ),
    )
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
      {hideArrow || pos === null ? null : <Arrow position={pos} />}
      {children}
    </div>,
    document.body,
  )
}

/** the pointer at the anchor, on whichever edge ended up facing it */
function Arrow({ position }: { position: PopoverPosition }) {
  const vertical = position.arrowSide === 'top' || position.arrowSide === 'bottom'
  return (
    <span
      aria-hidden="true"
      className={`${styles.arrow} ${ARROW_SIDE_CLASS[position.arrowSide] ?? ''}`}
      style={vertical ? { left: position.arrowOffset } : { top: position.arrowOffset }}
    />
  )
}
