import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let userDataDir = mkdtempSync(join(tmpdir(), 'cot-autosave-'))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
}))

const { autosaveService } = await import('../src/main/documents/AutosaveService')
const { sessionStore } = await import('../src/main/windows/SessionStore')

beforeEach(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'cot-autosave-'))
})

afterEach(() => {
  rmSync(userDataDir, { recursive: true, force: true })
})

describe('AutosaveService', () => {
  const entry = {
    path: 'C:\\proj\\a.txt',
    displayName: 'a.txt',
    encoding: 'utf-8',
    lineEnding: 'lf' as const,
    syntaxName: null,
    text: 'unsaved work',
    savedAt: 1,
  }

  it('records and lists pending entries', () => {
    autosaveService.record('doc1', entry)
    autosaveService.record('doc2', { ...entry, path: null, text: 'untitled work' })

    const pending = autosaveService.pending()
    expect(pending).toHaveLength(2)
    expect(pending.find((p) => p.docId === 'doc1')?.entry.text).toBe('unsaved work')
    expect(pending.find((p) => p.docId === 'doc2')?.entry.path).toBeNull()
  })

  it('re-recording overwrites atomically', () => {
    autosaveService.record('doc1', entry)
    autosaveService.record('doc1', { ...entry, text: 'newer' })
    expect(autosaveService.pending()).toHaveLength(1)
    expect(autosaveService.pending()[0]?.entry.text).toBe('newer')
  })

  it('clear removes the entry and tolerates missing files', () => {
    autosaveService.record('doc1', entry)
    autosaveService.clear('doc1')
    autosaveService.clear('doc1') // second clear: no throw
    expect(autosaveService.pending()).toHaveLength(0)
  })
})

describe('SessionStore', () => {
  it('round-trips bounds and file paths through flush', async () => {
    sessionStore.setBounds({ x: 10, y: 20, width: 800, height: 600 })
    sessionStore.setFilePaths(['C:\\a.txt', 'C:\\b.md'])
    sessionStore.flush()

    // a fresh import would re-read the file; simulate by resetting the cache
    // via a fresh module instance
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    const data = fresh.load()
    expect(data.bounds).toEqual({ x: 10, y: 20, width: 800, height: 600 })
    expect(data.filePaths).toEqual(['C:\\a.txt', 'C:\\b.md'])
  })

  it('loads empty defaults when no session file exists', async () => {
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    expect(fresh.load()).toEqual({ bounds: null, filePaths: [], activeFilePath: null, folderRoot: null })
  })

  it('round-trips the active file path through flush', async () => {
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    fresh.setActiveFilePath('C:\\b.md')
    fresh.flush()
    vi.resetModules()
    const { sessionStore: reloaded } = await import('../src/main/windows/SessionStore')
    expect(reloaded.load().activeFilePath).toBe('C:\\b.md')
  })

  it('treats a session file saved without activeFilePath as null', async () => {
    // pre-activeFilePath session.json (written by an older build)
    writeFileSync(
      join(userDataDir, 'session.json'),
      JSON.stringify({ bounds: null, filePaths: ['C:\\a.txt'], folderRoot: null }),
      'utf8',
    )
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    const data = fresh.load()
    expect(data.filePaths).toEqual(['C:\\a.txt'])
    expect(data.activeFilePath).toBeNull()
  })

  it('persists and clears the browsed folder root', async () => {
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    fresh.setFolderRoot('C:\\projects\\demo')
    fresh.flush()
    vi.resetModules()
    const { sessionStore: reloaded } = await import('../src/main/windows/SessionStore')
    expect(reloaded.load().folderRoot).toBe('C:\\projects\\demo')
    reloaded.setFolderRoot(null)
    reloaded.flush()
    vi.resetModules()
    const { sessionStore: cleared } = await import('../src/main/windows/SessionStore')
    expect(cleared.load().folderRoot).toBeNull()
  })
})
