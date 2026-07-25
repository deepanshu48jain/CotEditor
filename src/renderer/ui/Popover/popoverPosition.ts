/**
 * Where an anchored popover lands, and where its pointer goes — the geometry of
 * an AppKit `NSPopover`: it sits on the requested side of the anchor, flips to
 * the opposite side when that side has no room, is then clamped inside the
 * window, and keeps its arrow pointing at the anchor's centre throughout.
 *
 * Pure (no DOM, no React) so the flip/clamp rules are unit-testable.
 */

export type PopoverPlacement = 'below' | 'above' | 'right'

/** the popover edge the arrow grows from — the one facing the anchor */
export type ArrowSide = 'top' | 'bottom' | 'left' | 'right'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export interface PopoverPosition {
  left: number
  top: number
  arrowSide: ArrowSide
  /** along the arrow's edge: from the panel's left (top/bottom) or top (left/right) */
  arrowOffset: number
}

/** how far the panel stays from the window edge */
const MARGIN = 8
/** the space the arrow occupies between anchor and panel */
const GAP = 8
/**
 * How far from a corner the arrow must stay: half its base plus the corner
 * radius, so it never grows out of a rounded corner.
 */
export const ARROW_INSET = 14

export function resolvePopoverPosition(
  anchor: Rect,
  panel: Size,
  viewport: Size,
  placement: PopoverPlacement = 'below',
): PopoverPosition {
  let left: number
  let top: number
  let arrowSide: ArrowSide

  if (placement === 'right') {
    left = anchor.x + anchor.width + GAP
    top = anchor.y + anchor.height / 2 - panel.height / 2
    arrowSide = 'left'
    if (left + panel.width > viewport.width - MARGIN) {
      left = anchor.x - panel.width - GAP
      arrowSide = 'right'
    }
  } else if (placement === 'above') {
    left = anchor.x + anchor.width / 2 - panel.width / 2
    top = anchor.y - panel.height - GAP
    arrowSide = 'bottom'
    if (top < MARGIN) {
      top = anchor.y + anchor.height + GAP
      arrowSide = 'top'
    }
  } else {
    left = anchor.x + anchor.width / 2 - panel.width / 2
    top = anchor.y + anchor.height + GAP
    arrowSide = 'top'
    if (top + panel.height > viewport.height - MARGIN) {
      top = anchor.y - panel.height - GAP
      arrowSide = 'bottom'
    }
  }

  left = clamp(left, MARGIN, Math.max(MARGIN, viewport.width - MARGIN - panel.width))
  top = clamp(top, MARGIN, Math.max(MARGIN, viewport.height - MARGIN - panel.height))

  // measured from the clamped panel origin, so the arrow still points at the
  // anchor after the panel has been nudged away from a window edge
  const vertical = arrowSide === 'top' || arrowSide === 'bottom'
  const target = vertical ? anchor.x + anchor.width / 2 - left : anchor.y + anchor.height / 2 - top
  const span = vertical ? panel.width : panel.height
  const arrowOffset = clamp(target, ARROW_INSET, Math.max(ARROW_INSET, span - ARROW_INSET))

  return { left, top, arrowSide, arrowOffset }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
