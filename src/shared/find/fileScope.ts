/**
 * File Scope types for Folder Find (ported from CotEditor's FileScope model).
 *
 * A scope narrows a folder search to files whose name/extension/path satisfy a set
 * of conditions. These types live under `shared/find` (rather than `shared/settings`)
 * so that `shared/ipc/channels.ts` can reference them without creating a
 * channels <-> settings import cycle.
 *
 * TYPES ONLY — the pure matcher (`fileMatchesScope`) lands later in package A.
 */

/** which part of a file path a condition tests */
export type FileScopeSubject = 'fileName' | 'extension' | 'path'

/** how a condition's `value` is compared against the subject */
export type FileScopePredicate =
  | 'is'
  | 'isNot'
  | 'contains'
  | 'beginsWith'
  | 'endsWith'
  | 'matchesRegex'

/** a single test applied to a file when deciding whether a scope includes it */
export interface FileScopeCondition {
  subject: FileScopeSubject
  predicate: FileScopePredicate
  value: string
}

/** a named set of conditions used to filter files in Folder Find */
export interface FileScope {
  name: string
  /** true = a file must satisfy every condition; false = any one condition suffices */
  matchAll: boolean
  conditions: FileScopeCondition[]
}
