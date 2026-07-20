/** Document-level state owned by the main process; content lives in the renderer. */

export type LineEnding = 'lf' | 'cr' | 'crlf' | 'nel' | 'ls' | 'ps'

export const LINE_ENDING_CHARS: Record<LineEnding, string> = {
  lf: '\n',
  cr: '\r',
  crlf: '\r\n',
  nel: '',
  ls: ' ',
  ps: ' ',
}

export const LINE_ENDING_LABELS: Record<LineEnding, string> = {
  lf: 'LF',
  cr: 'CR',
  crlf: 'CRLF',
  nel: 'NEL',
  ls: 'LS',
  ps: 'PS',
}

export const LINE_ENDING_DESCRIPTIONS: Record<LineEnding, string> = {
  lf: 'macOS / Unix (LF)',
  cr: 'Classic Mac OS (CR)',
  crlf: 'Windows (CRLF)',
  nel: 'Unicode Next Line (NEL)',
  ls: 'Unicode Line Separator (LS)',
  ps: 'Unicode Paragraph Separator (PS)',
}

/** LF/CR/CRLF are always listed; the Unicode ones only appear while Alt is held. */
export const BASIC_LINE_ENDINGS: LineEnding[] = ['lf', 'cr', 'crlf']

export interface DocumentMeta {
  docId: string
  /** absolute file path, null for untitled documents */
  path: string | null
  displayName: string
  /** WHATWG encoding label, e.g. 'utf-8', 'shift_jis' */
  encoding: string
  hasBOM: boolean
  lineEnding: LineEnding
  dirty: boolean
  readOnly: boolean
  /** on-disk size in bytes at last open/save */
  fileSize: number | null
  /** file creation time (epoch ms) at last open/save, null for untitled */
  createdAt: number | null
  /** file modification time (epoch ms) at last open/save, null for untitled */
  modifiedAt: number | null
  syntaxName: string | null
}

/** Result of opening a file: buffer text is always LF-normalized for the editor. */
export interface DocumentOpenResult {
  meta: DocumentMeta
  text: string
  /** true when the document was already open in this window and was focused instead */
  alreadyOpen?: boolean
}

export interface DocumentSaveRequest {
  docId: string
  text: string
  /** save under a new path (Save As) */
  pickNewPath?: boolean
}

export interface DocumentSaveResult {
  ok: boolean
  canceled?: boolean
  meta?: DocumentMeta
  error?: string
}
