import { describe, expect, it } from 'vitest'
import { ChangeSet } from '@codemirror/state'
import type { FileScope } from '@shared/find/fileScope'
import type { FolderSearchFileResult, FolderSearchMatch } from '@shared/ipc/channels'
import {
  deleteScope,
  duplicateScope,
  emptyScope,
  remapFileResults,
  remapMatches,
  resolveSelectedScope,
  resultSummaryMessage,
  saveScope,
  sortedScopeNames,
  uniqueScopeName,
} from '@renderer/shell/FileBrowser/folderFindModel'

/**
 * Folder Find's saved-scope record operations (Swift:
 * FolderFindSavedScopesView.Change) and match-range remapping after an edit
 * (Swift: FolderFind.Summary.updateMatchRanges).
 */

function scope(name: string, value = 'swift'): FileScope {
  return {
    name,
    matchAll: true,
    conditions: [{ subject: 'extension', predicate: 'is', value }],
  }
}

describe('saved scope record operations', () => {
  it('sorts names the way the picker lists them', () => {
    const scopes = { Zeta: scope('Zeta'), alpha: scope('alpha'), Beta2: scope('Beta2'), Beta10: scope('Beta10') }
    expect(sortedScopeNames(scopes)).toEqual(['alpha', 'Beta2', 'Beta10', 'Zeta'])
  })

  it('keeps a free name as-is and numbers a taken one', () => {
    const scopes = { Swift: scope('Swift') }
    expect(uniqueScopeName(scopes, 'Rust')).toBe('Rust')
    expect(uniqueScopeName(scopes, 'Swift')).toBe('Swift 2')
    expect(uniqueScopeName({ ...scopes, 'Swift 2': scope('Swift 2') }, 'Swift')).toBe('Swift 3')
  })

  it('falls back to a usable base name for a blank one', () => {
    expect(uniqueScopeName({}, '   ')).toBe('Scope')
  })

  it('saves under a key and keeps the scope name equal to it', () => {
    const next = saveScope({}, 'Swift', scope('whatever'))
    expect(Object.keys(next)).toEqual(['Swift'])
    expect(next.Swift?.name).toBe('Swift')
  })

  it('does not mutate the record it is given', () => {
    const scopes = { Swift: scope('Swift') }
    saveScope(scopes, 'Rust', scope('Rust'))
    deleteScope(scopes, 'Swift')
    expect(Object.keys(scopes)).toEqual(['Swift'])
  })

  it('renames by moving the key and the name together', () => {
    const scopes = { Swift: scope('Swift', 'swift') }
    const next = saveScope(scopes, 'Apple', scopes.Swift, 'Swift')
    expect(Object.keys(next)).toEqual(['Apple'])
    expect(next.Apple).toEqual({ ...scope('Apple', 'swift') })
  })

  it('leaves other scopes untouched when a save renames', () => {
    const scopes = { Swift: scope('Swift'), Rust: scope('Rust') }
    const next = saveScope(scopes, 'Apple', scopes.Swift!, 'Swift')
    expect(sortedScopeNames(next)).toEqual(['Apple', 'Rust'])
  })

  it('deletes by key', () => {
    const scopes = { Swift: scope('Swift'), Rust: scope('Rust') }
    expect(sortedScopeNames(deleteScope(scopes, 'Swift'))).toEqual(['Rust'])
  })

  it('duplicates under a unique name, copying the conditions', () => {
    const scopes = { Swift: scope('Swift') }
    const result = duplicateScope(scopes, 'Swift')
    expect(result?.name).toBe('Swift 2')
    expect(result?.scopes['Swift 2']?.conditions).toEqual(scopes.Swift.conditions)
    expect(result?.scopes.Swift).toBeDefined()
  })

  it('refuses to duplicate a name that is not there', () => {
    expect(duplicateScope({}, 'Nope')).toBeNull()
  })

  it('starts a new scope empty and matching all', () => {
    expect(emptyScope('New Scope')).toEqual({ name: 'New Scope', matchAll: true, conditions: [] })
  })
})

describe('resolveSelectedScope', () => {
  it('keeps a selection that still exists', () => {
    expect(resolveSelectedScope({ Swift: scope('Swift') }, 'Swift')).toBe('Swift')
  })

  it('drops a selection whose scope was deleted or renamed away', () => {
    expect(resolveSelectedScope({ Swift: scope('Swift') }, 'Rust')).toBeNull()
    expect(resolveSelectedScope({}, 'Swift')).toBeNull()
  })

  it('passes through "no scope"', () => {
    expect(resolveSelectedScope({ Swift: scope('Swift') }, null)).toBeNull()
  })

  it('is not fooled by inherited object properties', () => {
    expect(resolveSelectedScope({}, 'toString')).toBeNull()
  })
})

describe('resultSummaryMessage', () => {
  it('reads like upstream when nothing was skipped', () => {
    expect(resultSummaryMessage({ matchCount: 12, fileCount: 3 })).toBe('12 matches in 3 files')
  })

  it('uses singular wording for a lone match in a lone file', () => {
    expect(resultSummaryMessage({ matchCount: 1, fileCount: 1 })).toBe('1 match in 1 file')
  })

  it('appends the skipped and unreadable counts when there are any', () => {
    expect(
      resultSummaryMessage({ matchCount: 2, fileCount: 1, skippedCount: 5, unreadableCount: 1 }),
    ).toBe('2 matches in 1 file · 5 skipped · 1 unreadable')
  })

  it('omits zero counts', () => {
    expect(
      resultSummaryMessage({ matchCount: 2, fileCount: 1, skippedCount: 0, unreadableCount: 0 }),
    ).toBe('2 matches in 1 file')
  })
})

describe('remapMatches', () => {
  const match = (from: number, to: number): FolderSearchMatch => ({
    from,
    to,
    line: 1,
    column: from,
    lineText: 'text',
  })

  it('leaves ranges before the edit alone and reports no change', () => {
    const changes = ChangeSet.of({ from: 50, insert: 'xx' }, 100)
    expect(remapMatches([match(10, 14)], changes, 102)).toBeNull()
  })

  it('shifts ranges after an insertion', () => {
    const changes = ChangeSet.of({ from: 5, insert: 'abc' }, 100)
    const next = remapMatches([match(10, 14)], changes, 103)
    expect(next?.[0]).toMatchObject({ from: 13, to: 17 })
  })

  it('shifts ranges back after a deletion', () => {
    const changes = ChangeSet.of({ from: 2, to: 5 }, 100)
    const next = remapMatches([match(10, 14)], changes, 97)
    expect(next?.[0]).toMatchObject({ from: 7, to: 11 })
  })

  it('grows a range when text is inserted inside it', () => {
    const changes = ChangeSet.of({ from: 12, insert: 'ab' }, 100)
    const next = remapMatches([match(10, 14)], changes, 102)
    expect(next?.[0]).toMatchObject({ from: 10, to: 16 })
  })

  it('collapses a range whose text was deleted, never inverting it', () => {
    const changes = ChangeSet.of({ from: 10, to: 14 }, 100)
    const next = remapMatches([match(10, 14)], changes, 96)
    expect(next?.[0]?.from).toBe(10)
    expect(next?.[0]?.to).toBeGreaterThanOrEqual(next![0]!.from)
  })

  it('clamps ranges into the shortened document', () => {
    const changes = ChangeSet.of({ from: 0, to: 100 }, 100)
    const next = remapMatches([match(80, 90)], changes, 0)
    expect(next?.[0]).toMatchObject({ from: 0, to: 0 })
  })

  it('keeps the line metadata upstream leaves untouched', () => {
    const changes = ChangeSet.of({ from: 0, insert: 'ab' }, 100)
    const next = remapMatches([match(10, 14)], changes, 102)
    expect(next?.[0]?.lineText).toBe('text')
    expect(next?.[0]?.line).toBe(1)
  })
})

describe('remapFileResults', () => {
  const files: FolderSearchFileResult[] = [
    { path: 'C:\\work\\a.txt', matches: [{ from: 10, to: 14, line: 2, column: 0, lineText: 'a' }] },
    { path: 'C:\\work\\b.txt', matches: [{ from: 20, to: 24, line: 3, column: 0, lineText: 'b' }] },
  ]

  it('remaps only the edited file', () => {
    const changes = ChangeSet.of({ from: 0, insert: 'xy' }, 100)
    const next = remapFileResults(files, 'C:\\work\\a.txt', changes, 102)
    expect(next?.[0]?.matches[0]).toMatchObject({ from: 12, to: 16 })
    expect(next?.[1]).toBe(files[1])
  })

  it('matches the file case-insensitively, like the rest of the port', () => {
    const changes = ChangeSet.of({ from: 0, insert: 'xy' }, 100)
    expect(remapFileResults(files, 'c:/WORK/A.TXT', changes, 102)).not.toBeNull()
  })

  it('returns null for a file that is not in the result set', () => {
    const changes = ChangeSet.of({ from: 0, insert: 'xy' }, 100)
    expect(remapFileResults(files, 'C:\\work\\c.txt', changes, 102)).toBeNull()
  })

  it('returns null when the edit moved nothing', () => {
    const changes = ChangeSet.of({ from: 90, insert: 'xy' }, 100)
    expect(remapFileResults(files, 'C:\\work\\a.txt', changes, 102)).toBeNull()
  })
})
