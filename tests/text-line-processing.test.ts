import { describe, expect, it } from 'vitest'
import { applyEditPlan, type TextRange } from '../src/shared/text/editPlan'
import {
  deleteDuplicateLine,
  deleteLine,
  duplicateLine,
  joinLinesAfter,
  joinLinesIn,
  moveLineDown,
  moveLineUp,
  rangesOfTrailingWhitespace,
  reverseLines,
  shuffleLines,
  sortLinesAscending,
  trimTrailingWhitespace,
} from '../src/shared/text/lineProcessing'

/** NSRange(location, length) → [from, to], to keep the Swift gold data readable. */
const r = (location: number, length: number): TextRange => [location, location + length]

const change = (location: number, length: number, insert: string) => ({
  from: location,
  to: location + length,
  insert,
})

describe('moveLineUp (StringLineProcessingTests.moveLineUp)', () => {
  const string = 'aa\nbbbb\nccc\nd\neee'

  it('moves a single line', () => {
    const plan = moveLineUp(string, [r(4, 1)])!
    expect(plan.changes).toEqual([change(0, 8, 'bbbb\naa\n')])
    expect(plan.selections).toEqual([r(1, 1)])
  })

  it('keeps a cursor on the moving line', () => {
    const plan = moveLineUp(string, [r(4, 1), r(6, 0)])!
    expect(plan.changes).toEqual([change(0, 8, 'bbbb\naa\n')])
    expect(plan.selections).toEqual([r(1, 1), r(3, 0)])
  })

  it('moves multiple discontinuous lines', () => {
    const plan = moveLineUp(string, [r(4, 1), r(9, 0), r(15, 1)])!
    expect(plan.changes).toEqual([change(0, 17, 'bbbb\nccc\naa\neee\nd')])
    expect(plan.selections).toEqual([r(1, 1), r(6, 0), r(13, 1)])
  })

  it('moves a multi-line selection', () => {
    const plan = moveLineUp(string, [r(4, 6)])!
    expect(plan.changes).toEqual([change(0, 12, 'bbbb\nccc\naa\n')])
    expect(plan.selections).toEqual([r(1, 6)])
  })

  it('declines when a selection is in the first line', () => {
    expect(moveLineUp(string, [r(2, 1)])).toBeNull()
  })

  it('handles CRLF (moveLineUpWithCRLF)', () => {
    const crlf = 'aa\r\nbbbb\r\nccc\r\nd\r\neee'
    const plan = moveLineUp(crlf, [r(5, 1)])!
    expect(plan.changes).toEqual([change(0, 10, 'bbbb\r\naa\r\n')])
    expect(plan.selections).toEqual([r(1, 1)])

    const trailing = 'aa\r\nbbbb'
    const plan2 = moveLineUp(trailing, [r(5, 1)])!
    expect(plan2.changes).toEqual([change(0, 8, 'bbbb\r\naa')])
    expect(plan2.selections).toEqual([r(1, 1)])
  })
})

describe('moveLineDown (StringLineProcessingTests.moveLineDown)', () => {
  const string = 'aa\nbbbb\nccc\nd\neee'

  it('moves a single line', () => {
    const plan = moveLineDown(string, [r(4, 1)])!
    expect(plan.changes).toEqual([change(0, 12, 'aa\nccc\nbbbb\n')])
    expect(plan.selections).toEqual([r(8, 1)])
  })

  it('keeps a cursor on the moving line', () => {
    const plan = moveLineDown(string, [r(4, 1), r(6, 0)])!
    expect(plan.changes).toEqual([change(0, 12, 'aa\nccc\nbbbb\n')])
    expect(plan.selections).toEqual([r(8, 1), r(10, 0)])
  })

  it('moves multiple discontinuous lines', () => {
    const plan = moveLineDown(string, [r(4, 1), r(9, 0), r(13, 1)])!
    expect(plan.changes).toEqual([change(0, 17, 'aa\neee\nbbbb\nccc\nd')])
    expect(plan.selections).toEqual([r(8, 1), r(13, 0), r(17, 1)])
  })

  it('moves a multi-line selection', () => {
    const plan = moveLineDown(string, [r(4, 6)])!
    expect(plan.changes).toEqual([change(0, 14, 'aa\nd\nbbbb\nccc\n')])
    expect(plan.selections).toEqual([r(6, 6)])
  })

  it('declines when a selection is in the last line', () => {
    expect(moveLineDown(string, [r(14, 1)])).toBeNull()
  })

  it('handles CRLF (moveLineDownWithCRLF)', () => {
    const crlf = 'aa\r\nbbbb\r\nccc\r\nd\r\neee'
    const plan = moveLineDown(crlf, [r(5, 1)])!
    expect(plan.changes).toEqual([change(0, 15, 'aa\r\nccc\r\nbbbb\r\n')])
    expect(plan.selections).toEqual([r(10, 1)])

    const trailing = 'aa\r\nbbbb'
    const plan2 = moveLineDown(trailing, [r(0, 1)])!
    expect(plan2.changes).toEqual([change(0, 8, 'bbbb\r\naa')])
    expect(plan2.selections).toEqual([r(6, 1)])
  })
})

describe('sortLinesAscending (StringLineProcessingTests.sortLinesAscending)', () => {
  const string = 'ccc\naa\nbbbb'

  it('declines on a single line', () => {
    expect(sortLinesAscending(string, r(4, 1))).toBeNull()
  })

  it('sorts the whole document', () => {
    const plan = sortLinesAscending(string, [0, string.length])!
    expect(plan.changes).toEqual([change(0, 11, 'aa\nbbbb\nccc')])
    expect(plan.selections).toEqual([r(0, 11)])
  })

  it('is stable on an already sorted document', () => {
    const plan = sortLinesAscending('aa\nbbbb\nccc', r(0, 11))!
    expect(plan.changes).toEqual([change(0, 11, 'aa\nbbbb\nccc')])
    expect(plan.selections).toEqual([r(0, 11)])
  })

  it('expands a partial selection to whole lines', () => {
    const plan = sortLinesAscending(string, r(2, 4))!
    expect(plan.changes).toEqual([change(0, 7, 'aa\nccc\n')])
    expect(plan.selections).toEqual([r(0, 6)])
  })

  it('handles CRLF and mixed line endings', () => {
    const crlf = 'ccc\r\naa\r\nbbbb'
    const plan = sortLinesAscending(crlf, [0, crlf.length])!
    expect(plan.changes).toEqual([change(0, 13, 'aa\r\nbbbb\r\nccc')])
    expect(plan.selections).toEqual([r(0, 13)])

    const mixed = 'b\r\na\nc'
    const plan2 = sortLinesAscending(mixed, [0, mixed.length])!
    expect(plan2.changes).toEqual([change(0, 6, 'a\nb\r\nc')])
    expect(plan2.selections).toEqual([r(0, 6)])

    const trailing = 'b\r\na\n'
    const plan3 = sortLinesAscending(trailing, [0, trailing.length])!
    expect(plan3.changes).toEqual([change(0, 5, 'a\nb\r\n')])
    expect(plan3.selections).toEqual([r(0, 3)])

    const missing = 'c\r\nb\na'
    const plan4 = sortLinesAscending(missing, [0, missing.length], '\r')!
    expect(plan4.changes).toEqual([change(0, 6, 'a\rb\nc')])
    expect(plan4.selections).toEqual([r(0, 5)])
  })
})

describe('reverseLines (StringLineProcessingTests.reverseLines)', () => {
  const string = 'aa\nbbbb\nccc'

  it('declines on a single line', () => {
    expect(reverseLines(string, r(4, 1))).toBeNull()
  })

  it('reverses the whole document', () => {
    const plan = reverseLines(string, [0, string.length])!
    expect(plan.changes).toEqual([change(0, 11, 'ccc\nbbbb\naa')])
    expect(plan.selections).toEqual([r(0, 11)])
  })

  it('keeps the trailing line ending', () => {
    const plan = reverseLines('aa\naa\n', r(0, 6))!
    expect(plan.changes).toEqual([change(0, 6, 'aa\naa\n')])
    expect(plan.selections).toEqual([r(0, 5)])
  })

  it('expands a partial selection to whole lines', () => {
    const plan = reverseLines(string, r(2, 4))!
    expect(plan.changes).toEqual([change(0, 8, 'bbbb\naa\n')])
    expect(plan.selections).toEqual([r(0, 7)])
  })

  it('handles CRLF and mixed line endings', () => {
    const crlf = 'aa\r\nbbbb\r\nccc'
    const plan = reverseLines(crlf, [0, crlf.length])!
    expect(plan.changes).toEqual([change(0, 13, 'ccc\r\nbbbb\r\naa')])
    expect(plan.selections).toEqual([r(0, 13)])

    const mixed = 'b\r\na\nc'
    const plan2 = reverseLines(mixed, [0, mixed.length])!
    expect(plan2.changes).toEqual([change(0, 6, 'c\r\na\nb')])
    expect(plan2.selections).toEqual([r(0, 6)])

    const trailing = 'a\r\nb\n'
    const plan3 = reverseLines(trailing, [0, trailing.length])!
    expect(plan3.changes).toEqual([change(0, 5, 'b\na\r\n')])
    expect(plan3.selections).toEqual([r(0, 3)])

    const missing = 'a\r\nb\nc'
    const plan4 = reverseLines(missing, [0, missing.length], '\r')!
    expect(plan4.changes).toEqual([change(0, 6, 'c\rb\na')])
    expect(plan4.selections).toEqual([r(0, 5)])
  })
})

describe('shuffleLines (StringLineProcessingTests.shuffleLines)', () => {
  it('declines on a single line', () => {
    expect(shuffleLines('aa\nbbbb\nccc', r(4, 1))).toBeNull()
  })

  it('keeps the same lines in some order', () => {
    const string = 'aa\nbbbb\nccc'
    const plan = shuffleLines(string, [0, string.length])!
    const shuffled = plan.changes[0]!.insert.split('\n').sort()
    expect(shuffled).toEqual(['aa', 'bbbb', 'ccc'])
    expect(plan.changes[0]!.from).toBe(0)
    expect(plan.changes[0]!.to).toBe(11)
    expect(plan.selections).toEqual([r(0, 11)])
  })

  it('shuffles duplicate lines with a trailing ending', () => {
    expect(shuffleLines('aa\naa\n', r(0, 6))).not.toBeNull()
  })

  it('handles CRLF', () => {
    const string = 'aa\r\nbbbb\r\nccc'
    const plan = shuffleLines(string, [0, string.length])!
    const lines = plan.changes[0]!.insert.split(/\r\n|\n/).sort()
    expect(lines).toEqual(['aa', 'bbbb', 'ccc'])
    expect(plan.selections).toEqual([r(0, 13)])
  })
})

describe('deleteDuplicateLine (StringLineProcessingTests.deleteDuplicateLine)', () => {
  const string = 'aa\nbbbb\nccc\nccc\nbbbb'

  it('declines without duplicates in the selection', () => {
    expect(deleteDuplicateLine(string, [r(4, 1)])).toBeNull()
  })

  it('removes duplicates in the whole document', () => {
    const plan = deleteDuplicateLine(string, [[0, string.length]])!
    expect(plan.changes).toEqual([change(12, 4, ''), change(16, 4, '')])
    expect(plan.selections).toBeUndefined()
  })

  it('removes duplicates within one selection', () => {
    const plan = deleteDuplicateLine(string, [r(10, 4)])!
    expect(plan.changes).toEqual([change(12, 4, '')])
    expect(plan.selections).toBeUndefined()
  })

  it('merges overlapping selections', () => {
    const plan = deleteDuplicateLine(string, [r(9, 1), r(11, 0), r(13, 2)])!
    expect(plan.changes).toEqual([change(12, 4, '')])
    expect(plan.selections).toBeUndefined()
  })
})

describe('duplicateLine (StringLineProcessingTests.duplicateLine)', () => {
  const string = 'aa\nbbbb\nccc'

  it('duplicates the selected line', () => {
    const plan = duplicateLine(string, [r(4, 1)], '\n')!
    expect(plan.changes).toEqual([change(3, 0, 'bbbb\n')])
    expect(plan.selections).toEqual([r(9, 1)])
  })

  it('duplicates a multi-line span once', () => {
    const plan = duplicateLine(string, [r(4, 1), r(6, 4)], '\n')!
    expect(plan.changes).toEqual([change(3, 0, 'bbbb\nccc\n')])
    expect(plan.selections).toEqual([r(13, 1), r(15, 4)])
  })

  it('duplicates per line group', () => {
    const plan = duplicateLine(string, [r(4, 1), r(6, 1), r(10, 0)], '\n')!
    expect(plan.changes).toEqual([change(3, 0, 'bbbb\n'), change(8, 0, 'ccc\n')])
    expect(plan.selections).toEqual([r(9, 1), r(11, 1), r(19, 0)])
  })
})

describe('deleteLine (StringLineProcessingTests.deleteLine)', () => {
  const string = 'aa\nbbbb\nccc'

  it('deletes the selected line', () => {
    const plan = deleteLine(string, [r(4, 1)])!
    expect(plan.changes).toEqual([change(3, 5, '')])
    expect(plan.selections).toEqual([r(3, 0)])
  })

  it('deletes all lines intersecting the selections', () => {
    const plan = deleteLine(string, [r(4, 1), r(6, 1), r(10, 0)])!
    expect(plan.changes).toEqual([change(3, 5, ''), change(8, 3, '')])
    expect(plan.selections).toEqual([r(3, 0)])
  })
})

describe('joinLines (StringLineProcessingTests.joinLinesIn/After)', () => {
  const string = 'aa\n  bbbb\nccc\nd'

  it('joins within the selections', () => {
    const plan = joinLinesIn(string, [r(1, 6), r(10, 1)])
    expect(plan.changes).toEqual([change(1, 6, 'a bb'), change(10, 1, 'c')])
    expect(plan.selections).toEqual([r(1, 4), r(8, 1)])
  })

  it('leaves a break-free selection alone', () => {
    expect(joinLinesIn(string, [r(1, 1)]).changes[0]!.insert).toBe('a')
  })

  it('joins each caret line with the next line', () => {
    const plan = joinLinesAfter(string, [r(1, 0), r(10, 0), r(14, 0)])
    expect(plan.changes).toEqual([change(2, 3, ' '), change(13, 1, ' ')])
    expect(plan.selections).toBeUndefined()
  })
})

describe('trim trailing whitespace (StringTrimmingTests)', () => {
  it('finds trailing whitespace ranges (trimWhitespace)', () => {
    const string = '\nabc def\n    \t\nwhite space -> \t\nabc'

    const trimmed = applyEditPlan(string, {
      changes: rangesOfTrailingWhitespace(string, false).map(([from, to]) => ({
        from,
        to,
        insert: '',
      })),
    })
    expect(trimmed).toBe('\nabc def\n\nwhite space ->\nabc')

    const trimmedIgnoringEmptyLines = applyEditPlan(string, {
      changes: rangesOfTrailingWhitespace(string, true).map(([from, to]) => ({
        from,
        to,
        insert: '',
      })),
    })
    expect(trimmedIgnoringEmptyLines).toBe('\nabc def\n    \t\nwhite space ->\nabc')
  })

  it('trims all trailing whitespace', () => {
    const string = 'a  \n b\t\nc  \n'
    const plan = trimTrailingWhitespace(string, false, [])!
    expect(applyEditPlan(string, plan)).toBe('a\n b\nc\n')
    expect(plan.selections).toEqual([])
  })

  it('keeps the editing point', () => {
    const string = 'a  \n b\t\nc  \n'
    const tabRange: TextRange = [6, 7] // the \t
    const plan = trimTrailingWhitespace(string, false, [tabRange], true)!
    expect(applyEditPlan(string, plan)).toBe('a\n b\t\nc\n')
    expect(plan.selections).toEqual([r(4, 1)])
  })

  it('declines when nothing but the editing line needs trimming', () => {
    expect(trimTrailingWhitespace('a  \n', false, [r(2, 0)], true)).toBeNull()
  })

  it('skips only the line with the editing point', () => {
    const string = 'a  \n b  \n'
    const editRange: TextRange = [0, 0]
    const plan = trimTrailingWhitespace(string, false, [editRange], true)!
    expect(applyEditPlan(string, plan)).toBe('a  \n b\n')
    expect(plan.selections).toEqual([editRange])
  })
})
