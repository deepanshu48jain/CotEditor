import { useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import type { OutlineItem } from '@shared/syntax/highlightParser'
import { Cmd } from '@renderer/commands/commandIds'
import { executeCommand } from '@renderer/commands/registry'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import { Popover } from '@renderer/ui/Popover/Popover'
import styles from './NavigationBar.module.css'

/**
 * The 24px navigation bar above the editor (Swift: NavigationBar.swift).
 *
 * Left: a close-split-editor button (enabled when `onCloseSplit` is supplied
 * and more than one pane exists). Middle: previous/next outline chevrons and an
 * outline picker button showing the current item's title; the picker opens a
 * popover list of the whole outline. Right: a split-editor button (enabled when
 * `onSplit` is supplied).
 *
 * Outline data flows in from the parent: `items` is the parsed outline for the
 * active document and `currentIndex` is the item at the caret (or -1). Use
 * {@link outlineIndexAtLocation} to compute `currentIndex` from a caret offset.
 *
 * The middle slot has upstream's three states: the chevrons and picker when
 * there are items, "Extracting Outline…" while a slow parse is still running,
 * and nothing at all for a document that simply has no outline.
 */

export interface NavigationBarProps {
  items: OutlineItem[]
  /** index of the outline item at the caret, or -1 when before the first item */
  currentIndex: number
  onSelectItem: (range: [number, number]) => void
  /**
   * whether outline extraction is still running and has been for long enough to
   * say so; only consulted when `items` is empty (Swift: `isLongExtraction`)
   */
  isExtracting?: boolean
  /** whether the close-split button is available (more than one pane exists) */
  canClose?: boolean
  /** close this pane's split editor; when omitted the button stays disabled */
  onCloseSplit?: () => void
  /** add a split editor after this pane; when omitted the button stays disabled */
  onSplit?: () => void
}

/**
 * The index of the outline item containing `location`, mirroring CotEditor's
 * `item(at:)`: the last non-separator item whose range starts at or before the
 * location. Returns -1 when the location precedes every item.
 */
export function outlineIndexAtLocation(items: OutlineItem[], location: number): number {
  let index = -1
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (!item || item.kind === 'separator') continue
    if (item.range[0] <= location) index = i
    else break
  }
  return index
}

/**
 * Which of upstream's three middle-slot states the bar is in. `nil` items —
 * "not parsed yet" — reach us as an empty list plus `isExtracting`, so an
 * outline that is genuinely empty and one that is still being extracted stay
 * distinguishable (Swift: `items` vs `isLongExtraction`).
 */
export function outlineBarState(
  itemCount: number,
  isExtracting: boolean,
): 'outline' | 'extracting' | 'empty' {
  if (itemCount > 0) return 'outline'
  return isExtracting ? 'extracting' : 'empty'
}

/**
 * Whether the divider between the close-split button and the outline controls
 * is visible. It separates two things, so it needs both: upstream's
 * `splitState.canClose && outlineNavigator.items?.isEmpty == false`.
 */
export function showsNavigationDivider(canCloseSplit: boolean, itemCount: number): boolean {
  return canCloseSplit && itemCount > 0
}

function isSeparator(item: OutlineItem): boolean {
  return item.kind === 'separator'
}

function isEmphasized(item: OutlineItem): boolean {
  return item.kind === 'container' || item.kind === 'mark'
}

function findAdjacent(items: OutlineItem[], from: number, delta: 1 | -1): number {
  for (let i = from + delta; i >= 0 && i < items.length; i += delta) {
    const item = items[i]
    if (item && !isSeparator(item)) return i
  }
  return -1
}

function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function NavigationBar({
  items,
  currentIndex,
  onSelectItem,
  isExtracting = false,
  canClose = false,
  onCloseSplit,
  onSplit,
}: NavigationBarProps) {
  const pickerRef = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const { openMenu } = useMenuHost()
  const vertical = useSettingsStore((s) => s.settings.splitViewVertical)

  const state = outlineBarState(items.length, isExtracting)
  const hasOutline = state === 'outline'
  const prevIndex = findAdjacent(items, currentIndex, -1)
  const nextIndex = findAdjacent(items, currentIndex < 0 ? -1 : currentIndex, 1)
  const current =
    currentIndex >= 0 && currentIndex < items.length && !isSeparator(items[currentIndex]!)
      ? items[currentIndex]!
      : undefined

  const jumpTo = (index: number): void => {
    const item = items[index]
    if (item) onSelectItem(item.range)
  }

  const togglePicker = (): void => {
    setAnchor((prev) => (prev ? null : (pickerRef.current?.getBoundingClientRect() ?? null)))
  }

  // right-click on the split button offers the stack-orientation toggle
  // (Swift: NavigationBar's contextMenu on the Split Editor button)
  const onSplitContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    openMenu({
      entries: [
        {
          kind: 'item',
          id: 'nav:toggleSplitOrientation',
          title: vertical ? 'Stack Editors Horizontally' : 'Stack Editors Vertically',
          enabled: true,
          onSelect: () => void executeCommand(Cmd.view.toggleSplitOrientation),
        },
      ],
      anchorRect: { x: event.clientX, y: event.clientY, width: 0, height: 0 },
      placement: 'below',
    })
  }

  // the close button keeps its space but hides while unsplit
  const canCloseSplit = canClose && Boolean(onCloseSplit)
  const closeVisibility = { visibility: canCloseSplit ? undefined : ('hidden' as const) }

  return (
    <div className={styles.bar} role="toolbar" aria-label="Navigation Bar">
      <button
        type="button"
        className={styles.iconButton}
        style={closeVisibility}
        disabled={!onCloseSplit || !canClose}
        onClick={onCloseSplit}
        title="Close split editor"
        aria-label="Close Split Editor"
      >
        <CloseIcon />
      </button>

      {/* the divider separates the close button from the outline controls, so it
          shows only when both are there — and fades rather than unmounts, so
          neither neighbour shifts (Swift: .opacity on the Divider) */}
      <span
        className={styles.divider}
        style={{ opacity: showsNavigationDivider(canCloseSplit, items.length) ? 1 : 0 }}
      />

      {hasOutline ? (
        <div className={styles.outlineNav}>
          <button
            type="button"
            className={styles.iconButton}
            disabled={prevIndex < 0}
            onClick={() => jumpTo(prevIndex)}
            title="Jump to previous outline item"
            aria-label="Previous Outline Item"
          >
            <ChevronIcon direction="up" />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            disabled={nextIndex < 0}
            onClick={() => jumpTo(nextIndex)}
            title="Jump to next outline item"
            aria-label="Next Outline Item"
          >
            <ChevronIcon direction="down" />
          </button>
          <button
            ref={pickerRef}
            type="button"
            className={styles.picker}
            data-popover-anchor="true"
            aria-haspopup="listbox"
            aria-expanded={anchor != null}
            onClick={togglePicker}
            title="Outline Menu"
          >
            {/* upstream always emphasises the current item in the picker's
                label, whatever the item's own outline style is */}
            <span className={cx(styles.pickerTitle, styles.bold)}>{current?.title ?? ''}</span>
            <ChevronIcon direction="expand" />
          </button>
        </div>
      ) : state === 'extracting' ? (
        <span className={styles.extracting}>Extracting Outline…</span>
      ) : null}

      <span className={styles.spacer} />

      <button
        type="button"
        className={styles.iconButton}
        disabled={!onSplit}
        onClick={onSplit}
        onContextMenu={onSplitContextMenu}
        title="Split editor"
        aria-label="Split Editor"
      >
        <SplitIcon vertical={vertical} />
      </button>

      {anchor && hasOutline && (
        <Popover
          anchorRect={{ x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height }}
          placement="below"
          onClose={() => setAnchor(null)}
          className={styles.popover}
        >
          <ul className={styles.list} role="listbox" aria-label="Outline">
            {items.map((item, i) =>
              isSeparator(item) ? (
                <li key={i} className={styles.listDivider} role="separator" />
              ) : (
                <li key={i} role="option" aria-selected={i === currentIndex}>
                  <button
                    type="button"
                    className={cx(
                      styles.row,
                      i === currentIndex && styles.current,
                      isEmphasized(item) && styles.bold,
                    )}
                    style={{ paddingLeft: 10 + item.indent * 12 }}
                    onClick={() => {
                      onSelectItem(item.range)
                      setAnchor(null)
                    }}
                  >
                    {item.title}
                  </button>
                </li>
              ),
            )}
          </ul>
        </Popover>
      )}
    </div>
  )
}

function CloseIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M3 3l6 6M9 3l-6 6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}

function ChevronIcon({ direction }: { direction: 'up' | 'down' | 'expand' }) {
  // the outline picker is a macOS pop-up button, so it carries the same up/down
  // chevron pair as the toolbar's syntax picker — not a single disclosure arrow
  if (direction === 'expand') {
    return (
      <svg width="7" height="10" viewBox="0 0 9 13" aria-hidden="true" className={styles.expandGlyph}>
        <path
          d="M2 4.5L4.5 2L7 4.5M2 8.5L4.5 11L7 8.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    )
  }
  const d = direction === 'up' ? 'M2.5 7.5L6 4l3.5 3.5' : 'M2.5 4.5L6 8l3.5-3.5'
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  )
}

/**
 * Upstream's `split.add` template asset: a rounded square split by a horizontal
 * line with a small plus in the lower half. Rotated -90° in vertical mode, the
 * same way upstream rotates the whole button (Swift: .rotationEffect).
 */
function SplitIcon({ vertical }: { vertical: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 11 11"
      aria-hidden="true"
      style={vertical ? { transform: 'rotate(-90deg)' } : undefined}
    >
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <line x1="4" y1="7.5" x2="7" y2="7.5" />
        <line x1="5.5" y1="6" x2="5.5" y2="9" />
        <line x1="0" y1="4.5" x2="11" y2="4.5" />
        <rect rx="2" width="10" height="10" x="0.5" y="0.5" />
      </g>
    </svg>
  )
}
