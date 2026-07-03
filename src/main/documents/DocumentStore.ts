import { app, BrowserWindow, dialog } from 'electron'
import { constants } from 'node:fs'
import { access, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { Push } from '@shared/ipc/channels'
import type {
  DocumentMeta,
  DocumentOpenResult,
  DocumentSaveRequest,
  DocumentSaveResult,
  LineEnding,
} from '@shared/documents/types'
import { settingsService } from '../userdata/SettingsService'
import { recentFiles } from './RecentFiles'
import { bomForEncoding, normalizeEncodingLabel, sniffBOM, textCodec } from './codec'
import { denormalize, detectLineEnding, normalizeToLF } from './lineEndings'

/** bytes of the file head scanned for NUL when sniffing binary content */
const BINARY_SNIFF_LENGTH = 8192

export type DocumentOpenErrorCode = 'tooLarge' | 'binary'

/** open refusal the UI can override via Open Anyway (openPath with force) */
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

export interface OpenOptions {
  /** skip the too-large and binary guards (Open Anyway) */
  force?: boolean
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

interface DocumentRecord {
  meta: DocumentMeta
  windowId: number
  /** byte length on disk at last open/save; null until an untitled doc is saved */
  savedByteLength: number | null
}

/**
 * Owns per-document metadata (path, encoding, line ending, dirty, …) in the
 * main process; the text content itself lives in the renderer's
 * DocumentSession. Every meta change is pushed to the owning window via
 * Push.docMetaChanged.
 */
class DocumentStore {
  private readonly records = new Map<string, DocumentRecord>()

  getMeta(docId: string): DocumentMeta | null {
    return this.records.get(docId)?.meta ?? null
  }

  newUntitled(windowId: number): DocumentMeta {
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
      syntaxName: null,
    }
    this.records.set(meta.docId, { meta, windowId, savedByteLength: null })
    return meta
  }

  async openPath(windowId: number, path: string, options: OpenOptions = {}): Promise<DocumentOpenResult> {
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

    const encoding = bom?.encoding ?? 'utf-8'
    const rawText = textCodec.decode(bom ? buf.subarray(bom.bomLength) : buf, encoding)
    const meta: DocumentMeta = {
      docId: randomUUID(),
      path,
      displayName: basename(path),
      encoding,
      hasBOM: bom !== null,
      lineEnding: detectLineEnding(rawText, settingsService.get('lineEnding')),
      dirty: false,
      readOnly: await this.isReadOnly(path),
      fileSize: info.size,
      syntaxName: null,
    }
    this.records.set(meta.docId, { meta, windowId, savedByteLength: buf.length })

    app.addRecentDocument(path)
    recentFiles.add(path)

    return { meta, text: normalizeToLF(rawText) }
  }

  async save(request: DocumentSaveRequest): Promise<DocumentSaveResult> {
    const record = this.records.get(request.docId)
    if (!record) return { ok: false, error: `unknown document: ${request.docId}` }
    const { meta } = record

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
    if (isNewPath) {
      app.addRecentDocument(path)
      recentFiles.add(path)
    }
    this.pushMeta(record)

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
    record.savedByteLength = buf.length
    this.pushMeta(record)

    return { meta: { ...meta }, text: normalizeToLF(rawText) }
  }

  setDirty(docId: string, dirty: boolean): void {
    const record = this.records.get(docId)
    if (!record || record.meta.dirty === dirty) return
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
  }

  private async isReadOnly(path: string): Promise<boolean> {
    return access(path, constants.W_OK).then(
      () => false,
      () => true,
    )
  }

  private async pickSavePath(record: DocumentRecord): Promise<string | null> {
    const options = {
      defaultPath: record.meta.path ?? `${record.meta.displayName}.txt`,
      filters: [
        { name: 'Text Files', extensions: ['txt'] },
        { name: 'All Files', extensions: ['*'] },
      ],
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
    const win = BrowserWindow.fromId(record.windowId)
    if (!win || win.isDestroyed()) return
    win.webContents.send(Push.docMetaChanged, { ...record.meta })
  }
}

export const documentStore = new DocumentStore()
