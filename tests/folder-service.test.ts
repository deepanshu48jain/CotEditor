import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const trashItem = vi.fn(async (_path: string) => {})
const writeText = vi.fn((_text: string) => {})

const userDataDir = mkdtempSync(join(tmpdir(), 'cot-folder-userdata-'))

vi.mock('electron', () => ({
  // FolderService now asks the settings/syntax services for the default
  // new-file extension, and both of those reach for `app`
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
  shell: {
    trashItem: (path: string) => trashItem(path),
    showItemInFolder: () => {},
    readShortcutLink: () => {
      throw new Error('not a shortcut')
    },
  },
  clipboard: { writeText: (text: string) => writeText(text) },
}))

const { readFolderEntries, performFileOp, FolderSession, MAX_DIR_ENTRIES, MAX_NAME_LENGTH } =
  await import('../src/main/documents/FolderService')

describe('readFolderEntries', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cot-folder-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('lists directories first, then files, sorted case-insensitively and numerically', async () => {
    writeFileSync(join(dir, 'beta.txt'), '')
    writeFileSync(join(dir, 'item10.txt'), '')
    writeFileSync(join(dir, 'item2.txt'), '')
    mkdirSync(join(dir, 'Alpha'))
    mkdirSync(join(dir, 'zeta'))
    const result = await readFolderEntries(dir)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries.map((e) => e.name)).toEqual([
      'Alpha',
      'zeta',
      'beta.txt',
      'item2.txt',
      'item10.txt',
    ])
    expect(result.entries[0]?.kind).toBe('directory')
    expect(result.entries[2]?.kind).toBe('file')
    expect(result.truncated).toBe(false)
  })

  it('marks dotfiles as hidden', async () => {
    writeFileSync(join(dir, '.gitignore'), '')
    writeFileSync(join(dir, 'visible.txt'), '')
    const result = await readFolderEntries(dir)
    if (!result.ok) throw new Error('read failed')
    expect(result.entries.find((e) => e.name === '.gitignore')?.hidden).toBe(true)
    expect(result.entries.find((e) => e.name === 'visible.txt')?.hidden).toBe(false)
  })

  it('classifies symlinks as aliases carrying their target', async () => {
    const targetDir = join(dir, 'real')
    mkdirSync(targetDir)
    try {
      symlinkSync(targetDir, join(dir, 'link'), 'junction')
    } catch {
      return // symlink creation can need privileges; skip silently
    }
    const result = await readFolderEntries(dir)
    if (!result.ok) throw new Error('read failed')
    const link = result.entries.find((e) => e.name === 'link')
    expect(link?.isAlias).toBe(true)
    expect(link?.kind).toBe('directory')
    expect(link?.aliasTarget?.toLowerCase()).toBe(targetDir.toLowerCase())
  })

  it('reports unreadable directories as an error result', async () => {
    const result = await readFolderEntries(join(dir, 'does-not-exist'))
    expect(result.ok).toBe(false)
  })

  it('exposes the entry cap for pathological directories', () => {
    expect(MAX_DIR_ENTRIES).toBeGreaterThan(0)
  })
})

describe('performFileOp', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cot-fileop-'))
    trashItem.mockClear()
    writeText.mockClear()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  // the default syntax is Plain Text, whose first extension is `txt`
  it('names new files after the default syntax extension, then numbers them', async () => {
    const first = await performFileOp({ op: 'createFile', dir })
    expect(first).toMatchObject({ ok: true, path: join(dir, 'Untitled.txt') })
    const second = await performFileOp({ op: 'createFile', dir })
    expect(second).toMatchObject({ ok: true, path: join(dir, 'Untitled 2.txt') })
  })

  it('creates untitled folders with numbered variants', async () => {
    const first = await performFileOp({ op: 'createFolder', dir })
    expect(first).toMatchObject({ ok: true, path: join(dir, 'untitled folder') })
    const second = await performFileOp({ op: 'createFolder', dir })
    expect(second).toMatchObject({ ok: true, path: join(dir, 'untitled folder 2') })
  })

  it('renames a file and rejects collisions and invalid names', async () => {
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    writeFileSync(a, 'x')
    writeFileSync(b, 'y')

    const renamed = await performFileOp({ op: 'rename', path: a, newName: 'c.txt' })
    expect(renamed).toMatchObject({ ok: true, path: join(dir, 'c.txt') })
    expect(existsSync(join(dir, 'c.txt'))).toBe(true)

    const collision = await performFileOp({ op: 'rename', path: b, newName: 'c.txt' })
    expect(collision.ok).toBe(false)

    const invalid = await performFileOp({ op: 'rename', path: b, newName: 'bad|name' })
    expect(invalid.ok).toBe(false)
  })

  it('rejects empty, separator-bearing, newline-bearing and over-long names', async () => {
    const b = join(dir, 'b.txt')
    writeFileSync(b, 'y')

    for (const newName of ['', '   ', 'a/b.txt', 'a:b.txt', 'a\nb.txt']) {
      expect(await performFileOp({ op: 'rename', path: b, newName })).toMatchObject({ ok: false })
    }

    const tooLong = `${'n'.repeat(MAX_NAME_LENGTH)}.txt`
    expect(tooLong.length).toBeGreaterThan(MAX_NAME_LENGTH)
    expect(await performFileOp({ op: 'rename', path: b, newName: tooLong })).toMatchObject({
      ok: false,
    })

    // exactly at the limit is still allowed
    const atLimit = `${'n'.repeat(MAX_NAME_LENGTH - 4)}.txt`
    expect(atLimit.length).toBe(MAX_NAME_LENGTH)
    expect(await performFileOp({ op: 'rename', path: b, newName: atLimit })).toMatchObject({
      ok: true,
    })
  })

  it('duplicates files with upstream "copy" naming', async () => {
    const a = join(dir, 'note.txt')
    writeFileSync(a, 'content')
    const first = await performFileOp({ op: 'duplicate', path: a })
    expect(first).toMatchObject({ ok: true, path: join(dir, 'note copy.txt') })
    const second = await performFileOp({ op: 'duplicate', path: a })
    expect(second).toMatchObject({ ok: true, path: join(dir, 'note copy 2.txt') })
  })

  it('duplicates directories recursively', async () => {
    const sub = join(dir, 'pack')
    mkdirSync(sub)
    writeFileSync(join(sub, 'inner.txt'), 'x')
    const result = await performFileOp({ op: 'duplicate', path: sub })
    expect(result).toMatchObject({ ok: true, path: join(dir, 'pack copy') })
    expect(existsSync(join(dir, 'pack copy', 'inner.txt'))).toBe(true)
  })

  it('routes trash through shell.trashItem (Recycle Bin)', async () => {
    const a = join(dir, 'gone.txt')
    writeFileSync(a, 'x')
    const result = await performFileOp({ op: 'trash', path: a })
    expect(result.ok).toBe(true)
    expect(trashItem).toHaveBeenCalledWith(a)
  })

  it('copies the path to the clipboard', async () => {
    const result = await performFileOp({ op: 'copyPath', path: dir })
    expect(result.ok).toBe(true)
    expect(writeText).toHaveBeenCalledWith(dir)
  })
})

describe('FolderSession', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cot-session-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('pushes a debounced refresh for a watched directory when its contents change', async () => {
    const changes: string[] = []
    const session = new FolderSession(dir, ({ dir: changed }) => changes.push(changed))
    try {
      const read = await session.readDir(dir)
      expect(read.ok).toBe(true)

      // chokidar needs a beat to arm before the first event
      await new Promise((r) => setTimeout(r, 300))
      writeFileSync(join(dir, 'new.txt'), 'x')

      await vi.waitFor(
        () => {
          expect(changes.length).toBeGreaterThan(0)
        },
        { timeout: 4000, interval: 100 },
      )
      expect(changes[0]).toBe(dir)
    } finally {
      await session.close()
    }
  })

  it('stops pushing after unwatchDir', async () => {
    const changes: string[] = []
    const session = new FolderSession(dir, ({ dir: changed }) => changes.push(changed))
    try {
      await session.readDir(dir)
      await new Promise((r) => setTimeout(r, 300))
      session.unwatchDir(dir)
      writeFileSync(join(dir, 'late.txt'), 'x')
      await new Promise((r) => setTimeout(r, 600))
      expect(changes).toEqual([])
    } finally {
      await session.close()
    }
  })
})
