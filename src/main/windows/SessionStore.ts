import { app } from 'electron'
import type { Rectangle } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Relaunch session state (Swift: window restoration + "reopen windows from
 * last session"): the last window bounds and the file paths that were open,
 * written live (debounced) so a crash loses at most a few seconds. Restoring
 * is gated by the `quitAlwaysKeepsWindows` setting at launch.
 */

/** One document window's restorable state (upstream reopens each window). */
export interface WindowSession {
  /** the folder browsed in this window, if it is a folder window; else null */
  folderRoot: string | null
  /** absolute paths of the saved documents open in this window, in tab order */
  filePaths: string[]
  /** absolute path of this window's frontmost document; null when untitled/unknown */
  activeFilePath: string | null
}

export interface SessionData {
  /** last document-window bounds */
  bounds: Rectangle | null
  /** every document window that was open, restored individually on relaunch */
  windows: WindowSession[]
}

const EMPTY: SessionData = { bounds: null, windows: [] }

interface LegacySessionData {
  filePaths?: unknown
  activeFilePath?: unknown
  folderRoot?: unknown
}

/** Read the pre-per-window session shape into a single window, for a smooth upgrade. */
function migrateLegacy(raw: LegacySessionData): WindowSession[] {
  const filePaths = Array.isArray(raw.filePaths)
    ? raw.filePaths.filter((p): p is string => typeof p === 'string')
    : []
  const folderRoot = typeof raw.folderRoot === 'string' ? raw.folderRoot : null
  if (filePaths.length === 0 && folderRoot === null) return []
  return [
    {
      folderRoot,
      filePaths,
      activeFilePath: typeof raw.activeFilePath === 'string' ? raw.activeFilePath : null,
    },
  ]
}

function sameWindows(a: WindowSession[], b: WindowSession[]): boolean {
  if (a.length !== b.length) return false
  return a.every((wa, i) => {
    const wb = b[i]!
    return (
      wa.folderRoot === wb.folderRoot &&
      wa.activeFilePath === wb.activeFilePath &&
      wa.filePaths.length === wb.filePaths.length &&
      wa.filePaths.every((p, j) => p === wb.filePaths[j])
    )
  })
}

function parseWindow(raw: unknown): WindowSession | null {
  if (typeof raw !== 'object' || raw === null) return null
  const w = raw as Record<string, unknown>
  return {
    folderRoot: typeof w.folderRoot === 'string' ? w.folderRoot : null,
    filePaths: Array.isArray(w.filePaths)
      ? w.filePaths.filter((p): p is string => typeof p === 'string')
      : [],
    activeFilePath: typeof w.activeFilePath === 'string' ? w.activeFilePath : null,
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
    let data = EMPTY
    try {
      if (existsSync(this.file)) {
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<SessionData> &
          LegacySessionData
        const windows = Array.isArray(raw.windows)
          ? raw.windows.map(parseWindow).filter((w): w is WindowSession => w !== null)
          : migrateLegacy(raw)
        data = { bounds: raw.bounds ?? null, windows }
      }
    } catch {
      data = EMPTY
    }
    this.cached = data
    return data
  }

  setBounds(bounds: Rectangle): void {
    this.cached = { ...this.load(), bounds }
    this.scheduleSave()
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
