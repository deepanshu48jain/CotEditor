import {
  Invoke,
  Push,
  type FindExecuteRequest,
  type FindFieldStrings,
  type FindResultReport,
} from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { getActiveView } from '@renderer/editor/activeView'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useFindStore } from '@renderer/find/findStore'
import { buildFindReport } from '@renderer/find/findBridge'
import type { FindResultItem } from '@renderer/find/findModel'
import {
  findAll,
  findNext,
  findPrevious,
  highlightAll,
  jumpToResult,
  jumpToSelection,
  openFindPanel,
  removeHighlights,
  replaceAll,
  replaceAndFindNext,
  replaceSelected,
  runIncrementalSearch,
  selectAllMatches,
  useSelectionForFind,
  useSelectionForReplace,
} from '@renderer/find/findController'

/**
 * Find-menu commands and the document window's half of the detached find panel
 * protocol. Registers every `Cmd.find.*` id owned by the text finder;
 * `find.manageMultipleReplace` (the Multiple Replace feature) and the
 * outline-navigation trio (`openOutlineMenu`, `select…OutlineItem`) belong to
 * other features and are intentionally not registered here.
 *
 * The find panel is a separate window (see `FindPanelWindow`), so this module
 * also subscribes to `find:perform` — the action the panel asked the frontmost
 * document window to run — executes it through the shared `findController`, and
 * reports the outcome back over `find:report-result`. Menu-driven finds report
 * their outcome too, so the panel's badge/result list stays in step.
 *
 * The integrator calls this once from AppShell (alongside the other
 * register…Commands) and mounts `<FindPanelHost />` next to `<MenuHost />`.
 */

const hasActiveView = () => getActiveView() !== null

type FindAction = FindExecuteRequest['action']

/**
 * Sends a find outcome to the panel window (main forwards it as `find:result`).
 * `token` echoes the panel request this answers, so the panel can discard a
 * report a newer request has already superseded; menu-driven finds raise no
 * request and pass none.
 */
function report(
  action: FindAction,
  count: number,
  items?: FindResultItem[],
  token?: number,
): void {
  const payload: FindResultReport = buildFindReport(action, count, items, token)
  void cotInvoke(Invoke.findReportResult, payload)
}

/**
 * Runs an engine action and reports its outcome to the panel. The recorded
 * result is cleared first so an action that never reaches the engine (no
 * editor, empty pattern, uncompilable regex) reports "Not found" instead of the
 * previous action's count.
 */
function runReported(action: FindAction, run: () => void, token?: number): void {
  useFindStore.getState().setLastResult(null)
  run()
  report(action, useFindStore.getState().lastResult?.count ?? 0, undefined, token)
}

/**
 * Runs one panel request against the active editor. The find/replace strings
 * always come from the request, so the panel window is the single source of
 * truth for what is searched; they are mirrored into the store because the
 * engine (and the Find menu) reads them from there.
 */
export function performFindRequest(request: FindExecuteRequest): void {
  const store = useFindStore.getState()
  if (request.findString !== store.findString) store.setFindString(request.findString)
  if (request.replaceString !== store.replaceString) store.setReplaceString(request.replaceString)
  const token = request.token

  switch (request.action) {
    case 'find-next':
      // false: the panel window keeps keyboard focus, like a key NSPanel
      runReported('find-next', () => findNext(false), token)
      return
    case 'find-previous':
      runReported('find-previous', () => findPrevious(false), token)
      return
    case 'find-all': {
      store.setLastResult(null)
      const items = findAll()
      report('find-all', items.length, items, token)
      return
    }
    case 'select-all-matches':
      runReported('select-all-matches', () => selectAllMatches(), token)
      return
    case 'highlight-all':
      runReported('highlight-all', () => highlightAll(), token)
      return
    case 'unhighlight':
      removeHighlights()
      return
    case 'replace':
      runReported('replace', () => replaceSelected(), token)
      return
    case 'replace-and-find':
      runReported('replace-and-find', () => replaceAndFindNext(false), token)
      return
    case 'replace-all':
      runReported('replace-all', () => replaceAll(), token)
      return
    case 'incremental':
      // typing the pattern away only clears the marks: nothing to report
      if (request.findString.length === 0) {
        removeHighlights()
        return
      }
      runReported('incremental', () => runIncrementalSearch(), token)
      return
    case 'jump-to':
      if (request.jump) jumpToResult(request.jump.from, request.jump.to)
      return
  }
}

export function registerFindCommands(): () => void {
  const bridge = (
    window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
  ).cot

  const disposeCommands = registerCommands({
    [Cmd.find.find]: {
      run: () => openFindPanel(),
    },
    [Cmd.find.findNext]: {
      run: () => runReported('find-next', () => findNext()),
      isEnabled: hasActiveView,
    },
    [Cmd.find.findPrevious]: {
      run: () => runReported('find-previous', () => findPrevious()),
      isEnabled: hasActiveView,
    },
    [Cmd.find.findAll]: {
      run: () => {
        openFindPanel()
        useFindStore.getState().setLastResult(null)
        const items = findAll()
        report('find-all', items.length, items)
      },
      isEnabled: hasActiveView,
    },
    [Cmd.find.selectAllMatches]: {
      run: () => runReported('select-all-matches', () => selectAllMatches()),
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
      run: () => runReported('replace', () => replaceSelected()),
      isEnabled: hasActiveView,
    },
    [Cmd.find.replaceAndFindNext]: {
      run: () => runReported('replace-and-find', () => replaceAndFindNext()),
      isEnabled: hasActiveView,
    },
    [Cmd.find.replaceAll]: {
      run: () => runReported('replace-all', () => replaceAll()),
      isEnabled: hasActiveView,
    },
    [Cmd.find.highlightAll]: {
      run: () => runReported('highlight-all', () => highlightAll()),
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

  // the panel asks this window (while it is frontmost) to run an action
  const unsubPerform = bridge.on(Push.findPerform, (payload) => {
    performFindRequest(payload as FindExecuteRequest)
  })
  // the panel's field strings changed: mirror them so the Find menu agrees
  const unsubFields = bridge.on(Push.findFieldChanged, (payload) => {
    const { find, replace } = payload as FindFieldStrings
    const store = useFindStore.getState()
    if (find !== undefined) store.setFindString(find)
    if (replace !== undefined) store.setReplaceString(replace)
  })

  return () => {
    disposeCommands()
    unsubPerform()
    unsubFields()
  }
}
