import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let userDataDir = mkdtempSync(join(tmpdir(), 'cot-versions-'))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
}))

const { versionStore } = await import('../src/main/documents/VersionStore')

/** the on-disk directory VersionStore keys a document by */
function versionDir(path: string): string {
  const key = createHash('sha1').update(resolve(path).toLowerCase()).digest('hex')
  return join(userDataDir, 'Versions', key)
}

const DAY_MS = 24 * 60 * 60 * 1000

let workDir: string
let docPath: string

beforeEach(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'cot-versions-'))
  workDir = mkdtempSync(join(tmpdir(), 'cot-versions-doc-'))
  docPath = join(workDir, 'note.txt')
  writeFileSync(docPath, 'on disk')
})

afterEach(() => {
  rmSync(userDataDir, { recursive: true, force: true })
  rmSync(workDir, { recursive: true, force: true })
})

describe('VersionStore — record / list / read', () => {
  it('round-trips a revision', () => {
    versionStore.recordSave(docPath, 'first revision')

    const versions = versionStore.list(docPath)
    expect(versions).toHaveLength(1)
    const [only] = versions
    expect(only?.size).toBe(Buffer.byteLength('first revision', 'utf8'))
    expect(only?.savedAt).toBeGreaterThan(0)
    expect(versionStore.read(docPath, only!.id)).toEqual({ text: 'first revision' })
  })

  it('lists revisions newest first', () => {
    versionStore.recordSave(docPath, 'one')
    versionStore.recordSave(docPath, 'two')
    versionStore.recordSave(docPath, 'three')

    const versions = versionStore.list(docPath)
    expect(versions).toHaveLength(3)
    expect(versions.map((v) => versionStore.read(docPath, v.id)?.text)).toEqual([
      'three',
      'two',
      'one',
    ])
    expect(versions[0]!.savedAt).toBeGreaterThanOrEqual(versions[1]!.savedAt)
    expect(versions[1]!.savedAt).toBeGreaterThanOrEqual(versions[2]!.savedAt)
  })

  it('preserves non-ASCII text through the snapshot', () => {
    versionStore.recordSave(docPath, 'héllo 🌱 世界')
    const [only] = versionStore.list(docPath)
    expect(versionStore.read(docPath, only!.id)?.text).toBe('héllo 🌱 世界')
  })

  it('records nothing for a save with identical bytes', () => {
    versionStore.recordSave(docPath, 'same')
    versionStore.recordSave(docPath, 'same')
    versionStore.recordSave(docPath, 'same')
    expect(versionStore.list(docPath)).toHaveLength(1)

    // a genuine change still records, and so does reverting back to the old text
    versionStore.recordSave(docPath, 'different')
    versionStore.recordSave(docPath, 'same')
    expect(versionStore.list(docPath)).toHaveLength(3)
  })

  it('keeps documents with different paths apart', () => {
    const other = join(workDir, 'other.txt')
    writeFileSync(other, '')
    versionStore.recordSave(docPath, 'mine')
    versionStore.recordSave(other, 'theirs')

    expect(versionStore.list(docPath)).toHaveLength(1)
    expect(versionStore.list(other)).toHaveLength(1)
    expect(versionStore.read(other, versionStore.list(other)[0]!.id)?.text).toBe('theirs')
  })

  it('folds path case, as Windows file systems do', () => {
    versionStore.recordSave(docPath, 'cased')
    expect(versionStore.list(docPath.toUpperCase())).toHaveLength(1)
  })

  it('returns nothing for an unknown document or revision id', () => {
    expect(versionStore.list(join(workDir, 'never-saved.txt'))).toEqual([])
    expect(versionStore.read(docPath, '123')).toBeNull()

    versionStore.recordSave(docPath, 'x')
    expect(versionStore.read(docPath, '999999999999')).toBeNull()
  })

  it('refuses ids that are not generated stems', () => {
    versionStore.recordSave(docPath, 'x')
    expect(versionStore.read(docPath, '../index')).toBeNull()
    expect(versionStore.read(docPath, 'index.json')).toBeNull()
  })
})

describe('VersionStore — pruning', () => {
  it('keeps only the newest 50 revisions and deletes their snapshots', () => {
    for (let n = 0; n < 60; n++) versionStore.recordSave(docPath, `revision ${n}`)

    const versions = versionStore.list(docPath)
    expect(versions).toHaveLength(50)
    expect(versionStore.read(docPath, versions[0]!.id)?.text).toBe('revision 59')
    expect(versionStore.read(docPath, versions[49]!.id)?.text).toBe('revision 10')

    const snapshots = readdirSync(versionDir(docPath)).filter((n) => n.endsWith('.snap'))
    expect(snapshots).toHaveLength(50)
  })
})

describe('VersionStore — corrupt state', () => {
  it('degrades to an empty history when index.json is unreadable', () => {
    versionStore.recordSave(docPath, 'first')
    const dir = versionDir(docPath)
    writeFileSync(join(dir, 'index.json'), '{ this is not json')

    expect(() => versionStore.list(docPath)).not.toThrow()
    expect(versionStore.list(docPath)).toEqual([])

    // and recording starts a fresh history rather than throwing
    expect(() => versionStore.recordSave(docPath, 'after corruption')).not.toThrow()
    const versions = versionStore.list(docPath)
    expect(versions).toHaveLength(1)
    expect(versionStore.read(docPath, versions[0]!.id)?.text).toBe('after corruption')
  })

  it('drops index rows that are not well-formed', () => {
    versionStore.recordSave(docPath, 'good')
    const dir = versionDir(docPath)
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as {
      path: string
      versions: unknown[]
    }
    index.versions.push({ id: 'not-a-stem', savedAt: 'soon' }, null)
    writeFileSync(join(dir, 'index.json'), JSON.stringify(index))

    expect(versionStore.list(docPath)).toHaveLength(1)
  })

  it('never throws from recordSave, whatever the file system does', () => {
    // a file where the version directory should be makes every write fail
    const dir = versionDir(docPath)
    mkdirSync(join(userDataDir, 'Versions'), { recursive: true })
    writeFileSync(dir, 'not a directory')

    expect(() => versionStore.recordSave(docPath, 'text')).not.toThrow()
    expect(versionStore.list(docPath)).toEqual([])
  })
})

describe('VersionStore — pruneOrphans', () => {
  /** backdate every file in a version directory (and its index rows) */
  function backdate(path: string, ageMs: number): void {
    const dir = versionDir(path)
    const when = Date.now() - ageMs
    const indexPath = join(dir, 'index.json')
    try {
      const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
        path: string
        versions: Array<{ savedAt: number }>
      }
      for (const version of index.versions) version.savedAt = when
      writeFileSync(indexPath, JSON.stringify(index))
    } catch {
      // an index this test deliberately broke stays broken
    }
    const seconds = when / 1000
    for (const name of readdirSync(dir)) utimesSync(join(dir, name), seconds, seconds)
  }

  it('keeps a history whose document still exists, however old', () => {
    versionStore.recordSave(docPath, 'text')
    backdate(docPath, 400 * DAY_MS)

    versionStore.pruneOrphans()
    expect(versionStore.list(docPath)).toHaveLength(1)
  })

  it('keeps a recently deleted document’s history', () => {
    versionStore.recordSave(docPath, 'text')
    backdate(docPath, 30 * DAY_MS)
    rmSync(docPath)

    versionStore.pruneOrphans()
    expect(versionStore.list(docPath)).toHaveLength(1)
  })

  it('sweeps a deleted document’s history once it ages past 90 days', () => {
    versionStore.recordSave(docPath, 'text')
    backdate(docPath, 91 * DAY_MS)
    rmSync(docPath)

    versionStore.pruneOrphans()
    expect(existsSync(versionDir(docPath))).toBe(false)
    expect(versionStore.list(docPath)).toEqual([])
  })

  it('sweeps an aged history whose index is unreadable', () => {
    versionStore.recordSave(docPath, 'text')
    writeFileSync(join(versionDir(docPath), 'index.json'), 'broken')
    backdate(docPath, 91 * DAY_MS)

    // the document still exists, but a broken index leaves no path to check
    versionStore.pruneOrphans()
    expect(existsSync(versionDir(docPath))).toBe(false)
  })

  it('does nothing when no history has ever been recorded', () => {
    expect(() => versionStore.pruneOrphans()).not.toThrow()
  })
})
