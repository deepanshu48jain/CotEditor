import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { Invoke } from '@shared/ipc/channels'
import { parseMultipleReplace } from '@shared/find/multipleReplace'
import { activeSession } from '@renderer/app/stores/docStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import {
  applyDefinitionToActiveSession,
  openMultipleReplacePanel,
  refreshReplacementNames,
  useMultipleReplaceStore,
} from '@renderer/find/MultipleReplacePanel'

/**
 * Find > Multiple Replace: the dynamic submenu of saved `.cotrpl` definitions
 * (selecting one batch-replaces the active document immediately, as in
 * CotEditor) plus "Manage Multiple Replace…", which opens the panel.
 */

/** Loads a saved definition by name and applies it to the active document. */
async function applySavedDefinition(name: string): Promise<void> {
  const { showHud } = useMultipleReplaceStore.getState()
  const json = (await cotInvoke(Invoke.replacementsGet, { name })) as string | null
  if (json === null) {
    showHud(`Cannot read “${name}”.`)
    return
  }
  try {
    applyDefinitionToActiveSession(parseMultipleReplace(json))
  } catch {
    showHud(`“${name}” is not a valid replacement definition.`)
  }
}

export function registerMultipleReplaceCommands(): () => void {
  // prime the definition-name cache the dynamic menu reads synchronously
  void refreshReplacementNames()

  const disposeMenu = registerDynamicMenu('multipleReplace', (): ResolvedMenuEntry[] => {
    // keep the cache fresh for the next open (menus resolve synchronously)
    void refreshReplacementNames()
    const names = useMultipleReplaceStore.getState().names
    const hasDocument = activeSession() !== null

    const entries: ResolvedMenuEntry[] = names.map((name) => ({
      kind: 'item',
      id: `multipleReplace:${name}`,
      title: name,
      enabled: hasDocument,
      onSelect: () => void applySavedDefinition(name),
    }))
    if (entries.length > 0) entries.push({ kind: 'separator' })
    entries.push({
      kind: 'item',
      id: Cmd.find.manageMultipleReplace,
      title: 'Manage Multiple Replace…',
      enabled: true,
      onSelect: () => openMultipleReplacePanel(),
    })
    return entries
  })

  const disposeCommands = registerCommands({
    [Cmd.find.manageMultipleReplace]: {
      run: () => openMultipleReplacePanel(),
    },
  })

  return () => {
    disposeMenu()
    disposeCommands()
  }
}
