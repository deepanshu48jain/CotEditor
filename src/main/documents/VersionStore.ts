import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import type { DocumentVersion, DocumentVersionContent } from '@shared/ipc/channels'

/**
 * Local revision history behind File ▸ Revert To ▸ "Browse All Versions…"
 * (Swift: NSDocument's version browser, backed by the macOS Versions store).
 * Windows has no OS-level version store, so the port snapshots every save
 * itself, next to the autosave data.
 *
 * Layout — one directory per document, keyed by a hash of its (case-folded)
 * path so the on-disk name stays short and legal:
 *
 *   <userData>/Versions/<sha1(path)>/
 *     index.json          { path, versions: [{ id, savedAt, size }] }  newest first
 *     <epochMs>.snap      the revision text (UTF-8)
 *
 * `index.json` keeps the original path so orphan sweeping can stat it after
 * the document itself is long gone. Snapshot ids are the file stems, so a
 * revision is one `join()` away and never has to be searched for.
 *
 * Every entry point swallows its errors: a missing revision history must never
 * break a save, and a broken `index.json` degrades to "no revisions".
 */

/** revisions kept per document; older snapshots are pruned on write */
const MAX_VERSIONS = 50

/** an orphaned history is only swept once its newest snapshot is this old */
const ORPHAN_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000

const SNAPSHOT_SUFFIX = '.snap'
const INDEX_NAME = 'index.json'

/** the on-disk `index.json` document */
interface VersionIndex {
  /** absolute path of the document these revisions belong to */
  path: string
  /** newest first */
  versions: DocumentVersion[]
}

function isVersionRow(value: unknown): value is DocumentVersion {
  if (value === null || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.id === 'string' &&
    /^\d+$/.test(row.id) &&
    typeof row.savedAt === 'number' &&
    Number.isFinite(row.savedAt) &&
    typeof row.size === 'number' &&
    Number.isFinite(row.size)
  )
}

class VersionStore {
  private get root(): string {
    return join(app.getPath('userData'), 'Versions')
  }

  /** `<userData>/Versions/<sha1>` for a document path (Windows paths fold case) */
  private directoryFor(path: string): string {
    const key = resolve(path).toLowerCase()
    return join(this.root, createHash('sha1').update(key).digest('hex'))
  }

  private snapshotPath(dir: string, id: string): string {
    return join(dir, `${id}${SNAPSHOT_SUFFIX}`)
  }

  /** parse `index.json`; a missing or corrupt index reads as "no revisions" */
  private readIndex(dir: string, fallbackPath: string): VersionIndex {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(dir, INDEX_NAME), 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new TypeError('index.json root is not an object')
      }
      const record = parsed as Record<string, unknown>
      const versions = Array.isArray(record.versions) ? record.versions.filter(isVersionRow) : []
      return {
        path: typeof record.path === 'string' ? record.path : fallbackPath,
        versions: versions.sort((a, b) => b.savedAt - a.savedAt),
      }
    } catch {
      // never surface a broken history: an empty one just starts recording again
      return { path: fallbackPath, versions: [] }
    }
  }

  /** temp file in the same directory, renamed over the target (as DocumentStore saves) */
  private writeAtomically(path: string, data: string | Buffer): void {
    const tmp = `${path}.${randomUUID().slice(0, 8)}.tmp`
    writeFileSync(tmp, data)
    try {
      renameSync(tmp, path)
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        // the leftover temp file is harmless
      }
      throw error
    }
  }

  /**
   * Snapshot a just-saved document. Fire-and-forget: callers on the save path
   * must not have to care whether this worked.
   *
   * A save whose bytes match the newest snapshot records nothing, so a
   * "save with no edits" (or an autosave-driven re-save) does not fill the
   * history with duplicates.
   */
  recordSave(path: string, content: string): void {
    try {
      const dir = this.directoryFor(path)
      mkdirSync(dir, { recursive: true })
      const index = this.readIndex(dir, resolve(path))
      const bytes = Buffer.from(content, 'utf8')

      const newest = index.versions[0]
      if (newest && newest.size === bytes.byteLength) {
        try {
          if (readFileSync(this.snapshotPath(dir, newest.id)).equals(bytes)) return
        } catch {
          // unreadable newest snapshot: fall through and record a fresh one
        }
      }

      // ids are the save time in epoch ms; several saves inside one millisecond
      // (or a clock that stepped backwards) nudge forward so ids stay unique and
      // the history stays in order
      let savedAt = Math.max(Date.now(), (newest?.savedAt ?? 0) + 1)
      while (existsSync(this.snapshotPath(dir, String(savedAt)))) savedAt++
      const id = String(savedAt)
      this.writeAtomically(this.snapshotPath(dir, id), bytes)

      const versions = [{ id, savedAt, size: bytes.byteLength }, ...index.versions]
      for (const stale of versions.splice(MAX_VERSIONS)) {
        try {
          rmSync(this.snapshotPath(dir, stale.id), { force: true })
        } catch {
          // a snapshot that outlives its index row is swept with the directory
        }
      }
      this.writeAtomically(join(dir, INDEX_NAME), JSON.stringify({ path: resolve(path), versions }))
    } catch (error) {
      console.error('[versions] failed to record a revision:', error)
    }
  }

  /** Recorded revisions of a document, newest first. */
  list(path: string): DocumentVersion[] {
    try {
      const dir = this.directoryFor(path)
      if (!existsSync(dir)) return []
      return this.readIndex(dir, resolve(path)).versions
    } catch {
      return []
    }
  }

  /** The text of one revision, or `null` when it is unknown or unreadable. */
  read(path: string, id: string): DocumentVersionContent | null {
    // ids are generated stems; anything else is a malformed (or hostile) request
    if (!/^\d+$/.test(id)) return null
    try {
      const file = this.snapshotPath(this.directoryFor(path), id)
      if (!existsSync(file)) return null
      return { text: readFileSync(file, 'utf8') }
    } catch {
      return null
    }
  }

  /**
   * Launch-time sweep: drop histories whose document no longer exists and
   * whose newest revision has aged out. Deleting a file the day before a
   * relaunch therefore keeps its revisions around for another 90 days.
   */
  pruneOrphans(): void {
    let names: string[]
    try {
      names = readdirSync(this.root)
    } catch {
      return // no history yet
    }
    const cutoff = Date.now() - ORPHAN_MAX_AGE_MS
    for (const name of names) {
      const dir = join(this.root, name)
      try {
        if (!statSync(dir).isDirectory()) continue
        const index = this.readIndex(dir, '')
        // an unreadable index leaves no path to check; age alone decides
        if (index.path !== '' && existsSync(index.path)) continue
        if (this.newestTimestamp(dir, index) >= cutoff) continue
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // a directory that resists the sweep is retried next launch
      }
    }
  }

  /** newest revision time: the index when it is readable, snapshot mtimes otherwise */
  private newestTimestamp(dir: string, index: VersionIndex): number {
    const recorded = index.versions[0]?.savedAt
    if (recorded !== undefined) return recorded
    let newest = 0
    try {
      for (const entry of readdirSync(dir)) {
        if (!entry.endsWith(SNAPSHOT_SUFFIX)) continue
        newest = Math.max(newest, statSync(join(dir, entry)).mtimeMs)
      }
    } catch {
      // fall through: an unreadable directory is treated as ancient
    }
    return newest
  }
}

export const versionStore = new VersionStore()
