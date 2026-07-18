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

export interface SessionData {
  /** last document-window bounds */
  bounds: Rectangle | null
  /** absolute paths of the saved documents that were open, in tab order */
  filePaths: string[]
  /** absolute path of the frontmost document tab; null when untitled or unknown */
  activeFilePath: string | null
  /** the folder browsed in the sidebar, if one was open (upstream restores folder windows) */
  folderRoot: string | null
}

const EMPTY: SessionData = { bounds: null, filePaths: [], activeFilePath: null, folderRoot: null }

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
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<SessionData>
        data = {
          bounds: raw.bounds ?? null,
          filePaths: Array.isArray(raw.filePaths)
            ? raw.filePaths.filter((p): p is string => typeof p === 'string')
            : [],
          activeFilePath: typeof raw.activeFilePath === 'string' ? raw.activeFilePath : null,
          folderRoot: typeof raw.folderRoot === 'string' ? raw.folderRoot : null,
        }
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

  setFilePaths(filePaths: string[]): void {
    const current = this.load()
    if (
      current.filePaths.length === filePaths.length &&
      current.filePaths.every((path, i) => path === filePaths[i])
    ) {
      return
    }
    this.cached = { ...current, filePaths }
    this.scheduleSave()
  }

  setActiveFilePath(activeFilePath: string | null): void {
    const current = this.load()
    if (current.activeFilePath === activeFilePath) return
    this.cached = { ...current, activeFilePath }
    this.scheduleSave()
  }

  setFolderRoot(folderRoot: string | null): void {
    const current = this.load()
    if (current.folderRoot === folderRoot) return
    this.cached = { ...current, folderRoot }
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
