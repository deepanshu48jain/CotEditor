import { describe, expect, it } from 'vitest'
import {
  ARROW_INSET,
  resolvePopoverPosition,
  type Rect,
} from '../src/renderer/ui/Popover/popoverPosition'

/**
 * The anchored-popover geometry shared by every `<Popover>` in the app (the
 * character inspector, the find panel's regex reference and options menus, the
 * outline list): side, flip when there is no room, clamp inside the window, and
 * an arrow that keeps pointing at the anchor through all of it.
 */

const VIEWPORT = { width: 1000, height: 800 }
const PANEL = { width: 200, height: 100 }
/** a 20×16 anchor centred at (500, 408) */
const ANCHOR: Rect = { x: 490, y: 400, width: 20, height: 16 }

describe('resolvePopoverPosition — placement', () => {
  it('puts a "below" popover under the anchor, arrow on its top edge', () => {
    const pos = resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT, 'below')
    expect(pos.top).toBe(400 + 16 + 8)
    expect(pos.left).toBe(500 - 100)
    expect(pos.arrowSide).toBe('top')
  })

  it('puts an "above" popover over the anchor, arrow on its bottom edge', () => {
    const pos = resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT, 'above')
    expect(pos.top).toBe(400 - 100 - 8)
    expect(pos.arrowSide).toBe('bottom')
  })

  it('puts a "right" popover beside the anchor, arrow on its left edge', () => {
    const pos = resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT, 'right')
    expect(pos.left).toBe(490 + 20 + 8)
    expect(pos.top).toBe(408 - 50) // vertically centred on the anchor
    expect(pos.arrowSide).toBe('left')
  })

  it('defaults to "below"', () => {
    expect(resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT)).toEqual(
      resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT, 'below'),
    )
  })
})

describe('resolvePopoverPosition — flipping near an edge', () => {
  it('flips a "below" popover above when the bottom has no room', () => {
    const anchor: Rect = { x: 490, y: 760, width: 20, height: 16 }
    const pos = resolvePopoverPosition(anchor, PANEL, VIEWPORT, 'below')
    expect(pos.top).toBe(760 - 100 - 8)
    expect(pos.arrowSide).toBe('bottom')
  })

  it('flips an "above" popover below when the top has no room', () => {
    const anchor: Rect = { x: 490, y: 20, width: 20, height: 16 }
    const pos = resolvePopoverPosition(anchor, PANEL, VIEWPORT, 'above')
    expect(pos.top).toBe(20 + 16 + 8)
    expect(pos.arrowSide).toBe('top')
  })

  it('flips a "right" popover to the left when the right has no room', () => {
    const anchor: Rect = { x: 900, y: 400, width: 20, height: 16 }
    const pos = resolvePopoverPosition(anchor, PANEL, VIEWPORT, 'right')
    expect(pos.left).toBe(900 - 200 - 8)
    expect(pos.arrowSide).toBe('right')
  })
})

describe('resolvePopoverPosition — the arrow follows the anchor', () => {
  it('centres the arrow on the anchor when the panel is centred on it', () => {
    const pos = resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT, 'below')
    expect(pos.arrowOffset).toBe(100) // half the panel width
  })

  it('keeps pointing at the anchor after the panel is clamped to a window edge', () => {
    // an anchor near the left edge: the panel cannot stay centred on it
    const anchor: Rect = { x: 50, y: 400, width: 20, height: 16 }
    const pos = resolvePopoverPosition(anchor, PANEL, VIEWPORT, 'below')
    expect(pos.left).toBe(8) // clamped to the margin
    expect(pos.left + pos.arrowOffset).toBe(60) // still the anchor's centre
  })

  it('measures a side arrow down the panel instead of across it', () => {
    const pos = resolvePopoverPosition(ANCHOR, PANEL, VIEWPORT, 'right')
    expect(pos.arrowOffset).toBe(50) // half the panel height
    expect(pos.top + pos.arrowOffset).toBe(408) // the anchor's vertical centre
  })

  it('never lets the arrow grow out of a rounded corner', () => {
    const farLeft = resolvePopoverPosition(
      { x: 0, y: 400, width: 2, height: 16 },
      PANEL,
      VIEWPORT,
      'below',
    )
    expect(farLeft.arrowOffset).toBe(ARROW_INSET)

    const farRight = resolvePopoverPosition(
      { x: 998, y: 400, width: 2, height: 16 },
      PANEL,
      VIEWPORT,
      'below',
    )
    expect(farRight.arrowOffset).toBe(PANEL.width - ARROW_INSET)
  })
})

describe('resolvePopoverPosition — a panel larger than the window', () => {
  it('pins it to the margin rather than pushing it off-screen', () => {
    const pos = resolvePopoverPosition(ANCHOR, { width: 2000, height: 2000 }, VIEWPORT, 'below')
    expect(pos.left).toBe(8)
    expect(pos.top).toBe(8)
  })
})
