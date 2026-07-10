import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const MAX_RECENT_DOCUMENTS = 20

/**
 * Persists the recent-documents list to <userData>/RecentDocuments.json,
 * most-recent-first. Electron's app.addRecentDocument only feeds the OS jump
 * list, so the app keeps its own list for the File > Open Recent menu.
 */
class RecentFiles {
  private paths: string[] | null = null

  private get filePath(): string {
    return join(app.getPath('userData'), 'RecentDocuments.json')
  }

  private load(): string[] {
    if (this.paths !== null) return this.paths
    this.paths = []
    if (existsSync(this.filePath)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
        if (Array.isArray(parsed)) {
          this.paths = parsed
            .filter((entry): entry is string => typeof entry === 'string')
            .slice(0, MAX_RECENT_DOCUMENTS)
        }
      } catch (error) {
        console.error('[documents] failed to read RecentDocuments.json:', error)
      }
    }
    return this.paths
  }

  /** most-recent-first list of absolute paths */
  list(): string[] {
    return [...this.load()]
  }

  add(path: string): void {
    // Windows paths are case-insensitive, so dedupe accordingly
    const lower = path.toLowerCase()
    this.paths = [path, ...this.load().filter((entry) => entry.toLowerCase() !== lower)].slice(
      0,
      MAX_RECENT_DOCUMENTS,
    )
    this.save()
    this.refreshJumpList()
  }

  clear(): void {
    this.paths = []
    this.save()
    this.refreshJumpList()
  }

  /** Mirror the list into the taskbar jump list (packaged builds only). */
  refreshJumpList(): void {
    if (!app.isPackaged) return
    try {
      app.setJumpList([
        { type: 'recent' },
        {
          type: 'tasks',
          items: [
            {
              type: 'task',
              title: 'New Document',
              program: process.execPath,
              args: '--new',
              iconPath: process.execPath,
              iconIndex: 0,
              description: 'Open a new untitled document',
            },
          ],
        },
      ])
    } catch {
      // jump lists can fail on stripped-down shells; never block a save
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const tmpPath = `${this.filePath}.tmp`
      writeFileSync(tmpPath, JSON.stringify(this.paths, null, 2), 'utf8')
      renameSync(tmpPath, this.filePath)
    } catch (error) {
      console.error('[documents] failed to save RecentDocuments.json:', error)
    }
  }
}

export const recentFiles = new RecentFiles()
