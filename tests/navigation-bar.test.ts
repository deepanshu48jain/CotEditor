import { describe, expect, it } from 'vitest'
import { outlineBarState, showsNavigationDivider } from '@renderer/shell/NavigationBar'

/**
 * The navigation bar's two upstream conditions (Swift: NavigationBar.swift).
 * The bar itself is a React component and the suite runs in a node environment,
 * so the conditions live as pure helpers and are exercised here directly.
 */

describe('outlineBarState', () => {
  it('shows the outline controls whenever there are items', () => {
    expect(outlineBarState(3, false)).toBe('outline')
  })

  it('still shows them when a re-parse is in flight, so they do not flicker', () => {
    expect(outlineBarState(3, true)).toBe('outline')
  })

  it('announces a slow extraction instead of looking empty', () => {
    expect(outlineBarState(0, true)).toBe('extracting')
  })

  it('shows nothing for a document that simply has no outline', () => {
    expect(outlineBarState(0, false)).toBe('empty')
  })
})

describe('showsNavigationDivider', () => {
  it('shows only when it has something on both sides', () => {
    expect(showsNavigationDivider(true, 3)).toBe(true)
  })

  it('hides when the split cannot be closed, even with an outline', () => {
    expect(showsNavigationDivider(false, 3)).toBe(false)
  })

  // also covers the extracting state: the "Extracting Outline…" label reports
  // an empty item count, and it is not an outline control to separate from
  it('hides when there is no outline, even in a closable split', () => {
    expect(showsNavigationDivider(true, 0)).toBe(false)
  })
})
