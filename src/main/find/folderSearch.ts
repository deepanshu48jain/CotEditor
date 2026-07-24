import { BrowserWindow } from 'electron'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import { Push } from '@shared/ipc/channels'
import type {
  FolderSearchFileResult,
  FolderSearchMatch,
  FolderSearchRequest,
} from '@shared/ipc/channels'
import { fileMatchesScope } from '@shared/find/fileScope'
import { TextFind } from '@shared/find/textFind'
import type { FindOptions } from '@shared/find/types'
import { textCodec } from '../documents/codec'
import { sniffBOM } from '../documents/codec'

/**
 * Find in Folder (upstream 7.1): walk the browsed folder, decode each text
 * file, and stream match batches back to the requesting window. Runs
 * incrementally on the main-process event loop (yielding between files) so
 * a big tree never blocks IPC; a newer search or an explicit cancel stops
 * the previous walk.
 */

const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_TOTAL_MATCHES = 5_000
const BATCH_SIZE = 20
/** directories that are almost never wanted and explode walk time */
const SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', 'dist', 'out'])

/** binary-ish extensions to skip when "other file types" is off */
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.pdf', '.zip', '.gz',
  '.7z', '.rar', '.exe', '.dll', '.so', '.dylib', '.wasm', '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.mp4', '.mov', '.avi', '.db', '.sqlite', '.class', '.jar', '.pyc', '.o', '.obj',
])

let activeSearchId = 0

export function cancelFolderSearch(): void {
  activeSearchId++
}

/** line number + line text for a match offset (for the results list) */
function locateMatch(text: string, from: number, to: number): FolderSearchMatch {
  let line = 1
  let lineStart = 0
  for (let i = 0; i < from; i++) {
    if (text.charCodeAt(i) === 10) {
      line++
      lineStart = i + 1
    }
  }
  let lineEnd = text.indexOf('\n', from)
  if (lineEnd < 0) lineEnd = text.length
  const lineText = text.slice(lineStart, Math.min(lineEnd, lineStart + 500))
  return { from, to, line, column: from - lineStart + 1, lineText }
}

function* walkFiles(root: string, includesHidden: boolean): Generator<string> {
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()!
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!includesHidden && name.startsWith('.')) continue
      const path = join(dir, name)
      let stats
      try {
        stats = statSync(path)
      } catch {
        continue
      }
      if (stats.isDirectory()) {
        if (!SKIP_DIRS.has(name.toLowerCase())) stack.push(path)
      } else if (stats.isFile() && stats.size <= MAX_FILE_BYTES) {
        yield path
      }
    }
  }
}

/** decode a file's text: BOM-aware, UTF-8 first, lenient fallback; null = binary */
function decodeFile(path: string): string | null {
  let buf: Buffer
  try {
    buf = readFileSync(path)
  } catch {
    return null
  }
  if (buf.length === 0) return ''
  // NUL bytes in the head = binary
  const head = buf.subarray(0, 512)
  for (const byte of head) if (byte === 0) return null
  const bom = sniffBOM(buf)
  if (bom) {
    try {
      return textCodec.decode(buf.subarray(bom.bomLength), bom.encoding)
    } catch {
      return null
    }
  }
  const strict = textCodec.decodeStrict(buf, 'utf-8')
  if (strict !== null) return strict
  try {
    return textCodec.decode(buf, 'windows-1252')
  } catch {
    return null
  }
}

export async function runFolderSearch(
  win: BrowserWindow,
  request: FolderSearchRequest,
): Promise<void> {
  const searchId = ++activeSearchId
  const options: FindOptions = {
    usesRegex: request.usesRegex,
    ignoresCase: request.ignoresCase,
    inSelection: false,
    wraps: false,
    matchesFullWord: false,
    literal: false,
    ignoresDiacritics: false,
    ignoresWidth: false,
    dotMatchesLineSeparators: false,
    anchorsMatchLines: true,
    usesUnicodeBoundaries: false,
    unescapesReplacement: false,
  }

  let batch: FolderSearchFileResult[] = []
  let fileCount = 0
  let matchCount = 0

  const flush = () => {
    if (batch.length === 0 || win.isDestroyed()) return
    win.webContents.send(Push.folderSearchResults, { searchId, files: batch })
    batch = []
  }
  const done = (error?: string) => {
    flush()
    if (!win.isDestroyed()) {
      win.webContents.send(Push.folderSearchDone, { searchId, fileCount, matchCount, error })
    }
  }

  // pattern validation up front (bad regex reports once, not per file)
  try {
    new TextFind('', request.pattern, options)
  } catch (error) {
    done(error instanceof Error ? error.message : String(error))
    return
  }

  let sinceYield = 0
  for (const path of walkFiles(request.root, request.includesHiddenFiles)) {
    if (searchId !== activeSearchId) return // superseded or canceled
    if (matchCount >= MAX_TOTAL_MATCHES) break

    if (!request.includesOtherFileTypes && BINARY_EXTENSIONS.has(extname(path).toLowerCase())) {
      continue
    }
    if (request.scope && !fileMatchesScope(request.scope, {
      name: basename(path),
      extension: extname(path), // includes the leading dot; matcher normalizes it away
      relativePath: relative(request.root, path),
    })) {
      continue
    }
    const text = decodeFile(path)
    if (text === null) continue
    fileCount++

    let matches
    try {
      matches = new TextFind(text, request.pattern, options).findAll()
    } catch {
      continue
    }
    if (matches.length > 0) {
      const kept = matches.slice(0, Math.max(0, MAX_TOTAL_MATCHES - matchCount))
      matchCount += kept.length
      batch.push({
        path,
        matches: kept.map((m) => locateMatch(text, m.from, m.to)),
      })
      if (batch.length >= BATCH_SIZE) flush()
    }

    // yield to the event loop every few files so IPC stays responsive
    if (++sinceYield >= 8) {
      sinceYield = 0
      await new Promise((resolve) => setImmediate(resolve))
    }
  }

  if (searchId === activeSearchId) done()
}
