import { describe, expect, it } from 'vitest'
import { sortIncompatibleCharacters } from '../src/renderer/shell/Inspector/incompatibleCharacterSort'

describe('sortIncompatibleCharacters', () => {
  const items = [
    { line: 2, column: 4, index: 9, char: 'z', converted: '?' },
    { line: 1, column: 3, index: 2, char: 'a', converted: '?' },
    { line: 1, column: 1, index: 0, char: 'z', converted: 'x' },
  ]

  it('sorts by location while retaining source order for rows on the same line', () => {
    expect(sortIncompatibleCharacters(items, { key: 'line', direction: 'ascending' }).map((item) => item.index))
      .toEqual([0, 2, 9])
  })

  it('sorts text columns in either direction and retains location as a tie-breaker', () => {
    expect(sortIncompatibleCharacters(items, { key: 'char', direction: 'descending' }).map((item) => item.index))
      .toEqual([0, 9, 2])
    expect(sortIncompatibleCharacters(items, { key: 'converted', direction: 'ascending' }).map((item) => item.index))
      .toEqual([2, 9, 0])
  })

  it('does not mutate the latest scan result', () => {
    const original = [...items]
    sortIncompatibleCharacters(items, { key: 'column', direction: 'descending' })
    expect(items).toEqual(original)
  })
})
