import { app, BrowserWindow, dialog } from 'electron'
import { constants } from 'node:fs'
import { access, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { Push } from '@shared/ipc/channels'
import type {
  DocExternalConflictPayload,
  DocExternalUpdatePayload,
  DocMoveResult,
  DocRenameResult,
  DocumentWarnings,
  DocViewState,
} from '@shared/ipc/channels'
import type {
  DocumentMeta,
  DocumentOpenResult,
  DocumentSaveRequest,
  DocumentSaveResult,
  LineEnding,
} from '@shared/documents/types'
import { LINE_ENDING_LABELS } from '@shared/documents/types'
import { scanInconsistentLineEndings } from '@shared/text/lineEndingScan'
import {
  scanIncompatibleCharacters,
  type IncompatibleCharacterItem,
} from '@shared/text/incompatibleScan'
import type { LossyChar } from './codec'
import { settingsService } from '../userdata/SettingsService'
import { syntaxManager } from '../userdata/SyntaxManager'
import { recentFiles } from './RecentFiles'
import { bomForEncoding, normalizeEncodingLabel, sniffBOM, textCodec } from './codec'
import { detectEncoding } from './EncodingDetector'
import { fileWatcher, type FileChangeKind } from './FileWatcher'
import { denormalize, detectLineEnding, normalizeToLF } from './lineEndings'
import { versionStore } from './VersionStore'

/** bytes of the file head scanned for NUL when sniffing binary content */
const BINARY_SNIFF_LENGTH = 8192

/**
 * Labels the codec cannot strictly validate (Node's TextDecoder cannot build a
 * fatal decoder for them), so a Reinterpret decodes them leniently instead of
 * rejecting. Mirrors codec.ts's decodeStrict returning null for these.
 */
const STRICT_UNVERIFIABLE = new Set(['utf-32le', 'utf-32be', 'iso-8859-16'])

export type ReinterpretErrorCode = 'noFile' | 'failed'

/** Reinterpret refusal: no file to re-read, or the bytes are invalid in the encoding. */
export class ReinterpretError extends Error {
  readonly code: ReinterpretErrorCode
  readonly encoding: string

  constructor(code: ReinterpretErrorCode, encoding: string) {
    super(
      code === 'noFile'
        ? 'the document has no file to reinterpret'
        : `could not reinterpret using ${encoding}`,
    )
    this.name = 'ReinterpretError'
    this.code = code
    this.encoding = encoding
  }
}

export type DocumentOpenErrorCode = 'tooLarge' | 'binary'

/** open refusal the UI can override via the Open alert (openPath with force) */
export class DocumentOpenError extends Error {
  readonly code: DocumentOpenErrorCode
  /** on-disk size in bytes; set when code is 'tooLarge' */
  readonly size?: number

  constructor(code: DocumentOpenErrorCode, size?: number) {
    super(code === 'tooLarge' ? `file is too large: ${size} bytes` : 'file appears to be binary')
    this.name = 'DocumentOpenError'
    this.code = code
    this.size = size
  }
}

/** A saved file already has a live document, so creating a second editor is unsafe. */
export class DocumentAlreadyOpenError extends Error {
  readonly docId: string
  readonly windowId: number

  constructor(docId: string, windowId: number, displayName: string) {
    super(`\"${displayName}\" is already open`)
    this.name = 'DocumentAlreadyOpenError'
    this.docId = docId
    this.windowId = windowId
  }
}

export interface OpenOptions {
  /** skip the too-large and binary guards (the user chose Open in the alert) */
  force?: boolean
  /** folder document that owns this file; null/undefined means a standalone document */
  folderRoot?: string | null
}

/** Windows paths are case-insensitive, while other platforms preserve case. */
function normalizedPath(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isSameOrDescendant(path: string, root: string): boolean {
  const relativePath = relative(root, path)
  return relativePath === '' || (!relativePath.startsWith('..') && !relativePath.includes(':'))
}

/**
 * The next free untitled document name: Untitled, Untitled 2, Untitled 3, …
 * The lowest number not taken by the given names wins.
 */
export function nextUntitledName(existingNames: readonly string[]): string {
  const taken = new Set<number>()
  for (const name of existingNames) {
    if (name === 'Untitled') taken.add(1)
    const match = /^Untitled (\d+)$/.exec(name)
    if (match) taken.add(Number(match[1]))
  }
  let number = 1
  while (taken.has(number)) number += 1
  return number === 1 ? 'Untitled' : `Untitled ${number}`
}

/** characters Windows forbids in a file name, plus the newlines a dialog can smuggle in */
const INVALID_NAME_CHARS = /[\\/:*?"<>|\r\n]/

/** the longest file name NTFS accepts */
const MAX_NAME_LENGTH = 255

/**
 * Why a file name is unusable, or null when it is fine. Pure, so the Rename
 * validation is unit-tested without a filesystem. (Swift: `Document.rename`
 * relies on NSDocument, which rejects the same shapes.)
 */
export function fileNameRejection(name: string): string | null {
  if (name.length === 0) return 'The name cannot be empty.'
  if (name.length > MAX_NAME_LENGTH) {
    return `The name must be ${MAX_NAME_LENGTH} characters or fewer.`
  }
  if (INVALID_NAME_CHARS.test(name)) {
    return 'The name cannot contain any of the characters \\ / : * ? " < > |.'
  }
  if (name === '.' || name === '..') return 'The name is reserved.'
  return null
}

/**
 * The next free “<base> copy” name: “a.txt copy”, “a.txt copy 2”, … The lowest
 * number not taken by the given names wins (Swift: `NSDocument.duplicate`).
 */
export function nextDuplicateName(base: string, existingNames: readonly string[]): string {
  const taken = new Set(existingNames)
  const first = `${base} copy`
  if (!taken.has(first)) return first
  let number = 2
  while (taken.has(`${first} ${number}`)) number += 1
  return `${first} ${number}`
}

export interface DocumentRecord {
  meta: DocumentMeta
  windowId: number
  /** non-null only while this document belongs to an opened folder session */
  folderRoot: string | null
  /** byte length on disk at last open/save; null until an untitled doc is saved */
  savedByteLength: number | null
  /**
   * The ORIGINAL decoded text (before LF-normalization) from the last
   * open/save/revert. The editor buffer is LF-normalized, which erases per-line
   * line endings, so inconsistent-line-ending detection scans this snapshot.
   */
  rawText: string
  /**
   * An untitled placeholder a real open may silently replace (upstream:
   * `Document.isTransient`). Cleared as soon as the document is edited or a
   * second document joins the store.
   */
  isTransient: boolean
  /** last reported caret/scroll position, restored with the session */
  viewState: { selection?: { anchor: number; head: number }; scrollTop?: number } | null
}

/** one document's restorable position in a window session */
export interface DocumentFileState {
  path: string
  selection?: { anchor: number; head: number }
  scrollTop?: number
}

/**
 * Owns per-document metadata (path, encoding, line ending, dirty, …) in the
 * main process; the text content itself lives in the renderer's
 * DocumentSession. Every meta change is pushed to the owning window via
 * Push.docMetaChanged.
 */
class DocumentStore {
  private readonly records = new Map<string, DocumentRecord>()

  /** absolute paths of all open saved documents, in open order (session persistence) */
  openFilePaths(): string[] {
    return [...this.records.values()]
      .map((record) => record.meta.path)
      .filter((path): path is string => path !== null)
  }

  /** saved-document paths open in one window, in open (tab) order (per-window session) */
  openFilePathsForWindow(windowId: number): string[] {
    return [...this.records.values()]
      .filter((record) => record.windowId === windowId && record.meta.path !== null)
      .map((record) => record.meta.path as string)
  }

  /**
   * The saved documents open in one window with their caret/scroll positions,
   * in tab order — everything a `WindowSession.files[]` entry needs.
   */
  openFilesForWindow(windowId: number): DocumentFileState[] {
    return [...this.records.values()]
      .filter((record) => record.windowId === windowId && record.meta.path !== null)
      .map((record) => ({
        path: record.meta.path as string,
        ...(record.viewState?.selection ? { selection: record.viewState.selection } : {}),
        ...(record.viewState?.scrollTop !== undefined
          ? { scrollTop: record.viewState.scrollTop }
          : {}),
      }))
  }

  /**
   * The one untitled placeholder an open may silently take over (Swift:
   * `DocumentController.transientDocument`): the store holds exactly one
   * document, it was created transient, and it is still untouched. Upstream
   * checks `textStorage.length == 0`; our dirty flag stands in for that.
   */
  transientDocument(): DocumentRecord | null {
    if (this.records.size !== 1) return null
    const record = [...this.records.values()][0]!
    return record.isTransient && !record.meta.dirty ? record : null
  }

  /**
   * A second document in the store retires every transient claim: the
   * placeholder is now a real tab beside it, not something to replace.
   */
  private clearTransientOnGrowth(): void {
    if (this.records.size <= 1) return
    for (const record of this.records.values()) record.isTransient = false
  }

  /** Drop every record for a window that has closed (its editors are gone). */
  closeWindow(windowId: number): void {
    for (const [docId, record] of this.records) {
      if (record.windowId !== windowId) continue
      this.records.delete(docId)
      fileWatcher.unwatch(docId)
    }
  }

  /** meta of one open document, or null (autosave bookkeeping) */
  metaFor(docId: string): DocumentMeta | null {
    const record = this.records.get(docId)
    return record ? { ...record.meta } : null
  }

  constructor() {
    // the watcher is the sole source of external-change notifications
    fileWatcher.onChange((docId, kind) => void this.handleExternalChange(docId, kind))
  }

  getMeta(docId: string): DocumentMeta | null {
    return this.records.get(docId)?.meta ?? null
  }

  /** Select a live document in its owning window. */
  focus(docId: string): void {
    const record = this.records.get(docId)
    if (!record) return
    const win = BrowserWindow.fromId(record.windowId)
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.focus()
    win.webContents.send(Push.docActivate, { docId })
  }

  /** Live files at `path`, or nested in it when `path` is a directory. */
  documentIdsAtPath(windowId: number, path: string): string[] {
    const normalizedTarget = normalizedPath(path)
    return [...this.records.values()]
      .filter(
        (record) =>
          record.windowId === windowId &&
          record.meta.path !== null &&
          isSameOrDescendant(normalizedPath(record.meta.path), normalizedTarget),
      )
      .map((record) => record.meta.docId)
  }

  /** CotEditor releases clean, inactive child documents when the frontmost file changes. */
  releaseCleanFolderDocuments(windowId: number, activeDocId: string | null): string[] {
    const released = [...this.records.values()]
      .filter(
        (record) =>
          record.windowId === windowId &&
          record.folderRoot !== null &&
          record.meta.docId !== activeDocId &&
          !record.meta.dirty,
      )
      .map((record) => record.meta.docId)
    for (const docId of released) this.close(docId)
    return released
  }

  /** Keep open documents attached to a filesystem rename/move. */
  async movePaths(source: string, target: string): Promise<void> {
    const normalizedSource = normalizedPath(source)
    for (const record of this.records.values()) {
      const path = record.meta.path
      if (path === null || !isSameOrDescendant(normalizedPath(path), normalizedSource)) continue
      const nextPath =
        normalizedPath(path) === normalizedSource ? target : join(target, relative(source, path))
      fileWatcher.unwatch(record.meta.docId)
      record.meta.path = nextPath
      record.meta.displayName = basename(nextPath)
      const info = await stat(nextPath).catch(() => null)
      fileWatcher.watch(record.meta.docId, nextPath, {
        mtimeMs: info?.mtimeMs ?? record.meta.modifiedAt ?? Date.now(),
        size: info?.size ?? record.meta.fileSize ?? 0,
      })
      this.pushMeta(record)
    }
  }

  newUntitled(windowId: number, options: { transient?: boolean } = {}): DocumentMeta {
    const untitledNames = [...this.records.values()]
      .filter((record) => record.meta.path === null)
      .map((record) => record.meta.displayName)
    const preferred = normalizeEncodingLabel(settingsService.get('encoding'))
    const encoding = textCodec.canEncode(preferred) ? preferred : 'utf-8'
    const meta: DocumentMeta = {
      docId: randomUUID(),
      path: null,
      displayName: nextUntitledName(untitledNames),
      encoding,
      hasBOM: encoding === 'utf-8' && settingsService.get('saveUTF8BOM'),
      lineEnding: settingsService.get('lineEnding'),
      dirty: false,
      readOnly: false,
      fileSize: null,
      createdAt: null,
      modifiedAt: null,
      syntaxName: null,
    }
    this.records.set(meta.docId, {
      meta,
      windowId,
      folderRoot: null,
      savedByteLength: null,
      rawText: '',
      isTransient: options.transient === true,
      viewState: null,
    })
    this.clearTransientOnGrowth()
    return meta
  }

  /**
   * Save a copy of a document under a fresh untitled name in the same window
   * (File > Duplicate). Main only mints the record — the renderer copies the
   * buffer text into the new editor, as upstream's `duplicate` copies the
   * text storage.
   */
  duplicate(docId: string): DocumentMeta | null {
    const source = this.records.get(docId)
    if (!source) return null
    const takenNames = [...this.records.values()].map((record) => record.meta.displayName)
    const meta: DocumentMeta = {
      ...source.meta,
      docId: randomUUID(),
      path: null,
      displayName: nextDuplicateName(source.meta.displayName, takenNames),
      dirty: false,
      readOnly: false,
      fileSize: null,
      createdAt: null,
      modifiedAt: null,
    }
    this.records.set(meta.docId, {
      meta,
      windowId: source.windowId,
      folderRoot: null,
      savedByteLength: null,
      rawText: '',
      isTransient: false,
      viewState: null,
    })
    this.clearTransientOnGrowth()
    return { ...meta }
  }

  /**
   * Rename a document's file in place (File > Rename…), keeping the open
   * document — and any documents below it — attached to the new path.
   */
  async rename(docId: string, newName: string): Promise<DocRenameResult> {
    const record = this.records.get(docId)
    if (!record) return { ok: false, reason: 'The document is no longer open.' }
    const source = record.meta.path
    if (source === null) {
      return { ok: false, reason: 'An unsaved document must be saved before it can be renamed.' }
    }

    const name = newName.trim()
    const rejection = fileNameRejection(name)
    if (rejection !== null) return { ok: false, reason: rejection }
    if (name === basename(source)) return { ok: true, path: source }

    const target = join(dirname(source), name)
    const exists = await stat(target).then(
      () => true,
      () => false,
    )
    if (exists) return { ok: false, reason: `An item named “${name}” already exists.` }

    try {
      await rename(source, target)
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
    await this.movePaths(source, target)
    return { ok: true, path: target }
  }

  /**
   * Move a document's file to a folder the user picks (File > Move To…), the
   * Windows stand-in for macOS's move-to sheet.
   */
  async move(docId: string): Promise<DocMoveResult> {
    const record = this.records.get(docId)
    const source = record?.meta.path ?? null
    if (!record || source === null) return { ok: false }

    const win = BrowserWindow.fromId(record.windowId)
    const options = { properties: ['openDirectory' as const], defaultPath: dirname(source) }
    const result =
      win && !win.isDestroyed()
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options)
    const directory = result.canceled ? undefined : result.filePaths[0]
    if (directory === undefined) return { ok: false }

    const target = join(directory, basename(source))
    if (normalizedPath(target) === normalizedPath(source)) return { ok: true, path: source }
    try {
      await rename(source, target)
    } catch (error) {
      console.error('[documents] failed to move the file:', error)
      return { ok: false }
    }
    await this.movePaths(source, target)
    return { ok: true, path: target }
  }

  /** Remember a document's caret/scroll position for the session file. */
  setViewState(state: DocViewState): void {
    const record = this.records.get(state.docId)
    if (!record) return
    record.viewState = {
      ...(state.selection ? { selection: state.selection } : {}),
      ...(state.scrollTop !== undefined ? { scrollTop: state.scrollTop } : {}),
    }
  }

  async openPath(windowId: number, path: string, options: OpenOptions = {}): Promise<DocumentOpenResult> {
    const folderRoot = options.folderRoot ? normalizedPath(options.folderRoot) : null
    const existing = [...this.records.values()].find(
      (record) => record.meta.path !== null && normalizedPath(record.meta.path) === normalizedPath(path),
    )
    if (existing) {
      // A standalone open can focus any existing document in its own window.
      // Folder opens are stricter: only the same folder document may reuse it.
      if (
        existing.windowId === windowId &&
        (folderRoot === null || existing.folderRoot === folderRoot)
      ) {
        return { meta: { ...existing.meta }, text: '', alreadyOpen: true }
      }
      throw new DocumentAlreadyOpenError(existing.meta.docId, existing.windowId, existing.meta.displayName)
    }
    const info = await stat(path)
    if (!options.force && info.size > settingsService.get('largeFileAlertThreshold')) {
      throw new DocumentOpenError('tooLarge', info.size)
    }

    const buf = await readFile(path)
    const bom = sniffBOM(buf)
    // NUL bytes in the head mean binary, except in NUL-riddled UTF-16 (BOM-detected)
    if (!options.force && bom === null && buf.subarray(0, BINARY_SNIFF_LENGTH).includes(0)) {
      throw new DocumentOpenError('binary')
    }

    const candidates = settingsService
      .get('encodingList')
      .filter((label): label is string => label !== null)
    const detected = detectEncoding(buf, {
      candidates,
      considersDeclaration: settingsService.get('referToEncodingTag'),
    })
    const body = detected.hasBOM && bom ? buf.subarray(bom.bomLength) : buf
    let rawText = textCodec.decode(body, detected.encoding)
    // strip a leftover leading U+FEFF (e.g. an iconv-decoded UTF-32 BOM) when present
    if (detected.hasBOM && rawText.charCodeAt(0) === 0xfeff) rawText = rawText.slice(1)
    const meta: DocumentMeta = {
      docId: randomUUID(),
      path,
      displayName: basename(path),
      encoding: detected.encoding,
      hasBOM: detected.hasBOM,
      lineEnding: detectLineEnding(rawText, settingsService.get('lineEnding')),
      dirty: false,
      readOnly: await this.isReadOnly(path),
      fileSize: info.size,
      createdAt: info.birthtimeMs || null,
      modifiedAt: info.mtimeMs,
      syntaxName: null,
    }
    this.records.set(meta.docId, {
      meta,
      windowId,
      folderRoot,
      savedByteLength: buf.length,
      rawText,
      isTransient: false,
      viewState: null,
    })
    this.clearTransientOnGrowth()
    fileWatcher.watch(meta.docId, path, { mtimeMs: info.mtimeMs, size: info.size })

    app.addRecentDocument(path)
    recentFiles.add(path)

    // surface the inconsistent-line-endings warning once, off the open path
    this.maybeAlertInconsistentLineEndings(windowId, meta.displayName, rawText)

    return { meta, text: normalizeToLF(rawText) }
  }

  async save(request: DocumentSaveRequest): Promise<DocumentSaveResult> {
    const record = this.records.get(request.docId)
    if (!record) return { ok: false, error: `unknown document: ${request.docId}` }
    const { meta } = record

    // Folder children stay in their folder. This is the same restriction as
    // CotEditor's DirectoryDocument, whose Save As command is unavailable.
    if (record.folderRoot !== null && request.pickNewPath) {
      return { ok: false, error: 'Folder documents cannot be saved to another location.' }
    }

    let path = meta.path
    if (path === null || request.pickNewPath) {
      path = await this.pickSavePath(record)
      if (path === null) return { ok: false, canceled: true }
    }

    if (!textCodec.canEncode(meta.encoding)) {
      return { ok: false, error: `unsupported encoding: ${meta.encoding}` }
    }
    const body = textCodec.encode(denormalize(request.text, meta.lineEnding), meta.encoding)
    const bom = meta.hasBOM ? bomForEncoding(meta.encoding) : null
    const bytes = bom ? Buffer.concat([bom, body]) : body

    // suppress the watcher event our own atomic rename is about to fire
    fileWatcher.markSaved(path)
    try {
      await this.writeAtomically(path, bytes)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }

    // Windows paths are case-insensitive
    const isNewPath = meta.path === null || meta.path.toLowerCase() !== path.toLowerCase()
    meta.path = path
    meta.displayName = basename(path)
    meta.dirty = false
    meta.readOnly = false
    meta.fileSize = bytes.length
    record.savedByteLength = bytes.length
    meta.modifiedAt = Date.now()
    // the on-disk text now carries a single, uniform line ending, so a fresh
    // scan of it reports no inconsistencies (matches CotEditor rescanning on save)
    record.rawText = denormalize(request.text, meta.lineEnding)
    // (re)watch the saved path and refresh the snapshot to the just-written mtime
    const written = await stat(path).catch(() => null)
    if (written) {
      meta.modifiedAt = written.mtimeMs
      meta.createdAt = written.birthtimeMs || meta.createdAt
    }
    fileWatcher.watch(meta.docId, path, {
      mtimeMs: written?.mtimeMs ?? Date.now(),
      size: written?.size ?? bytes.length,
    })
    if (isNewPath) {
      app.addRecentDocument(path)
      recentFiles.add(path)
    }
    // snapshot the just-saved revision for Browse All Versions (fire-and-forget)
    versionStore.recordSave(path, request.text)
    this.pushMeta(record)
    this.pushWarningsChanged(record)

    return { ok: true, meta: { ...meta } }
  }

  /** re-reads the file from disk with the document's current encoding */
  async revert(docId: string): Promise<DocumentOpenResult> {
    const record = this.records.get(docId)
    if (!record) throw new Error(`unknown document: ${docId}`)
    const { meta } = record
    if (meta.path === null) throw new Error('document has no file to revert to')

    const info = await stat(meta.path)
    const buf = await readFile(meta.path)
    const bom = sniffBOM(buf)
    // strip the BOM only when it belongs to the encoding kept by the document
    const hasBOM = bom !== null && bom.encoding === meta.encoding
    const rawText = textCodec.decode(hasBOM && bom ? buf.subarray(bom.bomLength) : buf, meta.encoding)

    meta.hasBOM = hasBOM
    meta.lineEnding = detectLineEnding(rawText, meta.lineEnding)
    meta.dirty = false
    meta.readOnly = await this.isReadOnly(meta.path)
    meta.fileSize = info.size
    meta.createdAt = info.birthtimeMs || meta.createdAt
    meta.modifiedAt = info.mtimeMs
    record.savedByteLength = buf.length
    record.rawText = rawText
    fileWatcher.watch(meta.docId, meta.path, { mtimeMs: info.mtimeMs, size: info.size })
    this.pushMeta(record)
    this.pushWarningsChanged(record)

    return { meta: { ...meta }, text: normalizeToLF(rawText) }
  }

  /**
   * Re-reads the file bytes and decodes them with a different encoding
   * (CotEditor's `reinterpret`). Strict: rejects when the bytes are not valid in
   * the encoding, except for labels the codec cannot strictly validate (UTF-32,
   * ISO-8859-16), which decode leniently. The document must have a file.
   */
  async reinterpret(docId: string, encoding: string): Promise<DocumentOpenResult> {
    const record = this.records.get(docId)
    if (!record) throw new ReinterpretError('noFile', encoding)
    const { meta } = record
    if (meta.path === null) throw new ReinterpretError('noFile', encoding)

    const label = normalizeEncodingLabel(encoding)
    const info = await stat(meta.path)
    const buf = await readFile(meta.path)
    const bom = sniffBOM(buf)
    // strip the BOM only when it belongs to the encoding we are decoding with
    const hasBOM = bom !== null && bom.encoding === label
    const body = hasBOM && bom ? buf.subarray(bom.bomLength) : buf

    let rawText = textCodec.decodeStrict(body, encoding)
    if (rawText === null) {
      if (!STRICT_UNVERIFIABLE.has(label)) throw new ReinterpretError('failed', encoding)
      rawText = textCodec.decode(body, encoding)
    }
    // strip a leftover leading U+FEFF (e.g. an iconv-decoded UTF-32 BOM) when present
    if (hasBOM && rawText.charCodeAt(0) === 0xfeff) rawText = rawText.slice(1)

    meta.encoding = encoding
    meta.hasBOM = hasBOM
    meta.lineEnding = detectLineEnding(rawText, meta.lineEnding)
    meta.dirty = false
    meta.readOnly = await this.isReadOnly(meta.path)
    meta.fileSize = info.size
    meta.createdAt = info.birthtimeMs || meta.createdAt
    meta.modifiedAt = info.mtimeMs
    record.savedByteLength = buf.length
    record.rawText = rawText
    fileWatcher.watch(meta.docId, meta.path, { mtimeMs: info.mtimeMs, size: info.size })
    this.pushMeta(record)
    this.pushWarningsChanged(record)

    return { meta: { ...meta }, text: normalizeToLF(rawText) }
  }

  /**
   * Dry-run a Convert: reports the characters that cannot round-trip through the
   * target encoding, without changing anything (the renderer decides). The
   * re-encode itself happens on save, driven by the encoding set via setEncoding.
   */
  prepareConvert(docId: string, text: string, encoding: string): { lossy: boolean; incompatibles: LossyChar[] } {
    if (!this.records.has(docId)) return { lossy: false, incompatibles: [] }
    const incompatibles = textCodec.lossyCheck(text, encoding)
    return { lossy: incompatibles.length > 0, incompatibles }
  }

  /**
   * The document's open/save-time warnings for the Warnings inspector: the
   * inconsistent line endings from the last decoded file text (the LF-normalized
   * editor buffer cannot recover them) plus the characters that are incompatible
   * with the document's encoding. Incompatible characters update live while
   * typing via `incompatibleCharacters` (the renderer scans the buffer text).
   */
  getWarnings(docId: string): DocumentWarnings {
    const record = this.records.get(docId)
    if (!record) return { base: 'lf', inconsistentLineEndings: [], incompatibleCharacters: [] }
    const scan = scanInconsistentLineEndings(record.rawText)
    return {
      base: scan.baseLineEnding,
      inconsistentLineEndings: scan.items,
      // scan against the LF-normalized text so offsets match the editor buffer
      incompatibleCharacters: this.incompatibleCharacters(
        normalizeToLF(record.rawText),
        record.meta.encoding,
      ),
    }
  }

  /**
   * Characters in `text` that cannot round-trip through `encoding`, resolved to
   * inspector rows (line, column, and the converted form). Empty for Unicode
   * encodings, which the codec reports as lossless.
   */
  incompatibleCharacters(text: string, encoding: string): IncompatibleCharacterItem[] {
    if (!textCodec.canEncode(encoding)) return []
    const lossy = textCodec.lossyCheck(text, encoding)
    if (lossy.length === 0) return []
    const roundTrip = (char: string): string | null => {
      try {
        return textCodec.decode(textCodec.encode(char, encoding), encoding)
      } catch {
        return null
      }
    }
    return scanIncompatibleCharacters(text, lossy, roundTrip)
  }

  /**
   * Changes the document's encoding/BOM in place (Convert). The buffer bytes are
   * re-encoded lazily on the next save from meta.encoding, so this only updates
   * the metadata and marks the document edited (like CotEditor's changeEncoding).
   */
  setEncoding(docId: string, encoding: string, hasBOM: boolean): void {
    const record = this.records.get(docId)
    if (!record) return
    const { meta } = record
    if (meta.encoding === encoding && meta.hasBOM === hasBOM) return
    meta.encoding = encoding
    meta.hasBOM = hasBOM
    meta.dirty = true
    this.pushMeta(record)
  }

  setDirty(docId: string, dirty: boolean): void {
    const record = this.records.get(docId)
    if (!record) return
    // an edited placeholder is real work now: no open may replace it silently
    if (dirty) record.isTransient = false
    if (record.meta.dirty === dirty) return
    record.meta.dirty = dirty
    this.pushMeta(record)
  }

  setLineEnding(docId: string, lineEnding: LineEnding): void {
    const record = this.records.get(docId)
    if (!record || record.meta.lineEnding === lineEnding) return
    record.meta.lineEnding = lineEnding
    // the saved bytes would now differ, like CotEditor's undoable line-ending change
    record.meta.dirty = true
    this.pushMeta(record)
  }

  close(docId: string): void {
    this.records.delete(docId)
    fileWatcher.unwatch(docId)
  }

  /**
   * Drop a record without touching its file, and tell its window the document
   * is gone. Used when a document leaves a window while its file stays put:
   * a transient placeholder replaced by a real open, and a tab torn off into a
   * window of its own.
   */
  release(docId: string): void {
    const record = this.records.get(docId)
    if (!record) return
    this.close(docId)
    this.sendToWindow(record.windowId, Push.docClosed, { docId })
  }

  /**
   * Reacts to an external edit reported by the watcher, per the user's
   * documentConflictOption (CotEditor's `presentedItemDidChange`):
   *   - deleted  → keep the buffer but flag it edited so a save recreates the file
   *   - ignore   → a subtle indicator hook (Push.docExternalChanged)
   *   - notify   → ask the renderer to prompt Keep/Update (Push.docExternalConflict)
   *   - revert   → reload a CLEAN buffer from disk (Push.docExternalUpdate)
   *
   * Upstream only ever auto-reverts an unmodified document, so a dirty buffer
   * falls back to the Keep/Update prompt instead of losing the user's edits.
   */
  private async handleExternalChange(docId: string, kind: FileChangeKind): Promise<void> {
    const record = this.records.get(docId)
    if (!record || record.meta.path === null) return

    if (kind === 'deleted') {
      if (!record.meta.dirty) {
        record.meta.dirty = true
        this.pushMeta(record)
      }
      return
    }

    const strategy = settingsService.get('documentConflictOption')
    if (strategy === 'ignore') {
      this.sendToWindow(record.windowId, Push.docExternalChanged, { docId })
      return
    }
    // an edited buffer is never silently replaced, whatever the policy says
    if (strategy === 'notify' || record.meta.dirty) {
      const payload: DocExternalConflictPayload = { docId, displayName: record.meta.displayName }
      this.sendToWindow(record.windowId, Push.docExternalConflict, payload)
      return
    }
    // 'revert' on a clean buffer: reload from disk, like CotEditor's automatic update
    try {
      const result = await this.revert(docId)
      const payload: DocExternalUpdatePayload = { docId, text: result.text, meta: result.meta }
      this.sendToWindow(record.windowId, Push.docExternalUpdate, payload)
    } catch (error) {
      console.error('[documents] failed to auto-update from disk:', error)
    }
  }

  private async isReadOnly(path: string): Promise<boolean> {
    return access(path, constants.W_OK).then(
      () => false,
      () => true,
    )
  }

  private async pickSavePath(record: DocumentRecord): Promise<string | null> {
    // default extension by syntax (7.x): the syntax's first mapped extension
    // names the untitled file and leads the filter list
    const syntaxName = record.meta.syntaxName
    const syntax = syntaxName !== null ? syntaxManager.get(syntaxName) : null
    const ext = syntax?.extensions[0] ?? 'txt'
    const filters = [
      ...(syntax && syntax.extensions.length > 0
        ? [{ name: `${syntax.name} Files`, extensions: syntax.extensions }]
        : []),
      { name: 'Text Files', extensions: ['txt'] },
      { name: 'All Files', extensions: ['*'] },
    ]
    const options = {
      defaultPath: record.meta.path ?? `${record.meta.displayName}.${ext}`,
      filters,
    }
    const win = BrowserWindow.fromId(record.windowId)
    const result =
      win && !win.isDestroyed()
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
    return result.canceled || !result.filePath ? null : result.filePath
  }

  /** writes to a temp file in the same directory, then renames over the target */
  private async writeAtomically(path: string, bytes: Buffer): Promise<void> {
    const tmpPath = join(dirname(path), `.${basename(path)}.${randomUUID().slice(0, 8)}.tmp`)
    await writeFile(tmpPath, bytes)
    try {
      await rename(tmpPath, path)
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined)
      throw error
    }
  }

  private pushMeta(record: DocumentRecord): void {
    this.sendToWindow(record.windowId, Push.docMetaChanged, { ...record.meta })
  }

  /** tells the window its warnings snapshot changed so it re-fetches docWarnings */
  private pushWarningsChanged(record: DocumentRecord): void {
    this.sendToWindow(record.windowId, Push.docWarningsChanged, { docId: record.meta.docId })
  }

  /**
   * Surfaces the inconsistent-line-endings warning once on open (CotEditor's
   * alert), unless the user has suppressed it. Fire-and-forget and non-blocking
   * so the open flow is unaffected; a checkbox lets the user silence it.
   */
  private maybeAlertInconsistentLineEndings(windowId: number, displayName: string, rawText: string): void {
    if (settingsService.get('suppressesInconsistentLineEndingAlert')) return
    const scan = scanInconsistentLineEndings(rawText)
    if (scan.items.length === 0) return
    const win = BrowserWindow.fromId(windowId)
    if (!win || win.isDestroyed()) return

    const count = scan.items.length
    void dialog
      .showMessageBox(win, {
        type: 'warning',
        message: `The document “${displayName}” has inconsistent line endings.`,
        detail:
          `This document contains ${count} line ending${count === 1 ? '' : 's'} that differ from ` +
          `the majority (${LINE_ENDING_LABELS[scan.baseLineEnding]}). ` +
          'You can review them in the Warnings inspector.',
        buttons: ['OK'],
        defaultId: 0,
        checkboxLabel: 'Do not show this warning again',
        checkboxChecked: false,
        noLink: true,
      })
      .then(({ checkboxChecked }) => {
        if (checkboxChecked) settingsService.set('suppressesInconsistentLineEndingAlert', true)
      })
      .catch(() => undefined)
  }

  private sendToWindow(windowId: number, channel: string, payload: unknown): void {
    const win = BrowserWindow.fromId(windowId)
    if (!win || win.isDestroyed()) return
    win.webContents.send(channel, payload)
  }
}

export const documentStore = new DocumentStore()
