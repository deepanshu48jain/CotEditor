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
  it('round-trips bounds and per-window state through flush', async () => {
    sessionStore.setBounds({ x: 10, y: 20, width: 800, height: 600 })
    sessionStore.setWindows([
      { folderRoot: null, filePaths: ['C:\\a.txt', 'C:\\b.md'], activeFilePath: 'C:\\b.md' },
      { folderRoot: 'C:\\projects\\demo', filePaths: ['C:\\projects\\demo\\x.txt'], activeFilePath: 'C:\\projects\\demo\\x.txt' },
    ])
    sessionStore.flush()

    // a fresh import would re-read the file; simulate by resetting the cache
    // via a fresh module instance
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    const data = fresh.load()
    expect(data.bounds).toEqual({ x: 10, y: 20, width: 800, height: 600 })
    expect(data.windows).toHaveLength(2)
    expect(data.windows[0]).toEqual({
      folderRoot: null,
      filePaths: ['C:\\a.txt', 'C:\\b.md'],
      activeFilePath: 'C:\\b.md',
    })
    expect(data.windows[1]?.folderRoot).toBe('C:\\projects\\demo')
  })

  it('loads empty defaults when no session file exists', async () => {
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    expect(fresh.load()).toEqual({ bounds: null, windows: [] })
  })

  it('migrates a legacy single-window session file into one window', async () => {
    // pre-per-window session.json (written by an older build)
    writeFileSync(
      join(userDataDir, 'session.json'),
      JSON.stringify({
        bounds: null,
        filePaths: ['C:\\a.txt', 'C:\\b.md'],
        activeFilePath: 'C:\\b.md',
        folderRoot: 'C:\\projects\\demo',
      }),
      'utf8',
    )
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    const data = fresh.load()
    expect(data.windows).toEqual([
      {
        folderRoot: 'C:\\projects\\demo',
        filePaths: ['C:\\a.txt', 'C:\\b.md'],
        activeFilePath: 'C:\\b.md',
      },
    ])
  })

  it('migrates an empty legacy session file into no windows', async () => {
    writeFileSync(
      join(userDataDir, 'session.json'),
      JSON.stringify({ bounds: null, filePaths: [], folderRoot: null }),
      'utf8',
    )
    vi.resetModules()
    const { sessionStore: fresh } = await import('../src/main/windows/SessionStore')
    expect(fresh.load().windows).toEqual([])
  })
})
