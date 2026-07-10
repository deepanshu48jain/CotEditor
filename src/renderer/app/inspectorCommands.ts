import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import type { CommandState } from '@renderer/commands/registry'
import { useInspectorStore, type InspectorTab } from '@renderer/app/stores/inspectorStore'
import {
  canInspectCharacter,
  showCharacterInspector,
} from '@renderer/panels/CharacterInspectorPopover'
import { showCharacterCountPanel } from '@renderer/panels/CharacterCountPanel'
import { getActiveView } from '@renderer/editor/activeView'

/**
 * View-menu commands driving the right-hand inspector (Swift:
 * WindowContentViewController). `toggleInspector` flips the sidebar; the three
 * show-pane commands open it on their tab and carry a checkmark while that pane
 * is the visible one (`isInspectorShown(pane:)`).
 */
export function registerInspectorCommands(): () => void {
  const paneState = (tab: InspectorTab): CommandState => {
    const s = useInspectorStore.getState()
    return s.visible && s.tab === tab ? 'on' : 'off'
  }

  return registerCommands({
    [Cmd.view.toggleInspector]: {
      run: () => useInspectorStore.getState().toggle(),
      state: () => (useInspectorStore.getState().visible ? 'on' : 'off'),
    },
    [Cmd.view.showDocumentInspector]: {
      run: () => useInspectorStore.getState().show('document'),
      state: () => paneState('document'),
    },
    [Cmd.view.showOutlineInspector]: {
      run: () => useInspectorStore.getState().show('outline'),
      state: () => paneState('outline'),
    },
    [Cmd.view.showWarningsInspector]: {
      run: () => useInspectorStore.getState().show('warnings'),
      state: () => paneState('warnings'),
    },
    [Cmd.text.inspectCharacter]: {
      run: () => showCharacterInspector(),
      isEnabled: () => canInspectCharacter(),
    },
    [Cmd.text.advancedCharacterCount]: {
      run: () => showCharacterCountPanel(),
      isEnabled: () => getActiveView() !== null,
    },
    // outline navigation (the DocumentArea owns the outline + editor; it listens)
    [Cmd.find.openOutlineMenu]: {
      run: () => useInspectorStore.getState().show('outline'),
      isEnabled: () => getActiveView() !== null,
    },
    [Cmd.find.selectNextOutlineItem]: {
      run: () => window.dispatchEvent(new CustomEvent('cot:outline-nav', { detail: 1 })),
      isEnabled: () => getActiveView() !== null,
    },
    [Cmd.find.selectPreviousOutlineItem]: {
      run: () => window.dispatchEvent(new CustomEvent('cot:outline-nav', { detail: -1 })),
      isEnabled: () => getActiveView() !== null,
    },
  })
}
