import { shell } from 'electron'
import { closeSync, existsSync, lstatSync, openSync, readSync, readlinkSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'
import type { FolderEntryContentKind } from '@shared/ipc/channels'
import { syntaxManager } from '../userdata/SyntaxManager'

/**
 * Decides whether a file browser row opens as an editable text document or as a
 * read-only preview (Swift: `DirectoryDocument.shouldOpen(_:ofType:)` picking
 * between `Document` and `PreviewDocument`).
 *
 * Upstream leans on UTType conformance plus a handful of explicit exclusions.
 * Windows has no UTType graph, so the port reproduces the same ordering with
 * the tools it does have: link resolution, magic numbers, an explicit
 * media/archive extension list, the syntax manager's file map, and finally a
 * NUL sniff over the file head.
 *
 * Everything is injectable so the branches can be unit-tested without laying
 * real bytes on disk.
 */

/**
 * Bytes of the file head scanned for NUL when sniffing binary content.
 * Mirrors `DocumentStore`'s own sniff, so a row classified as text here is a
 * row the document store will actually open.
 */
export const BINARY_SNIFF_LENGTH = 8192

/** how many links a chain may follow before it is treated as a loop */
const MAX_LINK_HOPS = 8

/**
 * Extensions that always preview, whatever their bytes look like: media,
 * archives, and compiled artifacts (upstream excludes these by UTType, and
 * excludes executables outright — `MZ` binaries are this port's analog).
 *
 * `.svg` is deliberately absent: it conforms to XML upstream and opens as
 * editable text, the same way `.html` does.
 */
const PREVIEW_EXTENSIONS = new Set([
  // images
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.icns', '.tiff', '.tif', '.avif',
  '.heic', '.psd',
  // audio / video
  '.mp3', '.wav', '.flac', '.ogg', '.oga', '.m4a', '.aac', '.aiff', '.mp4', '.m4v', '.mov',
  '.avi', '.mkv', '.webm', '.wmv',
  // documents that are not text
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  // archives
  '.zip', '.7z', '.rar', '.gz', '.bz2', '.xz', '.tar', '.tgz', '.jar', '.dmg', '.iso',
  // binaries and their debris
  '.exe', '.dll', '.pdb', '.msi', '.sys', '.so', '.dylib', '.class', '.pyc', '.o', '.obj',
  '.lib', '.wasm',
  // fonts
  '.ttf', '.otf', '.woff', '.woff2',
])

/** file heads that mean "not a text document", whatever the extension claims */
const PREVIEW_MAGIC: ReadonlyArray<{ prefix: Buffer; why: string }> = [
  // binary property list (upstream excludes `com.apple.property-list` binaries)
  { prefix: Buffer.from('bplist00', 'ascii'), why: 'binary plist' },
  // Windows PE/COFF image — this port's stand-in for upstream's unixExecutable
  { prefix: Buffer.from('MZ', 'ascii'), why: 'executable' },
  { prefix: Buffer.from('%PDF', 'ascii'), why: 'pdf' },
]

/**
 * Human descriptions of the types this module knows, for the "The file appears
 * to be %@." sentence in the binary-file open alert. Upstream fills that
 * placeholder with `UTType.localizedDescription`, which reads without an
 * article ("PDF document", "PNG image") — these match that register.
 */
const TYPE_DESCRIPTIONS: ReadonlyArray<readonly [ReadonlySet<string>, string]> = [
  [new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.icns', '.tiff', '.tif',
    '.avif', '.heic', '.psd']), 'an image'],
  [new Set(['.mp3', '.wav', '.flac', '.ogg', '.oga', '.m4a', '.aac', '.aiff']), 'an audio file'],
  [new Set(['.mp4', '.m4v', '.mov', '.avi', '.mkv', '.webm', '.wmv']), 'a movie'],
  [new Set(['.pdf']), 'a PDF document'],
  [new Set(['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx']), 'an office document'],
  [new Set(['.zip', '.7z', '.rar', '.gz', '.bz2', '.xz', '.tar', '.tgz', '.jar', '.dmg', '.iso']),
    'an archive'],
  [new Set(['.exe', '.dll', '.msi', '.sys', '.so', '.dylib', '.pdb']), 'an executable'],
  [new Set(['.class', '.pyc', '.o', '.obj', '.lib', '.wasm']), 'compiled code'],
  [new Set(['.ttf', '.otf', '.woff', '.woff2']), 'a font'],
]

/** the phrase upstream falls back to when no UTType can be resolved */
export const UNKNOWN_FILE_TYPE = 'an unknown type'

/**
 * A short description of what a file is, for the binary-file open alert
 * (upstream: `UTType.localizedDescription`, falling back to "an unknown type").
 * Magic numbers win over the extension, because a `.txt` holding a PE image is
 * an executable whatever it is called.
 */
export function describeFileType(path: string, deps: ClassifyDeps = diskDeps): string {
  const head = deps.readHead(path)
  if (head !== null) {
    for (const { prefix, why } of PREVIEW_MAGIC) {
      if (head.length >= prefix.length && head.subarray(0, prefix.length).equals(prefix)) {
        return MAGIC_DESCRIPTIONS[why] ?? UNKNOWN_FILE_TYPE
      }
    }
  }
  const extension = extname(basename(path)).toLowerCase()
  if (extension !== '') {
    for (const [extensions, description] of TYPE_DESCRIPTIONS) {
      if (extensions.has(extension)) return description
    }
  }
  return UNKNOWN_FILE_TYPE
}

/** how the {@link PREVIEW_MAGIC} `why` tags read in the alert sentence */
const MAGIC_DESCRIPTIONS: Record<string, string> = {
  'binary plist': 'a binary property list',
  executable: 'an executable',
  pdf: 'a PDF document',
}

/** the file-system reads `classifyOpenTarget` needs, injectable for tests */
export interface ClassifyDeps {
  /** first bytes of a file, `null` when it cannot be read */
  readHead(path: string): Buffer | null
  /** the target of a symlink or `.lnk` shortcut; `null` when the path is not a link */
  resolveLink(path: string): string | null
  /** whether a path exists (used to reject dangling links) */
  exists(path: string): boolean
  /** whether the syntax manager maps this file name (or its extension) to a syntax */
  hasSyntaxMapping(name: string): boolean
}

/** true when the head holds a NUL byte, the classic "these are not characters" tell */
export function looksBinary(head: Buffer): boolean {
  return head.subarray(0, BINARY_SNIFF_LENGTH).includes(0)
}

function readHeadFromDisk(path: string): Buffer | null {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return null
  }
  try {
    const buffer = Buffer.alloc(BINARY_SNIFF_LENGTH)
    const read = readSync(fd, buffer, 0, BINARY_SNIFF_LENGTH, 0)
    return buffer.subarray(0, read)
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

function resolveLinkOnDisk(path: string): string | null {
  try {
    if (lstatSync(path).isSymbolicLink()) return resolve(dirname(path), readlinkSync(path))
  } catch {
    return null
  }
  if (extname(path).toLowerCase() !== '.lnk') return null
  try {
    // Explorer shortcuts are the Windows stand-in for macOS aliases
    const { target } = shell.readShortcutLink(path)
    return target ? resolve(target) : null
  } catch {
    return null
  }
}

export const diskDeps: ClassifyDeps = {
  readHead: readHeadFromDisk,
  resolveLink: resolveLinkOnDisk,
  exists: (path) => existsSync(path),
  hasSyntaxMapping: (name) => syntaxManager.resolveSyntaxName({ filename: name }) !== null,
}

/**
 * How a folder-browser child opens: `'text'` in the editor, `'preview'` in the
 * read-only preview pane.
 *
 * The order, adapted from upstream's `shouldOpen` chain:
 *  1. a symlink or `.lnk` shortcut classifies as its target (a loop or a
 *     dangling target previews — there is nothing to edit);
 *  2. magic numbers: binary plist, `MZ` executable, or PDF preview;
 *  3. known media/archive/binary extensions preview;
 *  4. a name the syntax manager maps — or a name with no extension at all —
 *     opens as text, exactly as upstream treats syntax-mapped and
 *     extensionless files;
 *  5. otherwise the head decides: a NUL byte previews, anything else is text.
 */
export function classifyOpenTarget(
  path: string,
  deps: ClassifyDeps = diskDeps,
): FolderEntryContentKind {
  let current = path
  for (let hop = 0; ; hop++) {
    const target = deps.resolveLink(current)
    if (target === null) break
    if (hop >= MAX_LINK_HOPS || target === current) return 'preview' // link loop
    if (!deps.exists(target)) return 'preview' // dangling alias: nothing to edit
    current = target
  }

  const head = deps.readHead(current)
  if (head !== null) {
    for (const { prefix } of PREVIEW_MAGIC) {
      if (head.length >= prefix.length && head.subarray(0, prefix.length).equals(prefix)) {
        return 'preview'
      }
    }
  }

  const name = basename(current)
  const extension = extname(name).toLowerCase()
  if (extension !== '' && PREVIEW_EXTENSIONS.has(extension)) return 'preview'

  // upstream opens syntax-mapped files and extensionless files in the editor
  if (extension === '' || deps.hasSyntaxMapping(name)) return 'text'

  if (head === null) return 'preview' // unreadable: never claim it is editable
  return looksBinary(head) ? 'preview' : 'text'
}
