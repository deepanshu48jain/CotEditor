import type { IncompatibleCharacterItem } from '@shared/text/incompatibleScan'

export type IncompatibleCharacterSortKey = 'line' | 'column' | 'char' | 'converted'
export type SortDirection = 'ascending' | 'descending'

export interface IncompatibleCharacterSort {
  key: IncompatibleCharacterSortKey
  direction: SortDirection
}

/**
 * Sort warning rows without mutating the current scan result.
 *
 * Location is retained as the tie-breaker for every sort key. This keeps the
 * order deterministic and makes a re-scan feel stable when several rows have
 * the same displayed value.
 */
export function sortIncompatibleCharacters(
  items: readonly IncompatibleCharacterItem[],
  sort: IncompatibleCharacterSort,
): IncompatibleCharacterItem[] {
  const direction = sort.direction === 'ascending' ? 1 : -1
  const compareText = (left: string, right: string) => left.localeCompare(right)

  return [...items].sort((left, right) => {
    const primary =
      sort.key === 'line' ? left.line - right.line
        : sort.key === 'column' ? left.column - right.column
          : sort.key === 'char' ? compareText(left.char, right.char)
            : compareText(left.converted, right.converted)
    if (primary !== 0) return primary * direction

    const location = left.index - right.index
    if (location !== 0) return location
    return left.char.localeCompare(right.char)
  })
}
