import type {
  FindAction,
  FindExecuteRequest,
  FindResultItem as IpcFindResultItem,
  FindResultReport,
} from '@shared/ipc/channels'
import type { FindResultItem } from './findModel'

/**
 * Pure glue between the detached find panel window and a document window: the
 * request the panel sends over `find:execute` and the report the document
 * window sends back over `find:report-result`.
 *
 * Deliberately free of zustand / CodeMirror / DOM imports so the round-trip
 * mapping is unit-testable headlessly (tests/find-panel-bridge.test.ts).
 */

/** actions whose result counts replacements rather than matches */
const REPLACE_ACTIONS = new Set<FindAction>(['replace', 'replace-and-find', 'replace-all'])

export function isReplaceAction(action: FindAction): boolean {
  return REPLACE_ACTIONS.has(action)
}

/**
 * The short result message CotEditor shows inside the find/replace field, from
 * `FindResult+Localization.swift` and the TextFind string table:
 *
 *   FindResult.find.message      zero "Not found" / one "%lld match" / other "%lld matches"
 *   FindResult.replace.message   zero "Not replaced" / other "%lld replaced"
 *
 * Upstream picks `positionMessage ?? message`, where the position message
 * ("%1$lld/%2$lld", e.g. "2/4") only exists once a *current match index* is
 * known. Our report carries a count and no index, so every searching action —
 * stepping included — falls back to `message`, which is also what makes the
 * live/incremental path and Find Next agree on one wording.
 */
export function findResultSummary(action: FindAction, count: number): string {
  if (isReplaceAction(action)) {
    return count === 0 ? 'Not replaced' : `${count} replaced`
  }
  if (count === 0) return 'Not found'
  return count === 1 ? '1 match' : `${count} matches`
}

/** Flattens a result row's colored segments back to its plain line text. */
export function resultItemLineText(item: FindResultItem): string {
  return item.segments.map((segment) => segment.text).join('')
}

/** Maps the renderer's rich Find All rows to the IPC rows the panel renders. */
export function toReportItems(items: readonly FindResultItem[]): IpcFindResultItem[] {
  return items.map((item) => ({
    line: item.lineNumber,
    from: item.from,
    to: item.to,
    lineText: resultItemLineText(item),
  }))
}

/**
 * Builds the report a document window sends back for `action`. `items` are
 * attached only for the actions whose result list the panel shows — an action
 * that does not enumerate omits the field, which is the panel's signal to keep
 * the list it is already showing. `token` echoes the request it answers so the
 * panel can drop a superseded one.
 */
export function buildFindReport(
  action: FindAction,
  count: number,
  items?: readonly FindResultItem[],
  token?: number,
): FindResultReport {
  const report: FindResultReport = { summary: findResultSummary(action, count), count }
  if (items !== undefined) report.items = toReportItems(items)
  if (token !== undefined) report.token = token
  return report
}

/** Builds the request the panel sends over `find:execute`. */
export function buildExecuteRequest(
  action: FindAction,
  findString: string,
  replaceString: string,
  jump?: { from: number; to: number; path?: string },
  token?: number,
): FindExecuteRequest {
  const request: FindExecuteRequest = { action, findString, replaceString }
  if (jump !== undefined) request.jump = jump
  if (token !== undefined) request.token = token
  return request
}
