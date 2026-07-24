/**
 * File Scope types for Folder Find (ported from CotEditor's FileScope model).
 *
 * A scope narrows a folder search to files whose name/extension/path satisfy a set
 * of conditions. These types live under `shared/find` (rather than `shared/settings`)
 * so that `shared/ipc/channels.ts` can reference them without creating a
 * channels <-> settings import cycle.
 *
 * The pure matcher (`fileMatchesScope`) lives alongside the types here.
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

/** the parts of a file a scope condition is evaluated against */
export interface FileScopeTarget {
  /** file base name including extension, e.g. `Readme.md` */
  name: string
  /** extension with or without a leading dot, e.g. `md` or `.md` */
  extension: string
  /** path relative to the searched root (either separator style accepted) */
  relativePath: string
}

/** strip a single leading dot from an extension so `.md` and `md` compare equal */
function normalizeExtension(value: string): string {
  return value.startsWith('.') ? value.slice(1) : value
}

/** the target string a condition tests, normalized for its subject */
function subjectValue(subject: FileScopeSubject, target: FileScopeTarget): string {
  switch (subject) {
    case 'fileName':
      return target.name
    case 'extension':
      return normalizeExtension(target.extension)
    case 'path':
      // accept either separator style so Windows backslash paths match forward-slash values
      return target.relativePath.replace(/\\/g, '/')
  }
}

/**
 * Evaluate a single condition against a file. Comparisons are case-insensitive
 * (Windows file systems) EXCEPT `matchesRegex`, which honors its own pattern's
 * flags. An invalid regex makes the condition evaluate to `false` — it never
 * throws. Exported for direct unit testing.
 */
export function evaluateCondition(
  condition: FileScopeCondition,
  target: FileScopeTarget,
): boolean {
  const rawSubject = subjectValue(condition.subject, target)
  let rawValue = condition.value
  if (condition.subject === 'extension') rawValue = normalizeExtension(rawValue)
  if (condition.subject === 'path') rawValue = rawValue.replace(/\\/g, '/')

  if (condition.predicate === 'matchesRegex') {
    try {
      return new RegExp(rawValue).test(rawSubject)
    } catch {
      return false
    }
  }

  const subject = rawSubject.toLowerCase()
  const value = rawValue.toLowerCase()
  switch (condition.predicate) {
    case 'is':
      return subject === value
    case 'isNot':
      return subject !== value
    case 'contains':
      return subject.includes(value)
    case 'beginsWith':
      return subject.startsWith(value)
    case 'endsWith':
      return subject.endsWith(value)
  }
}

/**
 * Decide whether a file belongs to a scope. With no conditions the scope
 * matches every file. `matchAll` = true requires every condition to pass;
 * false requires at least one.
 */
export function fileMatchesScope(scope: FileScope, target: FileScopeTarget): boolean {
  if (scope.conditions.length === 0) return true
  return scope.matchAll
    ? scope.conditions.every((c) => evaluateCondition(c, target))
    : scope.conditions.some((c) => evaluateCondition(c, target))
}
