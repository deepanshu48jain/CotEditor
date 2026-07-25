import { describe, expect, it } from 'vitest'
import type { FolderEntry } from '@shared/ipc/channels'
import { formatByteCount } from '@shared/documents/byteCount'
import {
  fileExtension,
  formatModifiedDate,
  openTargetPath,
  pathKey,
  previewKindLabel,
  previewMediaKind,
  routeForEntry,
  toFileUrl,
} from '@renderer/shell/FileBrowser/previewModel'

/**
 * File-browser open routing and the preview pane's type decisions
 * (Swift: DirectoryDocument's Document-vs-PreviewDocument split).
 */

function entry(overrides: Partial<FolderEntry> = {}): FolderEntry {
  return {
    name: 'file.txt',
    path: 'C:\\work\\file.txt',
    kind: 'file',
    isAlias: false,
    aliasTarget: null,
    hidden: false,
    ...overrides,
  }
}

describe('openTargetPath', () => {
  it('opens the file itself when it is not an alias', () => {
    expect(openTargetPath(entry())).toBe('C:\\work\\file.txt')
  })

  it('opens the alias target instead of the link file', () => {
    const alias = entry({ isAlias: true, aliasTarget: 'D:\\real\\file.txt' })
    expect(openTargetPath(alias)).toBe('D:\\real\\file.txt')
  })

  it('falls back to the link itself when the target is unresolved', () => {
    expect(openTargetPath(entry({ isAlias: true, aliasTarget: null }))).toBe('C:\\work\\file.txt')
  })
})

describe('routeForEntry', () => {
  it('expands a directory rather than opening anything', () => {
    const route = routeForEntry(entry({ kind: 'directory', path: 'C:\\work\\src' }), 'text')
    expect(route).toEqual({ kind: 'expand', dirPath: 'C:\\work\\src' })
  })

  it('expands a directory alias at its target', () => {
    const route = routeForEntry(
      entry({ kind: 'directory', isAlias: true, aliasTarget: 'D:\\real\\src' }),
      'text',
    )
    expect(route).toEqual({ kind: 'expand', dirPath: 'D:\\real\\src' })
  })

  it("sends a 'text' classification to the editor", () => {
    expect(routeForEntry(entry(), 'text')).toEqual({ kind: 'text', path: 'C:\\work\\file.txt' })
  })

  it("sends a 'preview' classification to the preview pane", () => {
    const png = entry({ name: 'a.png', path: 'C:\\work\\a.png' })
    expect(routeForEntry(png, 'preview')).toEqual({ kind: 'preview', path: 'C:\\work\\a.png' })
  })

  it('forces the editor route when no classification is supplied (Open as Plain Text)', () => {
    const png = entry({ name: 'a.png', path: 'C:\\work\\a.png' })
    expect(routeForEntry(png, null)).toEqual({ kind: 'text', path: 'C:\\work\\a.png' })
  })

  it('routes the alias target, not the link file', () => {
    const alias = entry({ isAlias: true, aliasTarget: 'D:\\real\\a.mp4' })
    expect(routeForEntry(alias, 'preview')).toEqual({ kind: 'preview', path: 'D:\\real\\a.mp4' })
  })
})

describe('previewMediaKind', () => {
  it('recognizes images the main process can hand over as data URLs', () => {
    for (const path of ['a.PNG', 'b.jpeg', 'c.webp', 'd.svg', 'e.avif']) {
      expect(previewMediaKind(path)).toBe('image')
    }
  })

  it('recognizes audio and video', () => {
    expect(previewMediaKind('song.mp3')).toBe('audio')
    expect(previewMediaKind('song.FLAC')).toBe('audio')
    expect(previewMediaKind('clip.mp4')).toBe('video')
    expect(previewMediaKind('clip.mkv')).toBe('video')
  })

  it('recognizes PDFs', () => {
    expect(previewMediaKind('C:\\docs\\manual.pdf')).toBe('pdf')
  })

  it('falls back to the metadata card for everything else', () => {
    expect(previewMediaKind('archive.zip')).toBe('other')
    expect(previewMediaKind('binary')).toBe('other')
    expect(previewMediaKind('.gitignore')).toBe('other')
  })
})

describe('fileExtension', () => {
  it('lowercases and keeps the dot', () => {
    expect(fileExtension('C:\\a\\B.TXT')).toBe('.txt')
  })

  it('treats a dotfile as extensionless', () => {
    expect(fileExtension('C:\\a\\.gitignore')).toBe('')
  })

  it('ignores dots in parent directories', () => {
    expect(fileExtension('C:\\a.b\\readme')).toBe('')
  })
})

describe('previewKindLabel', () => {
  it('names the kind and the extension', () => {
    expect(previewKindLabel('a.mp4')).toBe('Movie (MP4)')
    expect(previewKindLabel('a.pdf')).toBe('PDF Document (PDF)')
    expect(previewKindLabel('LICENSE')).toBe('Document')
  })
})

describe('toFileUrl', () => {
  it('keeps the drive letter colon intact', () => {
    expect(toFileUrl('C:\\work\\a.mp4')).toBe('file:///C:/work/a.mp4')
  })

  it('percent-encodes spaces and other unsafe characters', () => {
    expect(toFileUrl('C:\\my docs\\a#b.pdf')).toBe('file:///C:/my%20docs/a%23b.pdf')
  })

  it('keeps a UNC host in the authority position', () => {
    expect(toFileUrl('\\\\server\\share\\a.mp3')).toBe('file://server/share/a.mp3')
  })
})

describe('pathKey', () => {
  it('is case- and separator-insensitive', () => {
    expect(pathKey('C:/Work/A.TXT')).toBe(pathKey('c:\\work\\a.txt'))
  })

  it('ignores a trailing separator', () => {
    expect(pathKey('C:\\work\\')).toBe(pathKey('C:\\work'))
  })
})

describe('preview metadata card', () => {
  it('prints sizes the way macOS does (decimal units, one decimal, no .0)', () => {
    expect(formatByteCount(0)).toBe('0 bytes')
    expect(formatByteCount(1)).toBe('1 byte')
    expect(formatByteCount(999)).toBe('999 bytes')
    expect(formatByteCount(1000)).toBe('1 KB')
    expect(formatByteCount(1500)).toBe('1.5 KB')
    expect(formatByteCount(1_200_000)).toBe('1.2 MB')
    expect(formatByteCount(1_200_000_000)).toBe('1.2 GB')
    expect(formatByteCount(2_000_000_000_000)).toBe('2 TB')
  })

  it('never renders NaN or a negative size', () => {
    expect(formatByteCount(Number.NaN)).toBe('0 bytes')
    expect(formatByteCount(-5)).toBe('0 bytes')
  })

  it('renders a modification date, and an em dash when there is none', () => {
    const stamp = formatModifiedDate(Date.UTC(2026, 6, 25, 12, 0, 0))
    expect(stamp).toMatch(/2026/)
    expect(stamp).not.toBe('—')
    expect(formatModifiedDate(null)).toBe('—')
    expect(formatModifiedDate(Number.NaN)).toBe('—')
  })
})
