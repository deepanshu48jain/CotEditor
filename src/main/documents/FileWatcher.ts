/**
 * Watches open documents for external file changes, porting the live half of
 * CotEditor's `Document.presentedItemDidChange()`. A single chokidar instance
 * multiplexes every watched path; docId <-> path bookkeeping lets several
 * windows watch the same file independently.
 *
 * Self-write suppression: DocumentStore's atomic save writes a temp file and
 * renames it over the target, which fires a watcher event indistinguishable
 * from an external edit. Before each save the store calls `markSaved(path)`,
 * seeding a short-lived entry in `recentlySaved`; any watcher event for that
 * path within the TTL is treated as our own write and ignored. The store also
 * re-snapshots the file's mtime/size after saving, so even a late event
 * (arriving after the TTL) compares equal and does not notify.
 */

import { watch, type FSWatcher } from 'chokidar'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'

/** on-disk identity captured at open/save; a newer mtime or changed size = external edit */
export interface FileSnapshot {
  mtimeMs: number
  size: number
}

export type FileChangeKind = 'modified' | 'deleted'

export interface FileChange {
  docId: string
  kind: FileChangeKind
}

export type FileChangeListener = (docId: string, kind: FileChangeKind) => void

export interface FileWatcherOptions {
  /** window after a save during which events for the saved path are ignored */
  selfWriteTtlMs?: number
  /** chokidar awaitWriteFinish stability threshold; coalesces partial writes */
  awaitWriteFinishMs?: number
}

/** default self-write suppression window, generous enough to cover atomic renames */
export const DEFAULT_SELF_WRITE_TTL_MS = 1500

interface WatchEntry {
  /** original path as opened (used for fs reads and chokidar add/unwatch) */
  path: string
  /** case-folded resolved path, the key events are matched against */
  norm: string
  snapshot: FileSnapshot
}

/** Windows paths are case-insensitive; fold them so event paths match watch paths. */
function normalizePath(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** an external edit iff the file is newer or a different size than the snapshot */
export function isFileModified(snapshot: FileSnapshot, stats: FileSnapshot): boolean {
  return stats.mtimeMs > snapshot.mtimeMs || stats.size !== snapshot.size
}

export class FileWatcher {
  private watcher: FSWatcher | null = null
  /** docId -> watch entry */
  private readonly entries = new Map<string, WatchEntry>()
  /** normalized path -> docIds watching it (one file, possibly many windows) */
  private readonly refs = new Map<string, Set<string>>()
  /** normalized path -> expiry timestamp for our own recent writes */
  private readonly recentlySaved = new Map<string, number>()
  private listener: FileChangeListener | null = null
  private readonly selfWriteTtlMs: number
  private readonly awaitWriteFinishMs: number

  constructor(options: FileWatcherOptions = {}) {
    this.selfWriteTtlMs = options.selfWriteTtlMs ?? DEFAULT_SELF_WRITE_TTL_MS
    this.awaitWriteFinishMs = options.awaitWriteFinishMs ?? 200
  }

  /** the sole external-change sink; DocumentStore registers here */
  onChange(listener: FileChangeListener): void {
    this.listener = listener
  }

  /**
   * Start (or re-point) watching `path` for `docId` and record its on-disk
   * snapshot. Safe to call again after a save/revert to refresh the snapshot or
   * follow a Save-As to a new path.
   */
  watch(docId: string, path: string, snapshot: FileSnapshot): void {
    const norm = normalizePath(path)
    const existing = this.entries.get(docId)
    if (existing && existing.norm !== norm) this.detach(docId)

    this.entries.set(docId, { path, norm, snapshot })
    let refs = this.refs.get(norm)
    if (!refs) {
      refs = new Set()
      this.refs.set(norm, refs)
      this.ensureWatcher().add(path)
    }
    refs.add(docId)
  }

  /** Stop watching for `docId`; closes the underlying watch when the last window drops it. */
  unwatch(docId: string): void {
    this.detach(docId)
  }

  /** Note that we are about to overwrite `path` ourselves, so ignore its next events. */
  markSaved(path: string): void {
    this.recentlySaved.set(normalizePath(path), Date.now() + this.selfWriteTtlMs)
  }

  /**
   * Decide the notifications a raw chokidar event implies. Pure given `stats`
   * (the current on-disk stat, or null when unavailable/deleted); the fs read
   * lives in `handleEvent`. Exposed for deterministic testing.
   */
  evaluate(event: string, rawPath: string, stats: FileSnapshot | null): FileChange[] {
    const norm = normalizePath(rawPath)
    const refs = this.refs.get(norm)
    if (!refs || refs.size === 0) return []

    if (event === 'unlink') {
      return [...refs].map((docId) => ({ docId, kind: 'deleted' as const }))
    }
    if (event !== 'add' && event !== 'change') return []
    if (this.isSelfWrite(norm)) return []
    if (!stats) return []

    const changes: FileChange[] = []
    for (const docId of refs) {
      const entry = this.entries.get(docId)
      if (entry && isFileModified(entry.snapshot, stats)) {
        changes.push({ docId, kind: 'modified' })
      }
    }
    return changes
  }

  /** Tear down the chokidar instance (app quit / tests). */
  async close(): Promise<void> {
    this.entries.clear()
    this.refs.clear()
    this.recentlySaved.clear()
    if (this.watcher) {
      const watcher = this.watcher
      this.watcher = null
      await watcher.close()
    }
  }

  private detach(docId: string): void {
    const entry = this.entries.get(docId)
    if (!entry) return
    this.entries.delete(docId)
    const refs = this.refs.get(entry.norm)
    if (!refs) return
    refs.delete(docId)
    if (refs.size === 0) {
      this.refs.delete(entry.norm)
      this.watcher?.unwatch(entry.path)
    }
  }

  private isSelfWrite(norm: string): boolean {
    const expiry = this.recentlySaved.get(norm)
    if (expiry === undefined) return false
    if (Date.now() >= expiry) {
      this.recentlySaved.delete(norm)
      return false
    }
    return true
  }

  private ensureWatcher(): FSWatcher {
    if (this.watcher) return this.watcher
    const watcher = watch([], {
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: { stabilityThreshold: this.awaitWriteFinishMs, pollInterval: 50 },
    })
    watcher.on('all', (event, path) => {
      void this.handleEvent(event, path)
    })
    // swallow transient watcher errors (permission blips, races on rename)
    watcher.on('error', () => {})
    this.watcher = watcher
    return watcher
  }

  private async handleEvent(event: string, rawPath: string): Promise<void> {
    let stats: FileSnapshot | null = null
    if (event === 'add' || event === 'change') {
      try {
        const info = await stat(rawPath)
        stats = { mtimeMs: info.mtimeMs, size: info.size }
      } catch {
        stats = null
      }
    }
    for (const change of this.evaluate(event, rawPath, stats)) {
      this.listener?.(change.docId, change.kind)
    }
  }
}

export const fileWatcher = new FileWatcher()
