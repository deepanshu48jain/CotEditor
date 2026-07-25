import { Invoke } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { activeMeta } from '@renderer/app/stores/docStore'
import { getSetting } from '@renderer/app/stores/settingsStore'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { syntaxMenuNames } from '@shared/syntax/syntaxMenu'

/** menu title for the "clear syntax" choice (Swift: none-style menu item) */
const NONE_SYNTAX_TITLE = 'None'

/**
 * Format › Syntax and Format › Theme dynamic menus plus Reset Syntax Analysis.
 *
 * - Syntax menu: "None" + separator + every installed syntax (alphabetical),
 *   a checkmark on the active document's syntax; selecting reassigns the
 *   document syntax (per-document, nothing persisted).
 * - Theme menu: every installed theme, a checkmark on `settings.theme`;
 *   selecting persists `settings.theme` (which applies the theme CSS vars).
 * - Reset Syntax Analysis: re-applies the current syntax to force a re-parse.
 */
export function registerSyntaxThemeCommands(): () => void {
  const disposeSyntaxes = registerDynamicMenu('syntaxes', (): ResolvedMenuEntry[] => {
    const { syntaxNames } = useSyntaxThemeStore.getState()
    const meta = activeMeta()
    const docId = meta?.docId ?? null
    const activeName = meta?.syntaxName ?? null
    const hasDocument = docId !== null

    const assign = (name: string | null): void => {
      if (docId === null) return
      useSyntaxThemeStore.getState().setDocumentSyntax(docId, name)
    }

    const entries: ResolvedMenuEntry[] = [
      {
        kind: 'item',
        id: 'syntax:none',
        title: NONE_SYNTAX_TITLE,
        enabled: hasDocument,
        state: activeName === null ? 'on' : 'off',
        onSelect: () => assign(null),
      },
      { kind: 'separator' },
    ]

    const menuNames = syntaxMenuNames(
      syntaxNames,
      getSetting('hiddenSyntaxes'),
      getSetting('syntaxOrder'),
      activeName,
    )
    for (const name of menuNames) {
      entries.push({
        kind: 'item',
        id: `syntax:${name}`,
        title: name,
        enabled: hasDocument,
        state: activeName === name ? 'on' : 'off',
        onSelect: () => assign(name),
      })
    }

    entries.push(
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'syntax:customize',
        title: 'Customize Syntax Menu…',
        enabled: true,
        // no `state`: this is a plain action, not a checkable choice (upstream's
        // item carries no state either), so it must not render as a checkbox
        // the syntax list lives in the Format pane (Swift: SyntaxSettingsView)
        onSelect: () => void cotInvoke(Invoke.appOpenSettings, { pane: 'format' }),
      },
    )

    return entries
  })

  const disposeThemes = registerDynamicMenu('themes', (): ResolvedMenuEntry[] => {
    const { themeNames } = useSyntaxThemeStore.getState()
    const activeTheme = getSetting('theme')

    return [...themeNames].sort((a, b) => a.localeCompare(b)).map((name) => ({
      kind: 'item',
      id: `theme:${name}`,
      title: name,
      enabled: true,
      state: name === activeTheme ? 'on' : 'off',
      onSelect: () => useSyntaxThemeStore.getState().setActiveTheme(name),
    }))
  })

  const disposeCommands = registerCommands({
    [Cmd.format.resetSyntaxAnalysis]: {
      run: () => {
        const meta = activeMeta()
        if (!meta) return
        // re-applying the same syntax forces the syntax controller to re-parse
        useSyntaxThemeStore.getState().setDocumentSyntax(meta.docId, meta.syntaxName)
      },
      isEnabled: () => activeMeta() !== null,
    },
  })

  return () => {
    disposeSyntaxes()
    disposeThemes()
    disposeCommands()
  }
}
