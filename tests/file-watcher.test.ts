import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileWatcher, isFileModified, type FileSnapshot } from '../src/main/documents/FileWatcher'

// evaluate() is driven directly with synthetic stats, so no real fs events fire;
// watch() still spins up one chokidar instance per FileWatcher, closed in afterEach.

const BASE: FileSnapshot = { mtimeMs: 1000, size: 10 }

describe('isFileModified', () => {
  it('flags a newer mtime as modified', () => {
    expect(isFileModified(BASE, { mtimeMs: 2000, size: 10 })).toBe(true)
  })

  it('flags a different size as modified', () => {
    expect(isFileModified(BASE, { mtimeMs: 1000, size: 11 })).toBe(true)
  })

  it('treats an identical or older, same-size snapshot as unchanged', () => {
    expect(isFileModified(BASE, { mtimeMs: 1000, size: 10 })).toBe(false)
    expect(isFileModified(BASE, { mtimeMs: 500, size: 10 })).toBe(false)
  })
})

describe('FileWatcher.evaluate', () => {
  let dir: string
  let file: string
  let watcher: FileWatcher

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cot-watch-'))
    file = join(dir, 'note.txt')
    writeFileSync(file, 'hello')
    watcher = new FileWatcher({ selfWriteTtlMs: 5000, awaitWriteFinishMs: 20 })
  })

  afterEach(async () => {
    await watcher.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('reports a modified file to the watching doc', () => {
    watcher.watch('doc1', file, BASE)
    const changes = watcher.evaluate('change', file, { mtimeMs: 2000, size: 10 })
    expect(changes).toEqual([{ docId: 'doc1', kind: 'modified' }])
  })

  it('does not report when the on-disk stat matches the snapshot', () => {
    watcher.watch('doc1', file, BASE)
    expect(watcher.evaluate('change', file, { mtimeMs: 1000, size: 10 })).toEqual([])
  })

  it('reports deletion regardless of stats', () => {
    watcher.watch('doc1', file, BASE)
    expect(watcher.evaluate('unlink', file, null)).toEqual([{ docId: 'doc1', kind: 'deleted' }])
  })

  it('ignores events for unwatched paths', () => {
    watcher.watch('doc1', file, BASE)
    const other = join(dir, 'other.txt')
    expect(watcher.evaluate('change', other, { mtimeMs: 9000, size: 99 })).toEqual([])
  })

  it('suppresses our own writes marked via markSaved', () => {
    watcher.watch('doc1', file, BASE)
    watcher.markSaved(file)
    expect(watcher.evaluate('change', file, { mtimeMs: 2000, size: 10 })).toEqual([])
  })

  it('does not suppress once the self-write window has expired', () => {
    const shortLived = new FileWatcher({ selfWriteTtlMs: 0, awaitWriteFinishMs: 20 })
    shortLived.watch('doc1', file, BASE)
    shortLived.markSaved(file)
    // ttl 0 means the entry is already expired by the time the event is evaluated
    expect(shortLived.evaluate('change', file, { mtimeMs: 2000, size: 10 })).toEqual([
      { docId: 'doc1', kind: 'modified' },
    ])
    return shortLived.close()
  })

  it('notifies every doc watching the same path', () => {
    watcher.watch('doc1', file, BASE)
    watcher.watch('doc2', file, BASE)
    const changes = watcher.evaluate('change', file, { mtimeMs: 2000, size: 10 })
    expect(changes).toContainEqual({ docId: 'doc1', kind: 'modified' })
    expect(changes).toContainEqual({ docId: 'doc2', kind: 'modified' })
    expect(changes).toHaveLength(2)
  })

  it('stops reporting after unwatch', () => {
    watcher.watch('doc1', file, BASE)
    watcher.unwatch('doc1')
    expect(watcher.evaluate('change', file, { mtimeMs: 2000, size: 10 })).toEqual([])
  })

  it('follows a doc to a new path (Save As) without leaking the old one', () => {
    watcher.watch('doc1', file, BASE)
    const renamed = join(dir, 'renamed.txt')
    writeFileSync(renamed, 'hello')
    watcher.watch('doc1', renamed, BASE)
    expect(watcher.evaluate('change', file, { mtimeMs: 2000, size: 10 })).toEqual([])
    expect(watcher.evaluate('change', renamed, { mtimeMs: 2000, size: 10 })).toEqual([
      { docId: 'doc1', kind: 'modified' },
    ])
  })
})
