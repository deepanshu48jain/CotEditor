import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// point userData at a throwaway dir so user syntaxes/themes never touch the profile
let userDataDir = mkdtempSync(join(tmpdir(), 'cot-userdata-'))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) => (name === 'userData' ? userDataDir : ''),
    on: () => {},
  },
}))

const { syntaxManager } = await import('../src/main/userdata/SyntaxManager')
const { themeManager } = await import('../src/main/userdata/ThemeManager')

describe('SyntaxManager user CRUD', () => {
  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'cot-userdata-'))
    syntaxManager.invalidate()
  })

  afterEach(() => {
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('lists bundled syntaxes as bundled', () => {
    const items = syntaxManager.listDetailed()
    expect(items.length).toBeGreaterThan(50)
    expect(items.every((item) => item.origin === 'bundled')).toBe(true)
  })

  it('creates, renames, and deletes a user syntax', () => {
    const name = syntaxManager.create()
    expect(name).toBe('Untitled')
    expect(syntaxManager.listDetailed().find((i) => i.name === name)?.origin).toBe('user')

    syntaxManager.rename(name, 'My Lang')
    expect(syntaxManager.get('My Lang')).not.toBeNull()
    expect(syntaxManager.get(name)).toBeNull()

    syntaxManager.delete('My Lang')
    expect(syntaxManager.listDetailed().some((i) => i.name === 'My Lang')).toBe(false)
  })

  it('saving over a bundled name creates a customized copy; delete restores', () => {
    const files = syntaxManager.getFiles('JSON')
    expect(files).not.toBeNull()
    const info = JSON.parse(files!.info) as { kind?: string }
    info.kind = 'general' // flip something
    syntaxManager.save('JSON', { ...files!, info: JSON.stringify(info) })

    expect(syntaxManager.listDetailed().find((i) => i.name === 'JSON')?.origin).toBe('customized')
    expect(syntaxManager.get('JSON')?.kind).toBe('general')

    syntaxManager.delete('JSON')
    expect(syntaxManager.listDetailed().find((i) => i.name === 'JSON')?.origin).toBe('bundled')
    expect(syntaxManager.get('JSON')?.kind).toBe('code')
  })

  it('duplicates with "copy" naming and rejects invalid definitions', () => {
    const copy = syntaxManager.duplicate('JSON')
    expect(copy).toBe('JSON copy')
    expect(syntaxManager.get(copy)).not.toBeNull()

    expect(() => syntaxManager.save('Bad', { info: '{not json' })).toThrow()
    expect(() => syntaxManager.rename('JSON copy', 'a|b')).toThrow()
  })

  it('user file maps win over the bundled resolver', () => {
    const name = syntaxManager.create()
    const files = syntaxManager.getFiles(name)!
    const info = JSON.parse(files.info) as Record<string, unknown>
    info.fileMap = { extensions: ['zzz'] }
    syntaxManager.save(name, { ...files, info: JSON.stringify(info) })

    expect(syntaxManager.resolveSyntaxName({ filename: 'test.zzz' })).toBe(name)
  })
})

describe('ThemeManager user CRUD', () => {
  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), 'cot-userdata-'))
    themeManager.invalidate()
  })

  afterEach(() => {
    rmSync(userDataDir, { recursive: true, force: true })
  })

  it('lists bundled themes as bundled', () => {
    const items = themeManager.listDetailed()
    expect(items.length).toBeGreaterThanOrEqual(13)
    expect(items.every((item) => item.origin === 'bundled')).toBe(true)
  })

  it('customizes a bundled theme and restores it', () => {
    const raw = themeManager.getRaw('Anura')!
    const parsed = JSON.parse(raw) as Record<string, { color?: string }>
    parsed.text = { ...parsed.text, color: '#123456' }
    themeManager.save('Anura', JSON.stringify(parsed))
    themeManager.invalidate()

    expect(themeManager.listDetailed().find((i) => i.name === 'Anura')?.origin).toBe('customized')
    expect(themeManager.parsed('Anura')?.text).toBe('#123456')

    themeManager.delete('Anura')
    themeManager.invalidate()
    expect(themeManager.listDetailed().find((i) => i.name === 'Anura')?.origin).toBe('bundled')
    expect(themeManager.parsed('Anura')?.text).not.toBe('#123456')
  })

  it('duplicates, renames user themes, and validates JSON', () => {
    const copy = themeManager.duplicate('Mono')
    expect(copy).toBe('Mono copy')
    themeManager.rename(copy, 'My Mono')
    expect(themeManager.getRaw('My Mono')).not.toBeNull()

    expect(() => themeManager.save('Bad', 'not json')).toThrow()
    expect(() => themeManager.rename('Mono', 'X')).toThrow() // bundled: fixed name
    expect(() => themeManager.delete('Kawazu')).toThrow() // bundled: no user copy
  })
})
