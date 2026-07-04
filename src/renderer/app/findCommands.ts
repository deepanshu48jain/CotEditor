import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { getActiveView } from '@renderer/editor/activeView'
import { useFindStore } from '@renderer/find/findStore'
import {
  findAll,
  findNext,
  findPrevious,
  highlightAll,
  jumpToSelection,
  openFindPanel,
  removeHighlights,
  replaceAll,
  replaceAndFindNext,
  replaceSelected,
  selectAllMatches,
  useSelectionForFind,
  useSelectionForReplace,
} from '@renderer/find/findController'

/**
 * Find-menu commands (Phase 6). Registers every `Cmd.find.*` id owned by the
 * text finder; `find.manageMultipleReplace` (the Multiple Replace feature) and
 * the outline-navigation trio (`openOutlineMenu`, `select…OutlineItem`) belong
 * to other features and are intentionally not registered here.
 *
 * The integrator calls this once from AppShell (alongside the other
 * register…Commands) and mounts `<FindPanelHost />` next to `<MenuHost />`.
 */

const hasActiveView = () => getActiveView() !== null

export function registerFindCommands(): () => void {
  return registerCommands({
    [Cmd.find.find]: {
      run: () => openFindPanel(),
    },
    [Cmd.find.findNext]: {
      run: () => {
        findNext()
      },
      isEnabled: hasActiveView,
    },
    [Cmd.find.findPrevious]: {
      run: () => {
        findPrevious()
      },
      isEnabled: hasActiveView,
    },
    [Cmd.find.findAll]: {
      run: () => {
        openFindPanel()
        findAll()
      },
      isEnabled: hasActiveView,
    },
    [Cmd.find.selectAllMatches]: {
      run: () => selectAllMatches(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.useSelectionForFind]: {
      run: () => useSelectionForFind(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.useSelectionForReplace]: {
      run: () => useSelectionForReplace(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.jumpToSelection]: {
      run: () => jumpToSelection(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.replace]: {
      run: () => {
        replaceSelected()
      },
      isEnabled: hasActiveView,
    },
    [Cmd.find.replaceAndFindNext]: {
      run: () => replaceAndFindNext(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.replaceAll]: {
      run: () => replaceAll(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.highlightAll]: {
      run: () => highlightAll(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.removeHighlights]: {
      run: () => removeHighlights(),
      isEnabled: hasActiveView,
    },
    [Cmd.find.gotoLine]: {
      run: () => useFindStore.getState().showGoToLine(),
      isEnabled: hasActiveView,
    },
  })
}
