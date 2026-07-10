import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LineEnding } from '@shared/documents/types'

/**
 * Crash-safe persistence of dirty buffers (the Windows stand-in for macOS
 * document autosaving / sudden-termination safety). The renderer pushes the
 * text of every dirty document on a short cadence; each lands here as one
 * atomic JSON file in `<userData>/Autosave/`, removed when the document is
 * saved, reverted, or cleanly closed. Files still present at launch are
 * unsaved work from a crash (or a keep-windows quit) and get restored.
 */

export interface AutosaveEntry {
  /** original file path, null for untitled buffers */
  path: string | null
  displayName: string
  encoding: string
  lineEnding: LineEnding
  syntaxName: string | null
  /** the unsaved buffer text (LF-normalized, as the editor holds it) */
  text: string
  savedAt: number
}

class AutosaveService {
  private get directory(): string {
    return join(app.getPath('userData'), 'Autosave')
  }

  private fileFor(docId: string): string {
    return join(this.directory, `${docId}.json`)
  }

  /** Atomically write the autosave entry for a document. */
  record(docId: string, entry: AutosaveEntry): void {
    mkdirSync(this.directory, { recursive: true })
    const path = this.fileFor(docId)
    const tmp = `${path}.tmp`
    writeFileSync(tmp, JSON.stringify(entry), 'utf8')
    renameSync(tmp, path)
  }

  /** Drop the autosave for a document (saved, reverted, or cleanly closed). */
  clear(docId: string): void {
    try {
      const path = this.fileFor(docId)
      if (existsSync(path)) rmSync(path)
    } catch {
      // a failed cleanup only means a spurious restore offer next launch
    }
  }

  /** All entries persisted by a previous run (launch-time recovery). */
  pending(): Array<{ docId: string; entry: AutosaveEntry }> {
    let names: string[]
    try {
      names = readdirSync(this.directory)
    } catch {
      return []
    }
    const items: Array<{ docId: string; entry: AutosaveEntry }> = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const raw = readFileSync(join(this.directory, name), 'utf8')
        const entry = JSON.parse(raw) as AutosaveEntry
        if (typeof entry.text === 'string') {
          items.push({ docId: name.slice(0, -'.json'.length), entry })
        }
      } catch {
        // unreadable entry: skip (never block launch)
      }
    }
    return items
  }
}

export const autosaveService = new AutosaveService()
