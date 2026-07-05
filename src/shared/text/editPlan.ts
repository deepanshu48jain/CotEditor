/**
 * The shared "edit plan" type every text operation in this package returns —
 * the TypeScript equivalent of CotEditor's `EditingContext`
 * (Packages/EditorCore/Sources/TextEditing/EditingContext.swift).
 *
 * `changes` are expressed in *original* document coordinates (ascending,
 * non-overlapping — same contract as a CM6 ChangeSpec array), while
 * `selections` are expressed in *post-edit* coordinates, exactly like
 * `EditingContext.selectedRanges`. `selections === undefined` mirrors the
 * Swift `nil` ("let the editor keep/derive the selection").
 *
 * All offsets are UTF-16 code units (NSString offsets == JS string indices).
 */

/** A half-open character range `[from, to)` in UTF-16 code units. */
export type TextRange = [from: number, to: number]

export interface PlanChange {
  from: number
  to: number
  insert: string
}

export interface EditPlan {
  changes: PlanChange[]
  selections?: TextRange[]
}

/** Applies the plan to `text` (reference implementation used by tests). */
export function applyEditPlan(text: string, plan: EditPlan): string {
  let result = text
  for (const { from, to, insert } of [...plan.changes].reverse()) {
    result = result.slice(0, from) + insert + result.slice(to)
  }
  return result
}

// MARK: NSRange arithmetic ports (StringUtils/NSRange.swift)

export function rangeLength(range: TextRange): number {
  return range[1] - range[0]
}

export function rangeIsEmpty(range: TextRange): boolean {
  return range[0] === range[1]
}

/** `NSRange.touches(_ index:)` — the index is inside or on either bound. */
export function rangeTouchesIndex(range: TextRange, index: number): boolean {
  return range[0] <= index && index <= range[1]
}

/** `NSRange.touches(_ range:)` — overlap or mere contact (empty ok). */
export function rangesTouch(a: TextRange, b: TextRange): boolean {
  return a[1] >= b[0] && b[1] >= a[0]
}

/**
 * `NSRange.intersection` — `null` when the ranges do not strictly overlap
 * (touching ranges and empty intersections yield `null`, as in Foundation).
 */
export function rangeIntersection(a: TextRange, b: TextRange): TextRange | null {
  const from = Math.max(a[0], b[0])
  const to = Math.min(a[1], b[1])
  return to > from ? [from, to] : null
}

/** `NSRange.intersects` (defined via `intersection != nil`). */
export function rangesIntersect(a: TextRange, b: TextRange): boolean {
  return rangeIntersection(a, b) !== null
}

export function rangeUnion(a: TextRange, b: TextRange): TextRange {
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])]
}

export function rangeShifted(range: TextRange, offset: number): TextRange {
  return [range[0] + offset, range[1] + offset]
}

/** `Collection.uniqued` — keeps the first occurrence, preserves order. */
export function uniquedRanges(ranges: readonly TextRange[]): TextRange[] {
  const seen = new Set<string>()
  const result: TextRange[] = []
  for (const range of ranges) {
    const key = `${range[0]}:${range[1]}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(range)
  }
  return result
}

/** `Sequence<NSRange>.merged` — merges overlapping *and touching* ranges. */
export function mergedRanges(ranges: readonly TextRange[]): TextRange[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const result: TextRange[] = []
  for (const range of sorted) {
    const last = result[result.length - 1]
    if (last !== undefined && rangesTouch(last, range)) {
      result[result.length - 1] = rangeUnion(last, range)
    } else {
      result.push(range)
    }
  }
  return result
}

// MARK: Insertion/removal projection (NSRange.inserted/removed)

/** `NSRange.InsertionItem` — a pending insertion with cursor-affinity. */
export interface InsertionItem {
  string: string
  location: number
  /** Whether the insertion pushes an empty selection at the same location. */
  forward: boolean
}

/**
 * `NSRange.inserted(items:)` — where the range lands after the (ascending,
 * not-yet-applied) insertions are performed.
 */
export function insertedRange(range: TextRange, items: readonly InsertionItem[]): TextRange {
  const [lower, upper] = range
  const isEmpty = lower === upper
  let location = lower
  for (const item of items) {
    const before = isEmpty && item.forward ? item.location <= lower : item.location < lower
    if (!before) break
    location += item.string.length
  }
  let length = upper - lower
  for (const item of items) {
    const inLower = isEmpty || !item.forward ? lower < item.location : lower <= item.location
    const inUpper = isEmpty || item.forward ? item.location < upper : item.location <= upper
    if (inLower && inUpper) length += item.string.length
  }
  return [location, location + length]
}

/**
 * `NSRange.removed(ranges:)` — where the range lands after the (disjoint,
 * not-yet-applied) removals are performed.
 */
export function removedRange(range: TextRange, removals: readonly TextRange[]): TextRange {
  const [lower, upper] = range
  let before = 0
  let within = 0
  for (const [from, to] of removals) {
    before += Math.max(0, Math.min(to, lower) - from)
    within += Math.max(0, Math.min(to, upper) - Math.max(from, lower))
  }
  const location = lower - before
  return [location, location + (upper - lower) - within]
}
