import { BrowserWindow } from 'electron'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { open as openFile } from 'node:fs/promises'
import { basename, extname, join, relative } from 'node:path'
import { Push } from '@shared/ipc/channels'
import type {
  FolderSearchDonePayload,
  FolderSearchFileResult,
  FolderSearchMatch,
  FolderSearchRequest,
} from '@shared/ipc/channels'
import { fileMatchesScope, type FileScope } from '@shared/find/fileScope'
import { TextFind } from '@shared/find/textFind'
import type { FindOptions } from '@shared/find/types'
import { textCodec } from '../documents/codec'
import { sniffBOM } from '../documents/codec'
import { looksBinary } from '../documents/fileTypeDetection'

/**
 * Find in Folder (upstream 7.1): walk the browsed folder, decode each text
 * file, and stream match batches back to the requesting window. Runs
 * incrementally on the main-process event loop (yielding between files) so
 * a big tree never blocks IPC; a newer search or an explicit cancel stops
 * the previous walk.
 *
 * Candidates up to {@link SMALL_FILE_BYTES} are read whole; larger ones are
 * decoded and searched in sliding windows, which is what lets the size ceiling
 * sit at upstream's 1 GB instead of somewhere the main process can afford to
 * buffer.
 *
 * Files the walk refuses (too large, hidden, wrong type, outside the scope)
 * and files it cannot read are counted rather than silently dropped, so the
 * results view can say "…and 12 files were skipped" the way upstream's search
 * summary does.
 */

/**
 * Upstream's ceiling: files above 1 GB are refused outright and counted as
 * skipped, never read. Candidates up to {@link SMALL_FILE_BYTES} are read whole
 * (the cheap, exact path); anything larger is scanned in windows so the main
 * process never holds a whole large file.
 */
export const MAX_FILE_BYTES = 1024 * 1024 * 1024

/** below this a candidate is simply read into memory, as it always was */
export const SMALL_FILE_BYTES = 4 * 1024 * 1024
/** bytes per read on the streaming path */
const CHUNK_BYTES = 1024 * 1024
/** characters searched at a time on the streaming path */
const WINDOW_CHARS = 1024 * 1024
/**
 * How much of a window is held back as overlap. A match may straddle a window
 * edge, so each window keeps its tail for the next one; matches longer than
 * this are the only ones a split can lose.
 */
const OVERLAP_CHARS = 64 * 1024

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

/**
 * Files the walk did not search, split the way the results view reports them.
 * `skipped` is "we chose not to", `unreadable` is "we tried and failed".
 */
export interface SearchCounters {
  skipped: number
  unreadable: number
}

/**
 * Upstream's `.skipsHiddenFiles`: dot-prefixed names are hidden, matching how
 * the file browser sidebar marks entries hidden on this platform.
 */
export function isHiddenName(name: string): boolean {
  return name.startsWith('.')
}

/**
 * Whether a scope can be evaluated at all. `fileMatchesScope` answers `false`
 * for a broken regex rather than throwing, which would silently look like
 * "nothing matched" — so bad patterns are caught up front and reported.
 */
export function findInvalidScopePattern(scope: FileScope): string | null {
  for (const condition of scope.conditions) {
    if (condition.predicate !== 'matchesRegex') continue
    try {
      new RegExp(condition.value)
    } catch {
      return condition.value
    }
  }
  return null
}

/**
 * Offsets of every line start in `text`. Built once per searched window so
 * locating N matches costs one scan plus N binary searches, not N scans — the
 * difference between usable and unusable on a large file with many hits.
 */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}

/** index into `starts` of the line containing `offset` */
function lineIndexAt(starts: number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (starts[mid]! <= offset) low = mid
    else high = mid - 1
  }
  return low
}

/**
 * Line number + line text for a match (for the results list). `text` is the
 * searched window; `baseOffset`/`baseLine` place it back in the whole file, so
 * the reported offsets and line numbers are always document-absolute.
 */
function locateMatch(
  text: string,
  starts: number[],
  from: number,
  to: number,
  baseOffset = 0,
  baseLine = 1,
): FolderSearchMatch {
  const index = lineIndexAt(starts, from)
  const lineStart = starts[index]!
  let lineEnd = text.indexOf('\n', from)
  if (lineEnd < 0) lineEnd = text.length
  const lineText = text.slice(lineStart, Math.min(lineEnd, lineStart + 500))
  return {
    from: baseOffset + from,
    to: baseOffset + to,
    line: baseLine + index,
    column: from - lineStart + 1,
    lineText,
  }
}

export function* walkFiles(
  root: string,
  includesHidden: boolean,
  counters: SearchCounters,
): Generator<string> {
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()!
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      counters.unreadable++ // an unreadable directory costs the whole subtree
      continue
    }
    for (const name of names) {
      const path = join(dir, name)
      let stats
      try {
        stats = statSync(path)
      } catch {
        counters.unreadable++
        continue
      }
      if (stats.isDirectory()) {
        // a hidden directory is passed over whole, not counted file by file
        if (!includesHidden && isHiddenName(name)) continue
        if (!SKIP_DIRS.has(name.toLowerCase())) stack.push(path)
        continue
      }
      if (!stats.isFile()) continue
      if (!includesHidden && isHiddenName(name)) {
        counters.skipped++
        continue
      }
      if (stats.size > MAX_FILE_BYTES) {
        counters.skipped++
        continue
      }
      yield path
    }
  }
}

/** why a candidate produced no text */
type DecodeFailure = 'binary' | 'unreadable'

/** decode a file's text: BOM-aware, UTF-8 first, lenient fallback */
function decodeFile(path: string): { ok: true; text: string } | { ok: false; reason: DecodeFailure } {
  let buf: Buffer
  try {
    buf = readFileSync(path)
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  if (buf.length === 0) return { ok: true, text: '' }
  if (looksBinary(buf)) return { ok: false, reason: 'binary' }
  const bom = sniffBOM(buf)
  if (bom) {
    try {
      return { ok: true, text: textCodec.decode(buf.subarray(bom.bomLength), bom.encoding) }
    } catch {
      return { ok: false, reason: 'unreadable' }
    }
  }
  const strict = textCodec.decodeStrict(buf, 'utf-8')
  if (strict !== null) return { ok: true, text: strict }
  try {
    return { ok: true, text: textCodec.decode(buf, 'windows-1252') }
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
}

/** the outcome of searching one candidate */
type FileSearchResult =
  | { ok: true; matches: FolderSearchMatch[] }
  | { ok: false; reason: DecodeFailure }

/** search a file small enough to hold in memory (the path this has always taken) */
function searchSmallFile(
  path: string,
  pattern: string,
  options: FindOptions,
  limit: number,
): FileSearchResult {
  const decoded = decodeFile(path)
  if (!decoded.ok) return decoded
  const text = decoded.text
  let found
  try {
    found = new TextFind(text, pattern, options).findAll()
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  const starts = lineStarts(text)
  return {
    ok: true,
    matches: found.slice(0, limit).map((m) => locateMatch(text, starts, m.from, m.to)),
  }
}

/**
 * Search a file too large to hold in memory by decoding it in 1 MiB reads and
 * running the finder over sliding windows of complete lines.
 *
 * Two hazards a naive chunked scan gets wrong, both handled here:
 * - **Multi-byte decoding.** A code unit can straddle a read boundary, so a
 *   single streaming `TextDecoder` spans the whole file rather than one decode
 *   per chunk.
 * - **Matches spanning windows.** Each window keeps a tail of
 *   {@link OVERLAP_CHARS} for the next one and only reports matches that start
 *   before the cut, so every match is found exactly once. A match longer than
 *   the overlap, or a line longer than a window, is the one thing a split can
 *   still miss — both are pathological for a text search.
 *
 * Windows always begin at a line start, which keeps `^` anchoring and the
 * reported column correct.
 */
async function searchLargeFile(
  path: string,
  encoding: string,
  pattern: string,
  options: FindOptions,
  limit: number,
): Promise<FileSearchResult> {
  let decoder: TextDecoder
  try {
    // A fresh decoder per file: the shared codec caches its own and streaming
    // would leave partial-code-unit state behind on them. ignoreBOM stays off
    // so a leading BOM is dropped, matching what the small path's subarray does
    // — offsets then mean the same thing on both paths.
    decoder = new TextDecoder(encoding, { fatal: false, ignoreBOM: false })
  } catch {
    // an encoding TextDecoder cannot stream (UTF-32) — refuse rather than garble
    return { ok: false, reason: 'unreadable' }
  }

  const matches: FolderSearchMatch[] = []
  let pending = ''
  /** absolute character offset of pending[0]; always a line start */
  let baseOffset = 0
  /** 1-based line number of pending[0] */
  let baseLine = 1

  /** search `pending`, keeping the matches that start before `cut` */
  const scan = (cut: number): boolean => {
    let found
    try {
      found = new TextFind(pending, pattern, options).findAll()
    } catch {
      return false
    }
    const starts = lineStarts(pending)
    for (const match of found) {
      if (match.from >= cut) break
      if (matches.length >= limit) break
      matches.push(locateMatch(pending, starts, match.from, match.to, baseOffset, baseLine))
    }
    return true
  }

  /** drop everything before `cut`, carrying the offset and line counters along */
  const advance = (cut: number): void => {
    const consumed = pending.slice(0, cut)
    baseLine += lineStarts(consumed).length - 1
    baseOffset += cut
    pending = pending.slice(cut)
  }

  const handle = await openFile(path, 'r')
  try {
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES)
    let first = true
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, null)
      if (bytesRead === 0) break
      const chunk = buffer.subarray(0, bytesRead)
      if (first) {
        first = false
        if (looksBinary(chunk)) return { ok: false, reason: 'binary' }
      }
      pending += decoder.decode(chunk, { stream: true })

      while (pending.length >= WINDOW_CHARS) {
        // cut at the last line start that leaves a full overlap behind it
        const newline = pending.lastIndexOf('\n', pending.length - OVERLAP_CHARS - 1)
        // a single line longer than the window: cut mid-line rather than grow
        const cut = newline >= 0 ? newline + 1 : pending.length - OVERLAP_CHARS
        if (!scan(cut)) return { ok: false, reason: 'unreadable' }
        if (matches.length >= limit) return { ok: true, matches }
        advance(cut)
      }
      if (matches.length >= limit) return { ok: true, matches }
    }
    pending += decoder.decode()
    // the tail: every remaining match starts before the end of the file
    if (!scan(pending.length)) return { ok: false, reason: 'unreadable' }
    return { ok: true, matches }
  } catch {
    return { ok: false, reason: 'unreadable' }
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * The encoding to stream a large file as: whatever its BOM declares, else
 * UTF-8, which decodes leniently (invalid bytes become U+FFFD) rather than
 * failing. Large files skip the windows-1252 retry the small path does — one
 * strict pass over a gigabyte to decide is not worth it.
 */
async function sniffLargeFileEncoding(path: string): Promise<string | null> {
  let handle
  try {
    handle = await openFile(path, 'r')
  } catch {
    return null
  }
  try {
    const head = Buffer.allocUnsafe(8)
    const { bytesRead } = await handle.read(head, 0, 8, 0)
    return sniffBOM(head.subarray(0, bytesRead))?.encoding ?? 'utf-8'
  } catch {
    return null
  } finally {
    await handle.close().catch(() => {})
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
  /**
   * Files that CONTAIN a match — the "M" of upstream's "N matches in M files"
   * metrics line. Files that were read and did not match are not counted (they
   * are neither skipped nor unreadable, they simply have nothing to show).
   */
  let fileCount = 0
  let matchCount = 0
  const counters: SearchCounters = { skipped: 0, unreadable: 0 }

  const flush = () => {
    if (batch.length === 0 || win.isDestroyed()) return
    win.webContents.send(Push.folderSearchResults, { searchId, files: batch })
    batch = []
  }
  const done = (extra: Partial<FolderSearchDonePayload> = {}) => {
    flush()
    if (win.isDestroyed()) return
    const payload: FolderSearchDonePayload = {
      searchId,
      fileCount,
      matchCount,
      skippedCount: counters.skipped,
      unreadableCount: counters.unreadable,
      ...extra,
    }
    win.webContents.send(Push.folderSearchDone, payload)
  }

  // pattern validation up front (bad regex reports once, not per file)
  try {
    new TextFind('', request.pattern, options)
  } catch (error) {
    done({ error: error instanceof Error ? error.message : String(error) })
    return
  }

  // a scope with a broken rule would quietly match nothing; say so instead
  if (request.scope && findInvalidScopePattern(request.scope) !== null) {
    done({ invalidScope: true })
    return
  }

  let sinceYield = 0
  for (const path of walkFiles(request.root, request.includesHiddenFiles, counters)) {
    if (searchId !== activeSearchId) return // superseded or canceled
    if (matchCount >= MAX_TOTAL_MATCHES) break

    if (!request.includesOtherFileTypes && BINARY_EXTENSIONS.has(extname(path).toLowerCase())) {
      counters.skipped++
      continue
    }
    if (request.scope && !fileMatchesScope(request.scope, {
      name: basename(path),
      extension: extname(path), // includes the leading dot; matcher normalizes it away
      relativePath: relative(request.root, path),
    })) {
      counters.skipped++
      continue
    }
    const limit = Math.max(0, MAX_TOTAL_MATCHES - matchCount)
    let size = 0
    try {
      size = statSync(path).size
    } catch {
      counters.unreadable++
      continue
    }

    let result: FileSearchResult
    if (size <= SMALL_FILE_BYTES) {
      result = searchSmallFile(path, request.pattern, options, limit)
    } else {
      const encoding = await sniffLargeFileEncoding(path)
      result = encoding === null
        ? { ok: false, reason: 'unreadable' }
        : await searchLargeFile(path, encoding, request.pattern, options, limit)
      // a long read is a yield in itself; don't also pay for a setImmediate
      sinceYield = 0
      if (searchId !== activeSearchId) return
    }

    if (!result.ok) {
      if (result.reason === 'binary') counters.skipped++
      else counters.unreadable++
      continue
    }
    if (result.matches.length > 0) {
      fileCount++
      matchCount += result.matches.length
      batch.push({ path, matches: result.matches })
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
