import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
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
