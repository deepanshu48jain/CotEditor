/** Declarative menu tree (menuSpec.ts) and command metadata shared by the menu bar, toolbar, palette, and key-bindings UI. */

/** Dynamic submenus whose items are generated at render time. */
export type DynamicMenuId =
  | 'recentDocuments'
  | 'lineEndings'
  | 'encodings'
  | 'syntaxes'
  | 'themes'
  | 'unicodeNormalization'
  | 'snippets'
  | 'multipleReplace'
  | 'scripts'
  | 'windows'

export type MenuNode =
  | MenuItemNode
  | MenuSubmenuNode
  | MenuSeparatorNode
  | MenuHeadingNode
  | MenuDynamicNode

/**
 * A command entry. Whether it is drawn is decided at resolve time by the
 * registered handler's `isVisible` (registry.ts), not by the spec: a hidden
 * item is dropped from the menu along with the separators it leaves behind.
 */
export interface MenuItemNode {
  type: 'item'
  /** command id from commandIds.ts */
  command: string
  /** overrides the command's default title in this menu */
  title?: string
}

export interface MenuSubmenuNode {
  type: 'submenu'
  title: string
  items: MenuNode[]
}

export interface MenuSeparatorNode {
  type: 'separator'
}

/**
 * A non-interactive group label inside a submenu (Swift: `HeadingMenuItem`,
 * e.g. the 'Font Type' label in Format ▸ Font and 'Orientation'/'Direction' in
 * Format ▸ Writing Direction). Drawn small and gray; never selectable.
 */
export interface MenuHeadingNode {
  type: 'heading'
  title: string
}

export interface MenuDynamicNode {
  type: 'dynamic'
  id: DynamicMenuId
  /** section is inlined into the parent menu (no submenu) when true */
  inline?: boolean
}

export interface TopLevelMenu {
  /** stable id, e.g. 'file', 'edit' */
  id: string
  title: string
  items: MenuNode[]
}

/**
 * Accelerator string format (Windows conventions, Cmd mapped to Ctrl):
 *   'Ctrl+N', 'Ctrl+Shift+S', 'Alt+Ctrl+V', 'F11', 'Ctrl+Plus'
 * Modifier order: Ctrl, Alt, Shift. Key names: single upper-case char,
 * 'F1'..'F12', 'Escape', 'Enter', 'Backspace', 'Delete', 'Tab', 'Space',
 * 'ArrowUp/Down/Left/Right', 'Plus', 'Minus', 'Comma', 'Period', 'Slash',
 * 'Backslash', 'BracketLeft', 'BracketRight', 'Backquote', 'Quote'.
 */
export type AcceleratorString = string

export interface CommandSpec {
  id: string
  /** menu title, may end with … for dialog-opening commands */
  title: string
  accelerator?: AcceleratorString
  /** search keywords for the Quick Actions palette */
  keywords?: string[]
}
