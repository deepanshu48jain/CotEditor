import { app } from 'electron'
import type { Rectangle } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Relaunch session state (Swift: window restoration + "reopen windows from
 * last session"): the last window bounds and the documents that were open,
 * written live (debounced) so a crash loses at most a few seconds. Restoring
 * is gated by the `quitAlwaysKeepsWindows` setting at launch.
 *
 * Schema v3 keeps bounds per window kind (document / folder / settings), and
 * remembers each document's caret and scroll position plus the per-window
 * chrome state (always on top, opacity). Older files migrate on read; anything
 * unparsable degrades to empty defaults rather than throwing.
 */

export const SESSION_VERSION = 3

/** one open document's restorable state within a window */
export interface FileSession {
  /** absolute path of the saved document */
  path: string
  /** caret/selection to restore */
  selection?: { anchor: number; head: number }
  /** scroll offset in pixels */
  scrollTop?: number
}

/** One document window's restorable state (upstream reopens each window). */
export interface WindowSession {
  /** the folder browsed in this window, if it is a folder window; else null */
  folderRoot: string | null
  /** this window's own frame; null when never recorded */
  bounds: Rectangle | null
  alwaysOnTop: boolean
  /** window opacity, 0.2–1 */
  opacity: number
  /** the saved documents open in this window, in tab order */
  files: FileSession[]
  /** absolute path of this window's frontmost document; null when untitled/unknown */
  activeFilePath: string | null
}

export interface SessionData {
  version: typeof SESSION_VERSION
  /** last document-window bounds, used for the next new document window */
  documentBounds: Rectangle | null
  /** last folder-window bounds */
  folderBounds: Rectangle | null
  /** last settings-window bounds */
  settingsBounds: Rectangle | null
  /** every document window that was open, restored individually on relaunch */
  windows: WindowSession[]
}

/** which saved frame a window kind restores from */
export type SessionBoundsKind = 'document' | 'folder' | 'settings'

const EMPTY: SessionData = {
  version: SESSION_VERSION,
  documentBounds: null,
  folderBounds: null,
  settingsBounds: null,
  windows: [],
}

const BOUNDS_KEYS: Record<SessionBoundsKind, 'documentBounds' | 'folderBounds' | 'settingsBounds'> =
  {
    document: 'documentBounds',
    folder: 'folderBounds',
    settings: 'settingsBounds',
  }

interface LegacySessionData {
  /** v1: a single global window frame */
  bounds?: unknown
  /** v1: the one window's open files */
  filePaths?: unknown
  activeFilePath?: unknown
  folderRoot?: unknown
}

function parseBounds(raw: unknown): Rectangle | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const numbers = [r.x, r.y, r.width, r.height]
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  return { x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number }
}

function parseFile(raw: unknown): FileSession | null {
  // v2 stored plain path strings in `filePaths`
  if (typeof raw === 'string') return { path: raw }
  if (typeof raw !== 'object' || raw === null) return null
  const f = raw as Record<string, unknown>
  if (typeof f.path !== 'string') return null
  const file: FileSession = { path: f.path }
  const selection = f.selection as Record<string, unknown> | undefined
  if (
    typeof selection === 'object' &&
    selection !== null &&
    typeof selection.anchor === 'number' &&
    typeof selection.head === 'number'
  ) {
    file.selection = { anchor: selection.anchor, head: selection.head }
  }
  if (typeof f.scrollTop === 'number' && Number.isFinite(f.scrollTop)) file.scrollTop = f.scrollTop
  return file
}

function parseFiles(raw: unknown): FileSession[] {
  if (!Array.isArray(raw)) return []
  return raw.map(parseFile).filter((f): f is FileSession => f !== null)
}

/** Read the pre-per-window (v1) session shape into a single window, for a smooth upgrade. */
function migrateLegacy(raw: LegacySessionData): WindowSession[] {
  const files = parseFiles(raw.filePaths)
  const folderRoot = typeof raw.folderRoot === 'string' ? raw.folderRoot : null
  if (files.length === 0 && folderRoot === null) return []
  return [
    {
      folderRoot,
      bounds: null,
      alwaysOnTop: false,
      opacity: 1,
      files,
      activeFilePath: typeof raw.activeFilePath === 'string' ? raw.activeFilePath : null,
    },
  ]
}

function sameFiles(a: FileSession[], b: FileSession[]): boolean {
  if (a.length !== b.length) return false
  return a.every((fa, i) => {
    const fb = b[i]!
    return (
      fa.path === fb.path &&
      fa.scrollTop === fb.scrollTop &&
      fa.selection?.anchor === fb.selection?.anchor &&
      fa.selection?.head === fb.selection?.head
    )
  })
}

function sameBounds(a: Rectangle | null, b: Rectangle | null): boolean {
  if (a === null || b === null) return a === b
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function sameWindows(a: WindowSession[], b: WindowSession[]): boolean {
  if (a.length !== b.length) return false
  return a.every((wa, i) => {
    const wb = b[i]!
    return (
      wa.folderRoot === wb.folderRoot &&
      wa.activeFilePath === wb.activeFilePath &&
      wa.alwaysOnTop === wb.alwaysOnTop &&
      wa.opacity === wb.opacity &&
      sameBounds(wa.bounds, wb.bounds) &&
      sameFiles(wa.files, wb.files)
    )
  })
}

function parseWindow(raw: unknown): WindowSession | null {
  if (typeof raw !== 'object' || raw === null) return null
  const w = raw as Record<string, unknown>
  return {
    folderRoot: typeof w.folderRoot === 'string' ? w.folderRoot : null,
    bounds: parseBounds(w.bounds),
    alwaysOnTop: w.alwaysOnTop === true,
    opacity: typeof w.opacity === 'number' && Number.isFinite(w.opacity) ? w.opacity : 1,
    // v2 windows carried `filePaths: string[]`
    files: 'files' in w ? parseFiles(w.files) : parseFiles(w.filePaths),
    activeFilePath: typeof w.activeFilePath === 'string' ? w.activeFilePath : null,
  }
}

/**
 * Read any stored session shape (v1, v2, v3 or garbage) into the current one.
 * Pure and total: it never throws and never returns partial rows.
 */
export function parseSessionData(raw: unknown): SessionData {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ...EMPTY }
  const data = raw as Record<string, unknown> & LegacySessionData
  const version = typeof data.version === 'number' ? data.version : 1
  // a file from a newer build (or an unknown version) is not worth guessing at
  if (version > SESSION_VERSION) return { ...EMPTY }

  const windows = Array.isArray(data.windows)
    ? data.windows.map(parseWindow).filter((w): w is WindowSession => w !== null)
    : migrateLegacy(data)

  return {
    version: SESSION_VERSION,
    // v1/v2 kept one global frame; it described the document window
    documentBounds: parseBounds(data.documentBounds ?? data.bounds),
    folderBounds: parseBounds(data.folderBounds),
    settingsBounds: parseBounds(data.settingsBounds),
    windows,
  }
}

class SessionStore {
  private cached: SessionData | null = null
  private saveTimer: NodeJS.Timeout | null = null

  private get file(): string {
    return join(app.getPath('userData'), 'session.json')
  }

  load(): SessionData {
    if (this.cached) return this.cached
    let data: SessionData = { ...EMPTY }
    try {
      if (existsSync(this.file)) {
        data = parseSessionData(JSON.parse(readFileSync(this.file, 'utf8')))
      }
    } catch {
      data = { ...EMPTY }
    }
    this.cached = data
    return data
  }

  /** the saved frame a window of this kind should restore */
  boundsFor(kind: SessionBoundsKind): Rectangle | null {
    return this.load()[BOUNDS_KEYS[kind]]
  }

  setBoundsFor(kind: SessionBoundsKind, bounds: Rectangle): void {
    const key = BOUNDS_KEYS[kind]
    const current = this.load()
    if (sameBounds(current[key], bounds)) return
    this.cached = { ...current, [key]: bounds }
    this.scheduleSave()
  }

  /** document-window frame (the pre-v3 `setBounds`) */
  setBounds(bounds: Rectangle): void {
    this.setBoundsFor('document', bounds)
  }

  setWindows(windows: WindowSession[]): void {
    const current = this.load()
    if (sameWindows(current.windows, windows)) return
    this.cached = { ...current, windows }
    this.scheduleSave()
  }

  /** Write immediately (app quit). */
  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.save()
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.save()
    }, 500)
  }

  private save(): void {
    try {
      const path = this.file
      mkdirSync(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      writeFileSync(tmp, JSON.stringify(this.cached ?? EMPTY), 'utf8')
      renameSync(tmp, path)
    } catch {
      // session persistence is best-effort
    }
  }
}

export const sessionStore = new SessionStore()
