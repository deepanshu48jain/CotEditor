import type { StateCommand } from '@codemirror/state'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands, type CommandHandler } from '@renderer/commands/registry'
import { getActiveView } from '@renderer/editor/activeView'
import {
  selectColumnDown,
  selectColumnUp,
  selectLine,
  splitSelectionByLines,
} from '@renderer/editor/cm/lineCommands'
import { useDocStore } from '@renderer/app/stores/docStore'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import {
  focusPaneView,
  focusedKey,
  paneIdFor,
  paneKeys,
  useSplitStore,
} from '@renderer/editor/splitStore'

/**
 * Phase 5 editor + split-view commands.
 *
 * The text commands wrap pure {@link StateCommand}s that run against whichever
 * pane last had focus (see {@link getActiveView}). The split commands mutate the
 * per-document {@link useSplitStore} layout (add / close a pane, cycle focus) and
 * flip the global `splitViewVertical` orientation.
 */

/** Runs a StateCommand against the active view; an EditorView satisfies its target shape. */
function runOnActiveView(command: StateCommand): boolean {
  const view = getActiveView()
  if (!view) return false
  const handled = command(view)
  if (handled) view.focus()
  return handled
}

function editorCommand(command: StateCommand): CommandHandler {
  return {
    run: () => {
      runOnActiveView(command)
    },
    isEnabled: () => getActiveView() !== null,
  }
}

function activeDocId(): string | null {
  return useDocStore.getState().activeDocId
}

/** Number of panes the active document is currently split into (0 with no document). */
function activePaneCount(): number {
  const docId = activeDocId()
  return docId ? paneKeys(docId).length : 0
}

/** Move focus to the next (`delta = 1`) or previous (`-1`) pane, wrapping around. */
function cycleFocus(delta: 1 | -1): void {
  const docId = activeDocId()
  if (!docId) return
  const keys = paneKeys(docId)
  if (keys.length <= 1) return
  const index = keys.indexOf(focusedKey(docId))
  const nextKey = keys[(index + delta + keys.length) % keys.length]!
  useSplitStore.getState().setFocused(docId, nextKey)
  focusPaneView(paneIdFor(docId, nextKey))
}

export function registerEditorCommands(): () => void {
  return registerCommands({
    [Cmd.edit.splitSelectionByLines]: editorCommand(splitSelectionByLines),
    [Cmd.edit.selectLine]: editorCommand(selectLine),
    [Cmd.edit.selectColumnUp]: editorCommand(selectColumnUp),
    [Cmd.edit.selectColumnDown]: editorCommand(selectColumnDown),

    [Cmd.view.splitEditor]: {
      run: () => {
        const docId = activeDocId()
        if (docId) useSplitStore.getState().addPane(docId)
      },
      isEnabled: () => activeDocId() !== null,
    },
    [Cmd.view.closeSplitEditor]: {
      run: () => {
        const docId = activeDocId()
        if (docId) useSplitStore.getState().closePane(docId)
      },
      isEnabled: () => activePaneCount() > 1,
    },
    [Cmd.view.toggleSplitOrientation]: {
      run: () => setSetting('splitViewVertical', !getSetting('splitViewVertical')),
    },
    [Cmd.view.focusNextEditor]: {
      run: () => cycleFocus(1),
      isEnabled: () => activePaneCount() > 1,
    },
    [Cmd.view.focusPreviousEditor]: {
      run: () => cycleFocus(-1),
      isEnabled: () => activePaneCount() > 1,
    },
  })
}
