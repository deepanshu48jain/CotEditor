import { useLayoutEffect, useRef, useState } from 'react'
import { memoizeMeasurer, middleTruncate } from '@shared/text/middleTruncate'

/**
 * A single-line label that truncates in the MIDDLE when it does not fit, the
 * way AppKit's `.byTruncatingMiddle` does for the file browser's filenames
 * (`Configurations` → `Config…tions`). CSS can only truncate at the end, so the
 * split is computed from text measured on a canvas.
 *
 * The element must get its width from its container (a flex item that grows, or
 * `width: 100%`) — a shrink-to-fit box would resize with its own text and never
 * settle. When measurement is unavailable (no canvas 2D context, no
 * `ResizeObserver`) the full text is rendered and the caller's
 * `text-overflow: ellipsis` takes over as an end-truncating fallback.
 */

let sharedContext: CanvasRenderingContext2D | null | undefined

function canvasContext(): CanvasRenderingContext2D | null {
  if (sharedContext === undefined) {
    try {
      sharedContext = document.createElement('canvas').getContext('2d')
    } catch {
      sharedContext = null
    }
  }
  return sharedContext
}

// widths depend only on the font and the string, so one table serves every row
const { measurer } = memoizeMeasurer((font, text) => {
  const context = canvasContext()
  if (!context) return 0
  context.font = font
  return context.measureText(text).width
})

/** the CSS `font` shorthand for an element, composed by hand where unserialized */
function fontOf(element: Element): string {
  const style = getComputedStyle(element)
  if (style.font) return style.font
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} / ${style.lineHeight} ${style.fontFamily}`
}

interface MiddleTruncatedLabelProps {
  text: string
  className?: string
  title?: string
  /** kept as the accessible name so truncation never changes what AT reads */
  ariaLabel?: string
}

export function MiddleTruncatedLabel({
  text,
  className,
  title,
  ariaLabel,
}: MiddleTruncatedLabelProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [display, setDisplay] = useState(text)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    if (!canvasContext() || typeof ResizeObserver === 'undefined') {
      setDisplay(text) // fallback: full text, clipped by CSS ellipsis
      return
    }

    let frame = 0
    let lastWidth = -1
    let lastFont = ''

    // one rAF-coalesced pass per resize burst; nothing is measured when neither
    // the available width nor the font actually moved
    const apply = () => {
      frame = 0
      const width = element.clientWidth
      const font = fontOf(element)
      if (width === lastWidth && font === lastFont) return
      lastWidth = width
      lastFont = font
      setDisplay(middleTruncate(text, width, measurer(font)))
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(apply)
    }

    const observer = new ResizeObserver(schedule)
    observer.observe(element)
    // zoom and display-scale changes keep the box width but change the metrics
    window.addEventListener('resize', schedule)
    apply() // before the first paint, so the full name never flashes

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [text])

  return (
    <span ref={ref} className={className} title={title} aria-label={ariaLabel}>
      {display}
    </span>
  )
}
