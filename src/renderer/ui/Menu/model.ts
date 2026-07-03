/** Resolved menu model consumed by the Menu/MenuBar components (spec- and registry-agnostic). */

export type ResolvedMenuEntry = ResolvedMenuItem | ResolvedSubmenu | ResolvedSeparator | ResolvedSectionHeader

export interface ResolvedMenuItem {
  kind: 'item'
  id: string
  title: string
  /** display form, e.g. '⌃⇧S' is NOT used — Windows text form 'Ctrl+Shift+S' */
  accelerator?: string
  enabled: boolean
  /** presence marks the item checkable (menuitemcheckbox); undefined = plain action */
  state?: 'on' | 'mixed' | 'off'
  onSelect: () => void
}

export interface ResolvedSubmenu {
  kind: 'submenu'
  id: string
  title: string
  enabled: boolean
  /** resolved lazily each time the submenu opens */
  items: () => ResolvedMenuEntry[]
}

export interface ResolvedSeparator {
  kind: 'separator'
}

/** small gray non-interactive heading, e.g. the 'Font Type' heading in Format > Font */
export interface ResolvedSectionHeader {
  kind: 'header'
  title: string
}
