import type { DynamicMenuId, MenuNode, TopLevelMenu } from './types'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import type { MenuBarMenu } from '@renderer/shell/MenuBar'
import { COMMAND_TITLES } from './commandTitles'
import { Cmd } from './commandIds'
import { effectiveAccelerator } from './keymap'
import {
  commandHasState,
  commandState,
  executeCommand,
  isCommandEnabled,
  isCommandVisible,
} from './registry'
import { getSetting } from '@renderer/app/stores/settingsStore'

/** Dynamic submenu providers (line endings, encodings, syntaxes, themes, ...) registered per phase. */
export type DynamicMenuProvider = () => ResolvedMenuEntry[]

const dynamicProviders = new Map<DynamicMenuId, DynamicMenuProvider>()

export function registerDynamicMenu(id: DynamicMenuId, provider: DynamicMenuProvider): () => void {
  dynamicProviders.set(id, provider)
  return () => {
    if (dynamicProviders.get(id) === provider) dynamicProviders.delete(id)
  }
}

/** resolve a dynamic menu's entries directly (status-bar popups reuse the menu providers) */
export function dynamicMenuEntries(id: DynamicMenuId): ResolvedMenuEntry[] {
  return dynamicProviders.get(id)?.() ?? []
}

const DYNAMIC_TITLES: Record<DynamicMenuId, string> = {
  recentDocuments: 'Open Recent',
  lineEndings: 'Line Endings',
  encodings: 'Text Encoding',
  syntaxes: 'Syntax',
  themes: 'Theme',
  unicodeNormalization: 'Unicode Normalizations',
  snippets: 'Insert Snippet',
  multipleReplace: 'Multiple Replace',
  scripts: 'Script',
  windows: 'Window',
}

/** titles that depend on app state, recomputed on every menu open (Swift: validation renames the item) */
const DYNAMIC_COMMAND_TITLES: Record<string, () => string> = {
  [Cmd.view.toggleSplitOrientation]: () =>
    getSetting('splitViewVertical') ? 'Stack Editors Horizontally' : 'Stack Editors Vertically',
}

function resolveItem(command: string, titleOverride?: string): ResolvedMenuEntry {
  return {
    kind: 'item',
    id: command,
    title: titleOverride ?? DYNAMIC_COMMAND_TITLES[command]?.() ?? COMMAND_TITLES[command] ?? command,
    accelerator: effectiveAccelerator(command),
    enabled: isCommandEnabled(command),
    state: commandHasState(command) ? commandState(command) : undefined,
    onSelect: () => void executeCommand(command),
  }
}

/**
 * Drop the separators and group headings left dangling by hidden items: no
 * leading or trailing separator, never two in a row (Swift: NSMenu hides
 * adjacent separators), and no heading whose whole group went away.
 */
function tidySeparators(entries: ResolvedMenuEntry[]): ResolvedMenuEntry[] {
  const tidied: ResolvedMenuEntry[] = []
  for (const entry of entries) {
    if (entry.kind === 'separator') {
      let previous = tidied[tidied.length - 1]
      // a heading directly before this separator labels an empty group
      if (previous?.kind === 'header') {
        tidied.pop()
        previous = tidied[tidied.length - 1]
      }
      if (previous === undefined || previous.kind === 'separator') continue
      tidied.push(entry)
      continue
    }
    // two headings in a row means the first one's group is gone
    if (entry.kind === 'header' && tidied[tidied.length - 1]?.kind === 'header') tidied.pop()
    tidied.push(entry)
  }
  while (tidied.length > 0) {
    const last = tidied[tidied.length - 1]!
    if (last.kind !== 'separator' && last.kind !== 'header') break
    tidied.pop()
  }
  return tidied
}

function resolveNodes(nodes: MenuNode[]): ResolvedMenuEntry[] {
  const entries: ResolvedMenuEntry[] = []
  for (const node of nodes) {
    switch (node.type) {
      case 'item':
        // commands hidden by their handler leave the menu entirely
        if (isCommandVisible(node.command)) entries.push(resolveItem(node.command, node.title))
        break
      case 'separator':
        entries.push({ kind: 'separator' })
        break
      case 'heading':
        entries.push({ kind: 'header', title: node.title })
        break
      case 'submenu': {
        // resolved eagerly so a submenu emptied by hidden items disappears too
        const items = resolveNodes(node.items)
        if (items.length === 0) break
        entries.push({
          kind: 'submenu',
          id: `submenu:${node.title}`,
          title: node.title,
          enabled: true,
          items: () => items,
        })
        break
      }
      case 'dynamic': {
        const provider = dynamicProviders.get(node.id)
        if (node.inline) {
          if (provider) entries.push(...provider())
        } else {
          entries.push({
            kind: 'submenu',
            id: `dynamic:${node.id}`,
            title: DYNAMIC_TITLES[node.id],
            enabled: provider !== undefined,
            items: () => provider?.() ?? [],
          })
        }
        break
      }
    }
  }
  return tidySeparators(entries)
}

/** MENU_SPEC -> MenuBar model; entries resolve lazily on every menu open. */
export function resolveMenus(spec: TopLevelMenu[]): MenuBarMenu[] {
  return spec.map((menu) => ({
    id: menu.id,
    title: menu.title,
    entries: () => resolveNodes(menu.items),
  }))
}
