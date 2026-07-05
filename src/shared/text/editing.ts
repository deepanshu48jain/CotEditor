/**
 * Selection-level editing helpers, a faithful port of CotEditor's
 * `String+Editing.swift` (Packages/EditorCore/Sources/TextEditing).
 */

import { rangeIsEmpty, rangeShifted, type EditPlan, type TextRange } from './editPlan'

/**
 * `String.surround(in:begin:end:)` — wraps every selection with the given
 * strings; the new selections cover the wrapped (inner) content.
 */
export function surround(
  text: string,
  selectedRanges: readonly TextRange[],
  begin: string,
  end: string,
): EditPlan | null {
  if (selectedRanges.length === 0) return null

  const changes = selectedRanges.map(([from, to]) => ({
    from,
    to,
    insert: begin + text.slice(from, to) + end,
  }))
  const selections = selectedRanges.map((range, offset) =>
    rangeShifted(range, (offset + 1) * begin.length + offset * end.length),
  )

  return { changes, selections }
}

/**
 * `String.transformSelections(in:with:)` — applies `transform` to every
 * non-empty selection; `null` when no non-empty selection exists.
 */
export function transformSelections(
  text: string,
  selectedRanges: readonly TextRange[],
  transform: (substring: string) => string,
): EditPlan | null {
  const changes: EditPlan['changes'] = []
  const selections: TextRange[] = []
  let deltaLocation = 0

  for (const range of selectedRanges) {
    if (rangeIsEmpty(range)) continue
    const substring = text.slice(range[0], range[1])
    const insert = transform(substring)
    const newRange: TextRange = [range[0] - deltaLocation, range[0] - deltaLocation + insert.length]

    changes.push({ from: range[0], to: range[1], insert })
    selections.push(newRange)

    deltaLocation += range[1] - range[0] - insert.length
  }

  if (changes.length === 0) return null

  return { changes, selections }
}
