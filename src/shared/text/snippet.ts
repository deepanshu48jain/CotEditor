/**
 * Snippet and file-drop insertion formats (Swift: Snippet.swift /
 * FileDropItem.swift). Formats carry `<<<VARIABLE>>>` placeholders; snippets
 * additionally use `<<<CURSOR>>>` for the caret and `<<<SELECTION>>>` for the
 * selected text.
 */

import type { FileDropItem, SnippetItem } from '@shared/settings/types'

export const CURSOR_TOKEN = '<<<CURSOR>>>'
export const SELECTION_TOKEN = '<<<SELECTION>>>'

export interface SnippetInsertion {
  /** final text to insert in place of the selection */
  text: string
  /** caret offset within `text` after inserting, or null to place after the text */
  cursorOffset: number | null
}

/** Materialize a snippet format against the current selection text. */
export function renderSnippet(format: string, selection: string): SnippetInsertion {
  let text = format.split(SELECTION_TOKEN).join(selection)
  const cursorIndex = text.indexOf(CURSOR_TOKEN)
  if (cursorIndex < 0) return { text, cursorOffset: null }
  text = text.slice(0, cursorIndex) + text.slice(cursorIndex + CURSOR_TOKEN.length)
  return { text, cursorOffset: cursorIndex }
}

/** Snippets whose scope matches the document's syntax (undefined scope = all). */
export function snippetsForScope(snippets: SnippetItem[], syntaxName: string | null): SnippetItem[] {
  return snippets.filter(
    (snippet) => !snippet.scope || snippet.scope === '' || snippet.scope === syntaxName,
  )
}

// ---- file drop -----------------------------------------------------------------

export interface DroppedFileInfo {
  /** absolute path of the dropped file */
  path: string
  /** absolute path of the receiving document, null when unsaved */
  documentPath: string | null
  /** natural size when the file is an image */
  imageWidth?: number
  imageHeight?: number
}

const isPathSeparator = (ch: string) => ch === '/' || ch === '\\'

function baseName(path: string): string {
  let end = path.length
  while (end > 0 && isPathSeparator(path[end - 1]!)) end--
  let start = end
  while (start > 0 && !isPathSeparator(path[start - 1]!)) start--
  return path.slice(start, end)
}

function dirName(path: string): string {
  const name = baseName(path)
  return path.slice(0, Math.max(0, path.length - name.length - 1))
}

function splitExtension(filename: string): [stem: string, extension: string] {
  const dot = filename.lastIndexOf('.')
  if (dot <= 0) return [filename, '']
  return [filename.slice(0, dot), filename.slice(dot + 1)]
}

/** relative path from the document's directory to `path` (forward slashes) */
export function relativePath(from: string | null, to: string): string {
  if (from === null) return to.replace(/\\/g, '/')
  const fromParts = dirName(from).split(/[\\/]/).filter(Boolean)
  const toParts = to.split(/[\\/]/).filter(Boolean)
  // Windows: different drives never relate
  if (fromParts[0]?.toLowerCase() !== toParts[0]?.toLowerCase()) {
    return to.replace(/\\/g, '/')
  }
  let common = 0
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common]!.toLowerCase() === toParts[common]!.toLowerCase()
  ) {
    common++
  }
  const ups = fromParts.length - common
  const parts = [...Array<string>(ups).fill('..'), ...toParts.slice(common)]
  return parts.join('/') || '.'
}

/** Pick the first drop rule matching the file extension and document syntax. */
export function fileDropItemFor(
  items: FileDropItem[],
  extension: string,
  syntaxName: string | null,
): FileDropItem | null {
  const lower = extension.toLowerCase()
  for (const item of items) {
    if (item.scope && item.scope !== '' && item.scope !== syntaxName) continue
    if (item.extensions && item.extensions.length > 0) {
      if (!item.extensions.some((ext) => ext.toLowerCase() === lower)) continue
    }
    return item
  }
  return null
}

/** Substitute the file-drop `<<<…>>>` variables of `format`. */
export function renderFileDrop(format: string, info: DroppedFileInfo): string {
  const filename = baseName(info.path)
  const [stem, extension] = splitExtension(filename)
  const replacements: Record<string, string> = {
    FILENAME: filename,
    'FILENAME-NOSUFFIX': stem,
    FILEEXTENSION: extension,
    'FILEEXTENSION-LOWER': extension.toLowerCase(),
    'FILEEXTENSION-UPPER': extension.toUpperCase(),
    DIRECTORY: dirName(info.path).replace(/\\/g, '/'),
    'ABSOLUTE-PATH': info.path.replace(/\\/g, '/'),
    'RELATIVE-PATH': relativePath(info.documentPath, info.path),
    IMAGEWIDTH: info.imageWidth !== undefined ? String(info.imageWidth) : '',
    IMAGEHEIGHT: info.imageHeight !== undefined ? String(info.imageHeight) : '',
  }
  return format.replace(/<<<([A-Z-]+)>>>/g, (token, name: string) => replacements[name] ?? token)
}
