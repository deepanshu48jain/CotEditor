import { describe, expect, it } from 'vitest'
import { newDocumentTarget } from '@renderer/app/documentCommands'
import { baseNameLength, validateFileName } from '@renderer/panels/RenameDialog'
import { formatVersionSize, formatVersionTimestamp } from '@renderer/panels/VersionBrowserPanel'

/**
 * The pure decisions behind the renderer's document commands: where File > New
 * puts a document, whether a proposed file name is legal, and how a saved
 * revision is labelled.
 */

describe('newDocumentTarget (File > New)', () => {
  it('opens a window with the macOS factory default outside full screen', () => {
    expect(newDocumentTarget(-1, false, false)).toBe('window')
  })

  it('opens a tab with the factory default while full screen', () => {
    expect(newDocumentTarget(-1, true, false)).toBe('tab')
  })

  it('follows an explicit tabbing preference', () => {
    expect(newDocumentTarget(0, true, false)).toBe('window')
    expect(newDocumentTarget(1, false, false)).toBe('tab')
  })

  it('always spawns a window from a folder window (single-child)', () => {
    for (const pref of [-1, 0, 1, 2]) {
      for (const fullscreen of [false, true]) {
        expect(newDocumentTarget(pref, fullscreen, true), `pref ${pref}`).toBe('window')
      }
    }
  })
})

describe('validateFileName (Rename… mirror of main’s rules)', () => {
  it('accepts an ordinary file name', () => {
    expect(validateFileName('notes.txt')).toBeNull()
    expect(validateFileName('日本語のメモ.md')).toBeNull()
    expect(validateFileName('.gitignore')).toBeNull()
  })

  it('rejects an empty or blank name', () => {
    expect(validateFileName('')).not.toBeNull()
    expect(validateFileName('   ')).not.toBeNull()
  })

  it('rejects names longer than 255 characters', () => {
    expect(validateFileName('a'.repeat(255))).toBeNull()
    expect(validateFileName('a'.repeat(256))).not.toBeNull()
  })

  it('rejects every character the file system forbids', () => {
    for (const char of ['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
      expect(validateFileName(`na${char}me.txt`), `char ${char}`).not.toBeNull()
    }
  })

  it('rejects line breaks and other control characters', () => {
    expect(validateFileName('na\nme.txt')).not.toBeNull()
    expect(validateFileName('na\rme.txt')).not.toBeNull()
    expect(validateFileName('na\tme.txt')).not.toBeNull()
  })

  it('rejects the reserved directory names', () => {
    expect(validateFileName('.')).not.toBeNull()
    expect(validateFileName('..')).not.toBeNull()
  })

  it('explains a rejection the way the main process does', () => {
    // the wording mirrors DocumentStore.fileNameRejection so the pre-flight
    // message and a failure reported by main read identically
    expect(validateFileName('')).toBe('The name cannot be empty.')
    expect(validateFileName('a'.repeat(256))).toBe('The name must be 255 characters or fewer.')
    expect(validateFileName('a/b')).toBe(
      'The name cannot contain any of the characters \\ / : * ? " < > |.',
    )
    expect(validateFileName('..')).toBe('The name is reserved.')
  })
})

describe('baseNameLength (macOS pre-selects the base name)', () => {
  it('stops before the extension', () => {
    expect(baseNameLength('notes.txt')).toBe(5)
    // only the last extension is left out of the selection, as in Finder
    expect(baseNameLength('archive.tar.gz')).toBe(11)
  })

  it('selects everything when there is no extension', () => {
    expect(baseNameLength('README')).toBe(6)
  })

  it('keeps a leading dot selected (dotfiles have no base name)', () => {
    expect(baseNameLength('.gitignore')).toBe(10)
  })
})

describe('version list formatting', () => {
  const at = (year: number, month: number, day: number, hour: number, minute: number): number =>
    new Date(year, month - 1, day, hour, minute).getTime()

  it('labels today and yesterday relatively', () => {
    const now = at(2026, 7, 25, 15, 0)
    expect(formatVersionTimestamp(at(2026, 7, 25, 10, 32), now)).toMatch(/^Today at /)
    expect(formatVersionTimestamp(at(2026, 7, 24, 18, 4), now)).toMatch(/^Yesterday at /)
  })

  it('spells out older dates', () => {
    const now = at(2026, 7, 25, 15, 0)
    const label = formatVersionTimestamp(at(2026, 7, 20, 9, 15), now)
    expect(label).not.toMatch(/^(Today|Yesterday)/)
    expect(label).toContain(' at ')
  })

  it('handles a month boundary for yesterday', () => {
    const now = at(2026, 8, 1, 9, 0)
    expect(formatVersionTimestamp(at(2026, 7, 31, 23, 50), now)).toMatch(/^Yesterday at /)
  })

  it('reuses the status bar byte formatter for sizes', () => {
    expect(formatVersionSize(0)).toBe('Zero bytes')
    expect(formatVersionSize(1)).toBe('1 byte')
    expect(formatVersionSize(2048)).toBe('2 KB')
  })
})
