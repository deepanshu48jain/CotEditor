import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let userDataDir = mkdtempSync(join(tmpdir(), 'cot-session-'))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
}))

const { parseSessionData, SESSION_VERSION } = await import('../src/main/windows/SessionStore')

/** a store instance reading the current temp dir with an empty cache */
async function freshStore() {
  vi.resetModules()
  const { sessionStore } = await import('../src/main/windows/SessionStore')
  return sessionStore
}

function writeSession(data: unknown): void {
  writeFileSync(join(userDataDir, 'session.json'), JSON.stringify(data), 'utf8')
}

beforeEach(() => {
  userDataDir = mkdtempSync(join(tmpdir(), 'cot-session-'))
})

afterEach(() => {
  rmSync(userDataDir, { recursive: true, force: true })
})

describe('SessionStore v3', () => {
  it('loads empty defaults when no session file exists', async () => {
    const store = await freshStore()
    expect(store.load()).toEqual({
      version: SESSION_VERSION,
      documentBounds: null,
      folderBounds: null,
      settingsBounds: null,
      windows: [],
    })
  })

  it('round-trips per-kind bounds and per-window state through flush', async () => {
    const store = await freshStore()
    store.setBoundsFor('document', { x: 10, y: 20, width: 800, height: 600 })
    store.setBoundsFor('folder', { x: 30, y: 40, width: 900, height: 700 })
    store.setBoundsFor('settings', { x: 50, y: 60, width: 820, height: 600 })
    store.setWindows([
      {
        folderRoot: null,
        bounds: { x: 1, y: 2, width: 300, height: 400 },
        alwaysOnTop: true,
        opacity: 0.8,
        files: [
          { path: 'C:\\a.txt', selection: { anchor: 3, head: 7 }, scrollTop: 120 },
          { path: 'C:\\b.md' },
        ],
        activeFilePath: 'C:\\b.md',
      },
    ])
    store.flush()

    const fresh = await freshStore()
    const data = fresh.load()
    expect(data.version).toBe(3)
    expect(data.documentBounds).toEqual({ x: 10, y: 20, width: 800, height: 600 })
    expect(data.folderBounds).toEqual({ x: 30, y: 40, width: 900, height: 700 })
    expect(data.settingsBounds).toEqual({ x: 50, y: 60, width: 820, height: 600 })
    expect(data.windows).toHaveLength(1)
    expect(data.windows[0]).toEqual({
      folderRoot: null,
      bounds: { x: 1, y: 2, width: 300, height: 400 },
      alwaysOnTop: true,
      opacity: 0.8,
      files: [
        { path: 'C:\\a.txt', selection: { anchor: 3, head: 7 }, scrollTop: 120 },
        { path: 'C:\\b.md' },
      ],
      activeFilePath: 'C:\\b.md',
    })
  })

  it('keeps setBounds as the document-window frame (pre-v3 callers)', async () => {
    const store = await freshStore()
    store.setBounds({ x: 5, y: 6, width: 700, height: 620 })
    expect(store.boundsFor('document')).toEqual({ x: 5, y: 6, width: 700, height: 620 })
    expect(store.boundsFor('folder')).toBeNull()
    store.flush()
    expect(JSON.parse(readFileSync(join(userDataDir, 'session.json'), 'utf8')).version).toBe(3)
  })
})

describe('SessionStore migration', () => {
  it('migrates a v1 single-window file into one window', async () => {
    writeSession({
      bounds: { x: 1, y: 2, width: 3, height: 4 },
      filePaths: ['C:\\a.txt', 'C:\\b.md'],
      activeFilePath: 'C:\\b.md',
      folderRoot: 'C:\\projects\\demo',
    })
    const data = (await freshStore()).load()
    expect(data.version).toBe(3)
    expect(data.documentBounds).toEqual({ x: 1, y: 2, width: 3, height: 4 })
    expect(data.windows).toEqual([
      {
        folderRoot: 'C:\\projects\\demo',
        bounds: null,
        alwaysOnTop: false,
        opacity: 1,
        files: [{ path: 'C:\\a.txt' }, { path: 'C:\\b.md' }],
        activeFilePath: 'C:\\b.md',
      },
    ])
  })

  it('migrates an empty v1 file into no windows', async () => {
    writeSession({ bounds: null, filePaths: [], folderRoot: null })
    expect((await freshStore()).load().windows).toEqual([])
  })

  it('migrates v2 windows[].filePaths into files[] and defaults the new fields', async () => {
    writeSession({
      bounds: { x: 10, y: 20, width: 800, height: 600 },
      windows: [
        { folderRoot: null, filePaths: ['C:\\a.txt'], activeFilePath: 'C:\\a.txt' },
        {
          folderRoot: 'C:\\projects\\demo',
          filePaths: ['C:\\projects\\demo\\x.txt'],
          activeFilePath: null,
        },
      ],
    })
    const data = (await freshStore()).load()
    expect(data.documentBounds).toEqual({ x: 10, y: 20, width: 800, height: 600 })
    expect(data.folderBounds).toBeNull()
    expect(data.windows[0]).toEqual({
      folderRoot: null,
      bounds: null,
      alwaysOnTop: false,
      opacity: 1,
      files: [{ path: 'C:\\a.txt' }],
      activeFilePath: 'C:\\a.txt',
    })
    expect(data.windows[1]?.files).toEqual([{ path: 'C:\\projects\\demo\\x.txt' }])
  })

  it('re-saves a migrated file in the v3 shape', async () => {
    writeSession({ bounds: null, windows: [{ folderRoot: null, filePaths: ['C:\\a.txt'] }] })
    const store = await freshStore()
    store.setBounds({ x: 0, y: 0, width: 640, height: 480 })
    store.flush()
    const raw = JSON.parse(readFileSync(join(userDataDir, 'session.json'), 'utf8'))
    expect(raw.version).toBe(3)
    expect(raw.windows[0].files).toEqual([{ path: 'C:\\a.txt' }])
    expect(raw.bounds).toBeUndefined()
  })
})

describe('parseSessionData', () => {
  it('degrades malformed input to defaults instead of throwing', () => {
    for (const raw of [null, undefined, 42, 'nope', [], { windows: 'nope' }]) {
      const data = parseSessionData(raw)
      expect(data.version).toBe(SESSION_VERSION)
      expect(data.windows).toEqual([])
      expect(data.documentBounds).toBeNull()
    }
  })

  it('ignores a file written by a newer schema', () => {
    const data = parseSessionData({
      version: 99,
      documentBounds: { x: 1, y: 1, width: 1, height: 1 },
      windows: [{ folderRoot: null, files: [{ path: 'C:\\a.txt' }] }],
    })
    expect(data.windows).toEqual([])
    expect(data.documentBounds).toBeNull()
  })

  it('drops malformed rows but keeps the sound ones', () => {
    const data = parseSessionData({
      version: 3,
      documentBounds: { x: 1, y: 2, width: 'wide', height: 4 },
      folderBounds: { x: 1, y: 2, width: 3, height: 4 },
      windows: [
        null,
        'nope',
        {
          folderRoot: 7,
          bounds: 'nope',
          opacity: 'clear',
          files: [{ path: 'C:\\a.txt', selection: { anchor: 1 }, scrollTop: 'top' }, 5, {}],
          activeFilePath: 12,
        },
      ],
    })
    expect(data.documentBounds).toBeNull()
    expect(data.folderBounds).toEqual({ x: 1, y: 2, width: 3, height: 4 })
    expect(data.windows).toEqual([
      {
        folderRoot: null,
        bounds: null,
        alwaysOnTop: false,
        opacity: 1,
        files: [{ path: 'C:\\a.txt' }],
        activeFilePath: null,
      },
    ])
  })

  it('is idempotent on already-migrated data', () => {
    const once = parseSessionData({
      version: 3,
      documentBounds: null,
      folderBounds: null,
      settingsBounds: null,
      windows: [
        {
          folderRoot: null,
          bounds: null,
          alwaysOnTop: true,
          opacity: 0.5,
          files: [{ path: 'C:\\a.txt', selection: { anchor: 0, head: 2 } }],
          activeFilePath: 'C:\\a.txt',
        },
      ],
    })
    expect(parseSessionData(once)).toEqual(once)
  })
})
