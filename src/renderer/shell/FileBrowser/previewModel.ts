import type { FolderEntry, FolderEntryContentKind } from '@shared/ipc/channels'

/**
 * Pure helpers behind the file browser's open routing and the preview pane
 * (Swift: `DirectoryDocument.openDocument(at:asPlainText:)` picking `Document`
 * vs `PreviewDocument`, plus `PreviewDocument`'s own type switch between image,
 * movie, audio and "just show the file attributes").
 *
 * Kept free of React/IPC so the routing and type decisions can be unit-tested.
 */

/** case-insensitive Windows path key, for comparing tree rows to open documents */
export function pathKey(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

/** the path a row actually opens: an alias opens its target, like upstream FileNode */
export function openTargetPath(
  entry: Pick<FolderEntry, 'isAlias' | 'aliasTarget' | 'path'>,
): string {
  return entry.isAlias && entry.aliasTarget ? entry.aliasTarget : entry.path
}

/** what activating a file-browser row does */
export type FileBrowserOpenRoute =
  /** a directory row toggles its disclosure instead of opening anything */
  | { kind: 'expand'; dirPath: string | null }
  /** a non-text child shows in the preview pane and never becomes a document */
  | { kind: 'preview'; path: string }
  /** a text child opens in the editor through the normal open path */
  | { kind: 'text'; path: string }

/**
 * Decide how a row opens. `contentKind` is the answer from
 * `Invoke.folderClassifyEntry`; pass `null` to force the editor route, which is
 * upstream's `openDocument(at:asPlainText: true)` (Open as Plain Text).
 */
export function routeForEntry(
  entry: Pick<FolderEntry, 'kind' | 'isAlias' | 'aliasTarget' | 'path'>,
  contentKind: FolderEntryContentKind | null,
): FileBrowserOpenRoute {
  const target = openTargetPath(entry)
  if (entry.kind === 'directory') {
    return { kind: 'expand', dirPath: entry.isAlias ? entry.aliasTarget : entry.path }
  }
  return contentKind === 'preview' ? { kind: 'preview', path: target } : { kind: 'text', path: target }
}

/** how the preview pane renders a file (upstream PreviewDocument's content switch) */
export type PreviewMediaKind = 'image' | 'audio' | 'video' | 'pdf' | 'other'

/** kept in sync with the main process's IMAGE_MIME table (Invoke.folderReadImage) */
const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif',
])

const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg', '.oga', '.opus', '.aif', '.aiff', '.wma',
])

const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.m4v', '.mov', '.avi', '.mkv', '.webm', '.wmv', '.mpg', '.mpeg', '.ogv',
])

/** the file's extension, lowercased and including the leading dot ('' when none) */
export function fileExtension(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

export function previewMediaKind(path: string): PreviewMediaKind {
  const ext = fileExtension(path)
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  if (ext === '.pdf') return 'pdf'
  return 'other'
}

/** human label for the metadata card's "Kind" row */
export function previewKindLabel(path: string): string {
  const ext = fileExtension(path)
  const media = previewMediaKind(path)
  const base =
    media === 'image'
      ? 'Image'
      : media === 'audio'
        ? 'Audio'
        : media === 'video'
          ? 'Movie'
          : media === 'pdf'
            ? 'PDF Document'
            : 'Document'
  return ext ? `${base} (${ext.slice(1).toUpperCase()})` : base
}

/**
 * A `file://` URL for a local Windows path, usable as a media/frame source.
 * Backslashes become forward slashes and every component is percent-encoded —
 * except a leading drive letter, whose colon has to survive. A UNC path keeps
 * its host in the authority position (`file://server/share/…`).
 */
export function toFileUrl(path: string): string {
  const isUnc = /^[\\/]{2}/.test(path)
  const normalized = path.replace(/\\/g, '/').replace(/^\/+/, '')
  const encoded = normalized
    .split('/')
    .map((segment, index) =>
      index === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment),
    )
  return isUnc ? `file://${encoded.join('/')}` : `file:///${encoded.join('/')}`
}

/**
 * The metadata card's "Modified" row: the file's modification time, spelled
 * out the way Finder's Get Info panel does (medium date, short time).
 * `null`/non-finite input reads as an em dash rather than "Invalid Date".
 */
export function formatModifiedDate(epochMs: number | null): string {
  if (epochMs === null || !Number.isFinite(epochMs)) return '—'
  const date = new Date(epochMs)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/** the last path component, for titles */
export function displayName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
