import type { ChangeDesc } from '@codemirror/state'
import type { FileScope } from '@shared/find/fileScope'
import type {
  FolderSearchDonePayload,
  FolderSearchFileResult,
  FolderSearchMatch,
} from '@shared/ipc/channels'
import { pathKey } from './previewModel'

/**
 * Pure model behind the Find in Folder sidebar pane.
 *
 * Two upstream pieces live here:
 *
 * - the saved-scope store (Swift: `FolderFindSavedScopesView.Change` applied to
 *   the `folderFindSavedScopes` defaults dictionary — add / update-with-rename /
 *   delete / duplicate, all keyed by scope name); and
 * - match-range remapping after an open document is edited while results are on
 *   screen (Swift: `FolderFind.Summary.updateMatchRanges(in:editedRange:…)`),
 *   expressed here through a CodeMirror `ChangeDesc`.
 */

// MARK: - Saved scopes

/** the scope names in the order the picker lists them (upstream: localizedStandard) */
export function sortedScopeNames(scopes: Record<string, FileScope>): string[] {
  return Object.keys(scopes).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
  )
}

/** `base`, or `base 2`, `base 3`, … until it is free (Swift: appendingUniqueNumber) */
export function uniqueScopeName(scopes: Record<string, FileScope>, base: string): string {
  const trimmed = base.trim().length > 0 ? base.trim() : 'Scope'
  if (!(trimmed in scopes)) return trimmed
  for (let n = 2; ; n++) {
    const candidate = `${trimmed} ${n}`
    if (!(candidate in scopes)) return candidate
  }
}

/**
 * Store `scope` under `name`, dropping `replacing` first when the save renames
 * an existing scope. The scope's own `name` field is kept equal to its key.
 */
export function saveScope(
  scopes: Record<string, FileScope>,
  name: string,
  scope: FileScope,
  replacing?: string | null,
): Record<string, FileScope> {
  const next = { ...scopes }
  if (replacing != null && replacing !== name) delete next[replacing]
  next[name] = { ...scope, name }
  return next
}

export function deleteScope(
  scopes: Record<string, FileScope>,
  name: string,
): Record<string, FileScope> {
  const next = { ...scopes }
  delete next[name]
  return next
}

/** upstream's scope-list context menu "Duplicate": copy under a unique name */
export function duplicateScope(
  scopes: Record<string, FileScope>,
  name: string,
): { scopes: Record<string, FileScope>; name: string } | null {
  const scope = scopes[name]
  if (!scope) return null
  const newName = uniqueScopeName(scopes, name)
  return { scopes: saveScope(scopes, newName, scope), name: newName }
}

/** an empty scope (upstream `FileScope()`), the starting point for "Save as Named Scope…" */
export function emptyScope(name = ''): FileScope {
  return { name, matchAll: true, conditions: [] }
}

/**
 * The effective selection: a persisted name that no longer exists falls back to
 * "no scope", mirroring upstream's `selection.name = nil` when the saved scopes
 * change under it.
 */
export function resolveSelectedScope(
  scopes: Record<string, FileScope>,
  selected: string | null,
): string | null {
  return selected !== null && Object.hasOwn(scopes, selected) ? selected : null
}

// MARK: - Result metrics

/**
 * The results footer text. Upstream's metrics bar shows "N matches in M files",
 * where M counts the files that HOLD a match (not the files scanned); the port
 * appends the counts of files that were passed over or unreadable, which
 * upstream tracks in its progress/summary metrics.
 */
export function resultSummaryMessage(
  metrics: Pick<
    FolderSearchDonePayload,
    'matchCount' | 'fileCount' | 'skippedCount' | 'unreadableCount'
  >,
): string {
  const parts = [
    `${metrics.matchCount.toLocaleString()} ${metrics.matchCount === 1 ? 'match' : 'matches'} in ${metrics.fileCount.toLocaleString()} ${metrics.fileCount === 1 ? 'file' : 'files'}`,
  ]
  if (metrics.skippedCount) parts.push(`${metrics.skippedCount.toLocaleString()} skipped`)
  if (metrics.unreadableCount) {
    parts.push(`${metrics.unreadableCount.toLocaleString()} unreadable`)
  }
  return parts.join(' · ')
}

// MARK: - Live match updates

/**
 * Remap one file's match ranges through an edit. Bounds move with the change
 * (the lower bound stays put when text is inserted exactly at it, the upper
 * bound grows), then clamp into the new document. Returns `null` when nothing
 * moved, so the caller can skip a re-render — upstream's
 * `updateMatchRanges` returns `false` in the same case.
 */
export function remapMatches(
  matches: readonly FolderSearchMatch[],
  changes: ChangeDesc,
  docLength: number,
): FolderSearchMatch[] | null {
  let changed = false
  const next = matches.map((match) => {
    const from = Math.min(Math.max(changes.mapPos(match.from, -1), 0), docLength)
    const to = Math.min(Math.max(changes.mapPos(match.to, 1), from), docLength)
    if (from === match.from && to === match.to) return match
    changed = true
    return { ...match, from, to }
  })
  return changed ? next : null
}

/**
 * Remap every match of the result file whose path is `path`. Returns `null`
 * when the path is not in the result set or no range moved.
 */
export function remapFileResults(
  files: readonly FolderSearchFileResult[],
  path: string,
  changes: ChangeDesc,
  docLength: number,
): FolderSearchFileResult[] | null {
  const key = pathKey(path)
  const index = files.findIndex((file) => pathKey(file.path) === key)
  if (index < 0) return null
  const file = files[index]!
  const matches = remapMatches(file.matches, changes, docLength)
  if (matches === null) return null
  const next = files.slice()
  next[index] = { ...file, matches }
  return next
}
