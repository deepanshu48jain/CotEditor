/**
 * Per-window folder browsing sessions backing the file-browser sidebar
 * (Swift: FileBrowserViewController / FileNode). Directories are read lazily,
 * one level at a time, and only directories the sidebar has expanded are
 * watched — recursive watching of a whole tree (think node_modules) is a
 * well-known chokidar performance trap, and upstream's FileNode is equally
 * lazy about loading children.
 *
 * Windows adaptations: macOS aliases map to NTFS symlinks/junctions plus
 * Explorer `.lnk` shortcuts (resolved read-only via shell.readShortcutLink);
 * Move to Trash uses shell.trashItem (Recycle Bin).
 */

import { shell } from 'electron'
import { watch, type FSWatcher } from 'chokidar'
import { copyFile, cp, lstat, mkdir, readdir, readlink, rename, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type {
  FolderDirChangedPayload,
  FolderEntry,
  FolderFileOpRequest,
  FolderOpResult,
  FolderReadResult,
} from '@shared/ipc/channels'
import { settingsService } from '../userdata/SettingsService'
import { syntaxManager } from '../userdata/SyntaxManager'

/** guard against pathological directories; the sidebar shows the first N entries */
export const MAX_DIR_ENTRIES = 10_000

/** longest name NTFS accepts for a single path component */
export const MAX_NAME_LENGTH = 255

/** events for the same directory within this window collapse into one refresh push */
const CHANGE_DEBOUNCE_MS = 150

/** Windows paths are case-insensitive; fold them so watch keys match event paths */
function normalizePath(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** classify one directory entry, resolving symlinks and Explorer .lnk shortcuts */
async function classifyEntry(dir: string, name: string): Promise<FolderEntry | null> {
  const path = join(dir, name)
  let info
  try {
    info = await lstat(path)
  } catch {
    return null // vanished between readdir and lstat
  }

  const hidden = name.startsWith('.')

  if (info.isSymbolicLink()) {
    let target: string | null = null
    let targetIsDir = false
    try {
      target = resolve(dir, await readlink(path))
      targetIsDir = (await stat(path)).isDirectory() // stat follows the link
    } catch {
      // broken link: present it as a plain (alias) file
    }
    return {
      name,
      path,
      kind: targetIsDir ? 'directory' : 'file',
      isAlias: true,
      aliasTarget: target,
      hidden,
    }
  }

  if (info.isDirectory()) {
    return { name, path, kind: 'directory', isAlias: false, aliasTarget: null, hidden }
  }

  if (info.isFile() && extname(name).toLowerCase() === '.lnk') {
    try {
      const { target } = shell.readShortcutLink(path)
      const targetIsDir = existsSync(target) && (await stat(target)).isDirectory()
      return {
        name,
        path,
        kind: targetIsDir ? 'directory' : 'file',
        isAlias: true,
        aliasTarget: target,
        hidden,
      }
    } catch {
      // unreadable shortcut: fall through to plain file
    }
  }

  if (!info.isFile()) return null // sockets/devices have no place in the sidebar
  return { name, path, kind: 'file', isAlias: false, aliasTarget: null, hidden }
}

/** case-insensitive, numeric-aware name ordering */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** CotEditor's file-browser ordering: folders first (aliases by target kind), then by name */
export function sortEntries(entries: FolderEntry[]): FolderEntry[] {
  return entries.sort(
    (a, b) =>
      Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
      collator.compare(a.name, b.name) ||
      a.name.localeCompare(b.name),
  )
}

/** List a directory's classified, sorted entries (no watch side effects). */
export async function readFolderEntries(path: string): Promise<FolderReadResult> {
  let names: string[]
  try {
    names = await readdir(path)
  } catch (error) {
    return { ok: false, path, error: error instanceof Error ? error.message : String(error) }
  }
  const truncated = names.length > MAX_DIR_ENTRIES
  if (truncated) names = names.slice(0, MAX_DIR_ENTRIES)
  const classified = await Promise.all(names.map((name) => classifyEntry(path, name)))
  const entries = sortEntries(classified.filter((entry): entry is FolderEntry => entry !== null))
  return { ok: true, path, entries, truncated }
}

/** pick "name", "name 2", "name 3", … — first candidate free in `dir` */
async function availableName(dir: string, base: string, ext: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${base}${ext}` : `${base} ${n}${ext}`
    if (!existsSync(join(dir, candidate))) return candidate
  }
}

/**
 * Extension for a newly created file: the first one of the default syntax
 * (Swift: `DirectoryDocument.addFile` naming the new file after
 * `UserDefaults.standard[.syntax]`), falling back to `txt` when that syntax is
 * unknown or claims no extensions.
 */
function defaultFileExtension(): string {
  try {
    const first = syntaxManager.get(settingsService.get('syntax'))?.extensions[0]?.trim()
    if (first) return first.replace(/^\./, '')
  } catch {
    // an unreadable syntax library must not stop the user creating a file
  }
  return 'txt'
}

/** "name.ext" -> "name copy.ext", "name copy 2.ext", … (upstream duplicate naming) */
async function duplicateName(dir: string, name: string, isDirectory: boolean): Promise<string> {
  const ext = isDirectory ? '' : extname(name)
  const stem = isDirectory ? name : name.slice(0, name.length - ext.length)
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${stem} copy${ext}` : `${stem} copy ${n}${ext}`
    if (!existsSync(join(dir, candidate))) return candidate
  }
}

/** Execute a sidebar file operation. Watcher events refresh the UI afterwards. */
export async function performFileOp(request: FolderFileOpRequest): Promise<FolderOpResult> {
  try {
    switch (request.op) {
      case 'createFile': {
        const name = await availableName(request.dir, 'Untitled', `.${defaultFileExtension()}`)
        const path = join(request.dir, name)
        await writeFile(path, '', { flag: 'wx' })
        return { ok: true, path }
      }
      case 'createFolder': {
        const name = await availableName(request.dir, 'untitled folder', '')
        const path = join(request.dir, name)
        await mkdir(path)
        return { ok: true, path }
      }
      case 'rename': {
        // upstream's InvalidNameError cases: empty, separator/colon, and too long
        const newName = request.newName.trim()
        if (!newName || /[\\/:*?"<>|]/.test(newName) || /[\r\n]/.test(newName)) {
          return { ok: false, error: 'Invalid name.' }
        }
        if (newName.length > MAX_NAME_LENGTH) {
          return { ok: false, error: `The name must be ${MAX_NAME_LENGTH} characters or fewer.` }
        }
        const target = join(dirname(request.path), newName)
        if (normalizePath(target) !== normalizePath(request.path) && existsSync(target)) {
          return { ok: false, error: `“${newName}” already exists.` }
        }
        await rename(request.path, target)
        return { ok: true, path: target }
      }
      case 'duplicate': {
        const dir = dirname(request.path)
        const isDirectory = (await lstat(request.path)).isDirectory()
        const copyName = await duplicateName(dir, basename(request.path), isDirectory)
        const target = join(dir, copyName)
        if (isDirectory) {
          await cp(request.path, target, { recursive: true })
        } else {
          await copyFile(request.path, target)
        }
        return { ok: true, path: target }
      }
      case 'trash': {
        await shell.trashItem(request.path)
        return { ok: true }
      }
      case 'reveal': {
        shell.showItemInFolder(request.path)
        return { ok: true }
      }
      case 'copyPath': {
        const { clipboard } = await import('electron')
        clipboard.writeText(request.path)
        return { ok: true }
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export type FolderChangeListener = (payload: FolderDirChangedPayload) => void

/**
 * One window's browsing session: the root path plus a chokidar instance
 * watching exactly the directories the sidebar currently has expanded.
 */
export class FolderSession {
  readonly root: string
  private watcher: FSWatcher | null = null
  /** normalized dir path -> original path, for unwatch bookkeeping */
  private readonly watched = new Map<string, string>()
  /** normalized dir path -> debounce timer for coalesced change pushes */
  private readonly pending = new Map<string, NodeJS.Timeout>()
  private readonly listener: FolderChangeListener

  constructor(root: string, listener: FolderChangeListener) {
    this.root = resolve(root)
    this.listener = listener
  }

  /** Read a directory and keep it live-watched until `unwatchDir`/`close`. */
  async readDir(path: string): Promise<FolderReadResult> {
    const result = await readFolderEntries(path)
    if (result.ok) this.watchDir(path)
    return result
  }

  /** The sidebar collapsed `path`: stop watching it (children stay unwatched already). */
  unwatchDir(path: string): void {
    const norm = normalizePath(path)
    const original = this.watched.get(norm)
    if (original === undefined) return
    this.watched.delete(norm)
    this.watcher?.unwatch(original)
  }

  async close(): Promise<void> {
    for (const timer of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    this.watched.clear()
    if (this.watcher) {
      const watcher = this.watcher
      this.watcher = null
      await watcher.close()
    }
  }

  private watchDir(path: string): void {
    const norm = normalizePath(path)
    if (this.watched.has(norm)) return
    this.watched.set(norm, path)
    this.ensureWatcher().add(path)
  }

  private ensureWatcher(): FSWatcher {
    if (this.watcher) return this.watcher
    const watcher = watch([], {
      ignoreInitial: true,
      persistent: true,
      depth: 0, // the added dir and its direct children only
    })
    watcher.on('all', (_event, eventPath) => this.scheduleRefresh(eventPath))
    watcher.on('error', () => {}) // permission blips, rename races
    this.watcher = watcher
    return watcher
  }

  /** Map an event inside a watched dir to that dir and debounce the push. */
  private scheduleRefresh(eventPath: string): void {
    const norm = normalizePath(eventPath)
    // the event may be on the watched dir itself or on a direct child
    const dirNorm = this.watched.has(norm) ? norm : normalizePath(dirname(eventPath))
    const original = this.watched.get(dirNorm)
    if (original === undefined) return
    const existing = this.pending.get(dirNorm)
    if (existing) clearTimeout(existing)
    this.pending.set(
      dirNorm,
      setTimeout(() => {
        this.pending.delete(dirNorm)
        this.listener({ dir: original })
      }, CHANGE_DEBOUNCE_MS),
    )
  }
}

/** windowId -> active browsing session */
const sessions = new Map<number, FolderSession>()

export const folderSessions = {
  async open(windowId: number, root: string, listener: FolderChangeListener): Promise<FolderSession> {
    await sessions.get(windowId)?.close()
    const session = new FolderSession(root, listener)
    sessions.set(windowId, session)
    return session
  },
  get(windowId: number): FolderSession | null {
    return sessions.get(windowId) ?? null
  },
  /** roots of every live folder session, for recomputing the saved root on close */
  roots(): string[] {
    return [...sessions.values()].map((session) => session.root)
  },
  async close(windowId: number): Promise<void> {
    const session = sessions.get(windowId)
    sessions.delete(windowId)
    await session?.close()
  },
}
