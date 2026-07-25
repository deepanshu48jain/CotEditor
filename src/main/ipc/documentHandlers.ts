import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent, Rectangle } from 'electron'
import { statSync } from 'node:fs'
import { basename } from 'node:path'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  DocDetachRequest,
  DocNewRequest,
  DocOpenDialogOptions,
  DocViewState,
  EncodingLossyCheckRequest,
  PendingOpenEntry,
} from '@shared/ipc/channels'
import {
  LINE_ENDING_CHARS,
  type DocumentOpenResult,
  type DocumentSaveRequest,
  type LineEnding,
} from '@shared/documents/types'
import { resolveTabbing, type TabbingMode } from '@shared/documents/tabbing'
import { formatByteCount } from '@shared/documents/byteCount'
import {
  DocumentAlreadyOpenError,
  DocumentOpenError,
  documentStore,
  type OpenOptions,
} from '../documents/DocumentStore'
import { folderSessions } from '../documents/FolderService'
import { describeFileType, UNKNOWN_FILE_TYPE } from '../documents/fileTypeDetection'
import { windowManager } from '../windows/WindowManager'
import { recentFiles } from '../documents/RecentFiles'
import { autosaveService, type AutosaveEntry } from '../documents/AutosaveService'
import { buildOpenPushPayload, cliServer } from '../cli/CliServer'
import { sessionStore, type FileSession, type WindowSession } from '../windows/SessionStore'
import { settingsService } from '../userdata/SettingsService'
import { ENCODING_DISPLAY_NAMES } from '@shared/settings/defaults'
import type { SessionRestoreItem } from '@shared/ipc/channels'

export type CloseConfirmation = 'save' | 'cancel' | 'discard'

const LINE_ENDINGS = new Set(Object.keys(LINE_ENDING_CHARS))

export const OPEN_FILTERS = [
  { name: 'All Files', extensions: ['*'] },
  { name: 'Text Files', extensions: ['txt'] },
]

/** Open-panel properties, revealing hidden files when the accessory asks for it. */
function openDialogProperties(
  options: DocOpenDialogOptions,
): Array<'openFile' | 'multiSelections' | 'showHiddenFiles'> {
  const properties: Array<'openFile' | 'multiSelections' | 'showHiddenFiles'> = [
    'openFile',
    'multiSelections',
  ]
  if (options.showHiddenFiles) properties.push('showHiddenFiles')
  return properties
}

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}


/** opens a path, turning the too-large/binary guards into upstream’s Open alert */
async function openGuarded(
  win: BrowserWindow,
  path: string,
  options: OpenOptions = {},
): Promise<DocumentOpenResult | null> {
  try {
    return await documentStore.openPath(win.id, path, options)
  } catch (error) {
    if (error instanceof DocumentAlreadyOpenError) {
      if (options.folderRoot !== undefined) {
        await dialog.showMessageBox(win, {
          type: 'warning',
          message: `\"${basename(path)}\" is already open in another document window.`,
          detail: 'Close the existing document before opening it from this folder.',
          buttons: ['OK'],
          defaultId: 0,
          noLink: true,
        })
      } else {
        documentStore.focus(error.docId)
      }
      return null
    }
    if (!(error instanceof DocumentOpenError)) throw error
    // Swift: DocumentOpeningError in DocumentController.swift — the affirmative
    // button is plain "Open", and the binary variant names the detected type.
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      ...openAlertContent(basename(path), {
        code: error.code === 'tooLarge' ? 'tooLarge' : 'binary',
        size: error.size,
        ...(error.code === 'tooLarge' ? {} : { typeDescription: describeFileType(path) }),
      }),
      noLink: true,
    })
    if (response !== 0) return null
    return documentStore.openPath(win.id, path, { ...options, force: true })
  }
}

/** each window's frontmost document, as last reported via Invoke.docSetActive */
const activeByWindow = new Map<number, string | null>()

// ---- lossy-encoding alerts (Swift: LossyEncodingError / DocumentSavingError) ----

/**
 * The freshest buffer text main has seen for a document, from the autosave
 * pushes and from save requests. The editor buffer lives in the renderer, so
 * this is what the close prompt scans to decide whether saving would drop
 * characters — the same question `Document.canBeConverted()` answers.
 */
const latestText = new Map<string, string>()

/**
 * Documents whose user already answered "Save Available Text" (Swift:
 * `Document.allowsLossySaving`). The alert is asked once, not on every save.
 */
const lossySavingAllowed = new Set<string>()

/** Forget a document's "save anyway" answer (its encoding changed under it). */
export function clearLossySavingAllowance(docId: string): void {
  lossySavingAllowed.delete(docId)
}

/** Drop everything the alert helpers cached for a document that is going away. */
function forgetDocument(docId: string): void {
  latestText.delete(docId)
  lossySavingAllowed.delete(docId)
}

/** the display name of a document's encoding, as the alerts spell it */
function encodingLabel(encoding: string): string {
  return ENCODING_DISPLAY_NAMES[encoding] ?? encoding
}

/** the shape of a `dialog.showMessageBox` call, so the wording can be unit-tested */
export interface AlertContent {
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
}

/**
 * The unsaved-changes prompt's wording and buttons (Swift:
 * `Document.canClose(withDelegate:…)`). `lossyEncodingName` is the document's
 * encoding when saving would drop characters, `null` otherwise — the lossy
 * variant is upstream's own alert rather than AppKit's stock one.
 *
 * The button ORDER is AppKit's and is load-bearing: index 0 saves, 1 discards,
 * 2 cancels, in both variants. {@link closeConfirmationForResponse} is the only
 * place that mapping lives.
 */
export function closeAlertContent(
  displayName: string,
  lossyEncodingName: string | null,
): AlertContent {
  const question = `Do you want to save the changes made to the document “${displayName}”?`
  const lossy = lossyEncodingName !== null
  return {
    message: lossy
      ? `${question}\nThe document contains characters incompatible with “${lossyEncodingName}.”`
      : question,
    detail: lossy
      ? 'Your changes will be lost if you don’t save them. Incompatible characters are either substituted or removed in saving.'
      : 'Your changes will be lost if you don’t save them.',
    buttons: [lossy ? 'Save Available Text' : 'Save', 'Don’t Save', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  }
}

/** Which outcome a close-prompt button index means. Escape lands on `cancelId`. */
export function closeConfirmationForResponse(response: number): CloseConfirmation {
  return response === 0 ? 'save' : response === 1 ? 'discard' : 'cancel'
}

/** Swift: DocumentOpeningError — the too-large / not-text-data "Open" alert. */
export function openAlertContent(
  name: string,
  error: { code: 'tooLarge' | 'binary'; size?: number; typeDescription?: string },
): AlertContent {
  const tooLarge = error.code === 'tooLarge'
  return {
    message: tooLarge
      ? `The file “${name}” has a size of ${formatByteCount(error.size ?? 0)}.`
      : `The file “${name}” doesn’t appear to be text data.`,
    detail: tooLarge
      ? 'Opening such a large file can make the application slow or unresponsive.\n\nDo you really want to open the file?'
      : `The file appears to be ${error.typeDescription ?? UNKNOWN_FILE_TYPE}.\n\nDo you really want to open the file?`,
    buttons: ['Open', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  }
}

/** Swift: DocumentSavingError.lossyEncoding — the save-time "save anyway" alert. */
export function lossySaveAlertContent(encodingName: string): AlertContent {
  return {
    message: `The document contains characters incompatible with “${encodingName}.”`,
    detail:
      'Incompatible characters are either substituted or removed in saving. Do you want to save anyway?',
    buttons: ['Save Available Text', 'Review Incompatible Characters', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  }
}

/** whether saving `text` under the document's own encoding would lose characters */
function savingWouldBeLossy(docId: string, text: string | undefined): boolean {
  if (text === undefined) return false
  const meta = documentStore.getMeta(docId)
  if (!meta) return false
  return documentStore.incompatibleCharacters(text, meta.encoding).length > 0
}

/**
 * Swift: `DocumentSavingError.lossyEncoding` — saving would substitute or drop
 * characters the file encoding cannot hold, so ask before writing. "Review
 * Incompatible Characters" opens the Warnings inspector (upstream's
 * `showWarningInspector`) and, like upstream, does NOT go on to save.
 *
 * @returns true when the save may proceed.
 */
async function confirmLossySave(
  win: BrowserWindow | null,
  request: DocumentSaveRequest,
): Promise<boolean> {
  const { docId, text } = request
  if (lossySavingAllowed.has(docId)) return true
  if (!savingWouldBeLossy(docId, text)) return true
  const meta = documentStore.getMeta(docId)
  if (!meta) return true

  const options = {
    type: 'warning' as const,
    ...lossySaveAlertContent(encodingLabel(meta.encoding)),
    noLink: true,
  }
  const { response } =
    win && !win.isDestroyed()
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options)

  if (response === 0) {
    lossySavingAllowed.add(docId)
    return true
  }
  if (response === 1 && win && !win.isDestroyed()) {
    win.webContents.send(Push.docShowWarnings, { docId })
  }
  return false
}

// ---- the open pipeline (Swift: DocumentController.openDocument) ----

/** how an open route wants its documents opened */
export interface OpenPathsOptions {
  /** force the destination, ignoring the tabbing preference (File > Open in New Window) */
  mode?: TabbingMode
  /** open the document(s) with editing prevented (Prevent Editing) */
  readOnly?: boolean
  /** reveal a freshly created window without activating it (`cot --background`) */
  background?: boolean
  /** place the caret at this 1-based position after opening (`cot -l`/`-c`) */
  goto?: { line: number; column: number }
  /** assign this syntax to the opened document(s) (`cot -s`) */
  syntax?: string
  /** buffer text replacing the FIRST path's file contents (piped stdin, detached tab) */
  restoreText?: string
  /** mark the restored buffer dirty (a detached tab carries unsaved edits) */
  dirty?: boolean
}

/**
 * Where an open lands, before the transient claim is considered: a forced mode
 * wins, a folder window as the sender always spawns a separate window
 * (upstream's DirectoryDocument absorbs nothing but its own children), and
 * otherwise the window-tabbing preference decides. Pure, so the decision is
 * unit-tested without windows.
 */
export function resolveOpenMode(input: {
  /** a route that insists on a destination (File > Open in New Window) */
  forced?: TabbingMode
  /** the sender window is browsing a folder */
  senderBrowsesFolder: boolean
  /** the `windowTabbing` setting */
  tabbingPreference: number
  frontmostFullscreen: boolean
}): TabbingMode {
  if (input.forced !== undefined) return input.forced
  if (input.senderBrowsesFolder) return 'window'
  return resolveTabbing(input.tabbingPreference, input.frontmostFullscreen)
}

/**
 * Serializes every open route through one chain, so a CLI open, a
 * second-instance open and an open panel racing each other cannot both claim
 * the same transient document (Swift: `DocumentController.deferredDocuments`).
 */
let openChain: Promise<unknown> = Promise.resolve()

/**
 * Open files where the user's window-tabbing preference says they belong: into
 * an untouched untitled placeholder, into a brand-new window, or as tabs of the
 * frontmost one. EVERY open route goes through here — the open panel, Open
 * Recent, the CLI, a second instance, Explorer/argv and drops — so they all
 * agree on the destination and on who owns the transient document.
 *
 * Documents reach the renderer through the `doc:open-in-window` push, so a
 * caller that needs nothing back can ignore the resolved value.
 */
export function openPathsPerPreference(
  senderWin: BrowserWindow | null,
  paths: string[],
  options: OpenPathsOptions = {},
): Promise<DocumentOpenResult[]> {
  const run = openChain.then(
    () => openPathsNow(senderWin, paths, options),
    // a previous open failing must not poison the queue
    () => openPathsNow(senderWin, paths, options),
  )
  openChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** the open-time hints the `doc:open-in-window` payload carries */
function openHints(options: OpenPathsOptions): {
  line?: number
  column?: number
  syntax?: string
  readOnly?: boolean
} {
  return {
    ...(options.goto ? { line: options.goto.line, column: options.goto.column } : {}),
    ...(options.syntax !== undefined ? { syntax: options.syntax } : {}),
    ...(options.readOnly ? { readOnly: true } : {}),
  }
}

/** the pending-open hand-off a new window boots from */
function pendingEntries(paths: string[], options: OpenPathsOptions): PendingOpenEntry[] {
  return paths.map((path, index) => ({
    path,
    // the carried buffer belongs to the file that was asked for first
    ...(index === 0 && options.restoreText !== undefined
      ? { restoreText: options.restoreText, ...(options.dirty ? { dirty: true } : {}) }
      : {}),
    ...(options.readOnly ? { readOnly: true } : {}),
  }))
}

/** Open every path as a tab of one window, pushing each document as it decodes. */
async function openIntoWindow(
  win: BrowserWindow,
  paths: string[],
  options: OpenPathsOptions,
  transientDocId: string | null,
): Promise<DocumentOpenResult[]> {
  if (!options.background) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }

  const results: DocumentOpenResult[] = []
  for (const [index, path] of paths.entries()) {
    if (win.isDestroyed()) break
    const result = await openGuarded(win, path)
    if (!result) continue
    results.push(result)
    if (win.isDestroyed()) break
    win.webContents.send(
      Push.docOpenInWindow,
      buildOpenPushPayload(
        result,
        openHints(options),
        index === 0 ? (options.restoreText ?? null) : null,
      ),
    )
  }

  // The placeholder goes only once its replacement is in: adding first and
  // removing second means the window is never momentarily empty. Nothing
  // opened (every guard declined) leaves the placeholder alone.
  if (transientDocId !== null && results.length > 0) {
    documentStore.release(transientDocId)
    forgetDocument(transientDocId)
    autosaveService.clear(transientDocId)
    cliServer.notifyDocClosed(transientDocId)
  }

  syncSession()
  return results
}

async function openPathsNow(
  senderWin: BrowserWindow | null,
  paths: string[],
  options: OpenPathsOptions,
): Promise<DocumentOpenResult[]> {
  if (paths.length === 0) return []
  const sender = senderWin && !senderWin.isDestroyed() ? senderWin : null
  const frontmost = sender ?? windowManager.lastFocusedDocumentWindow
  const mode = resolveOpenMode({
    forced: options.mode,
    senderBrowsesFolder: sender !== null && folderSessions.get(sender.id) !== null,
    tabbingPreference: settingsService.get('windowTabbing'),
    frontmostFullscreen: frontmost?.isFullScreen() ?? false,
  })

  // An untouched untitled placeholder is taken over by the first real open,
  // wherever it lives — the same claim upstream makes before choosing a window.
  // A route that FORCED a new window is exempt: File ▸ Open from a folder
  // window must produce a standalone document window (upstream never routes an
  // open into the DirectoryDocument), and claiming the boot window's
  // placeholder would swallow it.
  if (options.mode !== 'window') {
    const transient = documentStore.transientDocument()
    if (transient) {
      const host = BrowserWindow.fromId(transient.windowId)
      if (host && !host.isDestroyed()) {
        return openIntoWindow(host, paths, options, transient.meta.docId)
      }
    }
  }

  if (mode === 'window') {
    // one new window for the whole batch: the first file plus the rest as tabs
    windowManager.createDocumentWindowWithFiles(pendingEntries(paths, options), {
      background: options.background,
    })
    return []
  }

  const target = frontmost ?? windowManager.createDocumentWindow({ background: options.background })
  return openIntoWindow(target, paths, options, null)
}

/** the folder + saved files a window should reopen on boot (per-window restore) */
export interface WindowRestoreSpec {
  folderRoot: string | null
  /** the saved documents, with their remembered caret/scroll positions */
  files: FileSession[]
  activePath: string | null
  /** the frame the window opened at last session; null when never recorded */
  bounds: Rectangle | null
  alwaysOnTop: boolean
  opacity: number
  /** receives command-line files and autosaved buffers with no window of their own */
  primary: boolean
}

/** windowId -> what that restored window still needs to open (consumed once on boot) */
const windowRestores = new Map<number, WindowRestoreSpec>()

/** every saved path across all restore specs, for spotting autosaves orphaned by a closed window */
let plannedPaths = new Set<string>()

/** files from the launch command line, folded into the primary window's restore */
let coldStartFiles: string[] = []

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Snapshot every live document window's restorable state (frame + folder + files + active). */
function buildWindowSessions(): WindowSession[] {
  return windowManager
    .getDocumentWindows()
    .map((win): WindowSession => {
      const activeDocId = activeByWindow.get(win.id) ?? null
      const chrome = windowManager.chromeFor(win.id)
      return {
        folderRoot: folderSessions.get(win.id)?.root ?? null,
        bounds: chrome.bounds,
        alwaysOnTop: chrome.alwaysOnTop,
        opacity: chrome.opacity,
        files: documentStore.openFilesForWindow(win.id),
        activeFilePath: activeDocId ? (documentStore.metaFor(activeDocId)?.path ?? null) : null,
      }
    })
    .filter((w) => w.folderRoot !== null || w.files.length > 0)
}

/** Mirror the live windows into the session file (relaunch restore). */
export function syncSession(): void {
  // While a restored window is still pulling its documents the live snapshot is
  // incomplete — writing it now would overwrite the very session being restored.
  if (windowRestores.size > 0) return
  sessionStore.setWindows(buildWindowSessions())
}

/**
 * The launch command line's files, handed back once for the caller to route
 * through {@link openPathsPerPreference}. Empty after {@link planSessionRestore}
 * has folded them into a restored window instead — a restorable session takes
 * precedence, because the requested file has to end up frontmost *in* it rather
 * than in a window of its own.
 */
export function takeColdStartFiles(): string[] {
  const files = coldStartFiles
  coldStartFiles = []
  return files
}

/**
 * Plan the launch restore: one spec per saved window — folder windows and plain
 * document windows alike — plus a primary window to host command-line files and
 * autosaved buffers when no saved window can. Empty when nothing needs restoring.
 *
 * With nothing to restore, the command-line files are deliberately NOT planned
 * for: they are left to {@link takeColdStartFiles} so the caller can send them
 * down the shared open pipeline, the same route a second instance's argv takes.
 */
export function planSessionRestore(): WindowRestoreSpec[] {
  const keepsWindows = settingsService.get('quitAlwaysKeepsWindows')
  const saved = keepsWindows ? sessionStore.load().windows : []
  const specs: WindowRestoreSpec[] = saved
    .map((w) => ({
      folderRoot: w.folderRoot !== null && isDirectory(w.folderRoot) ? w.folderRoot : null,
      files: w.files,
      activePath: w.activeFilePath,
      bounds: w.bounds,
      alwaysOnTop: w.alwaysOnTop,
      opacity: w.opacity,
      primary: false,
    }))
    .filter((s) => s.folderRoot !== null || s.files.length > 0)

  plannedPaths = new Set(specs.flatMap((s) => s.files.map((f) => f.path.toLowerCase())))

  // Autosaved buffers always need a window; command-line files only join one
  // when there is already something to restore (so the file lands as the
  // frontmost tab of the restored window). With nothing to restore they stay
  // behind for the open pipeline.
  const needsPrimary =
    autosaveService.pending().length > 0 || (coldStartFiles.length > 0 && specs.length > 0)
  if (needsPrimary) {
    const plain = specs.find((s) => s.folderRoot === null)
    if (plain) plain.primary = true
    else {
      specs.push({
        folderRoot: null,
        files: [],
        activePath: null,
        bounds: null,
        alwaysOnTop: false,
        opacity: 1,
        primary: true,
      })
    }
  }
  return specs
}

/** Attach a restore spec to a freshly created window; consumed by sessionPending. */
export function registerWindowRestore(windowId: number, spec: WindowRestoreSpec): void {
  windowRestores.set(windowId, spec)
}

/** One window's restore items: its saved files (+ primary extras) with autosave overlays. */
async function buildRestoreItems(
  windowId: number,
  spec: WindowRestoreSpec,
): Promise<SessionRestoreItem[]> {
  const items: SessionRestoreItem[] = []
  const autosaves = autosaveService.pending()
  const byPath = new Map(
    autosaves
      .filter(({ entry }) => entry.path !== null)
      .map(({ docId, entry }) => [entry.path!.toLowerCase(), { docId, entry }]),
  )

  // the remembered caret/scroll of each saved document, keyed by path
  const viewStates = new Map(spec.files.map((file) => [file.path.toLowerCase(), file]))
  const paths = spec.files.map((file) => file.path)
  const argvLower = new Set<string>()
  if (spec.primary) {
    // command-line files (appended last so they are the rightmost/frontmost tabs)
    for (const p of coldStartFiles) {
      argvLower.add(p.toLowerCase())
      if (!paths.some((s) => s.toLowerCase() === p.toLowerCase())) paths.push(p)
    }
    // autosaved files whose window is gone from the session restore into the primary
    for (const { entry } of byPath.values()) {
      const p = entry.path!
      if (plannedPaths.has(p.toLowerCase())) continue
      if (!paths.some((s) => s.toLowerCase() === p.toLowerCase())) paths.push(p)
    }
  }

  const lastArgv = spec.primary ? coldStartFiles[coldStartFiles.length - 1]?.toLowerCase() : undefined
  const activeLower = lastArgv ?? spec.activePath?.toLowerCase() ?? null
  if (spec.primary) coldStartFiles = []

  for (const path of paths) {
    try {
      // command-line files bypass the too-large/binary guards, as on cold start
      const result = await documentStore.openPath(
        windowId,
        path,
        argvLower.has(path.toLowerCase()) ? { force: true } : undefined,
      )
      const autosave = byPath.get(path.toLowerCase())
      const saved = viewStates.get(path.toLowerCase())
      const viewState =
        saved?.selection !== undefined || saved?.scrollTop !== undefined
          ? {
              ...(saved.selection ? { selection: saved.selection } : {}),
              ...(saved.scrollTop !== undefined ? { scrollTop: saved.scrollTop } : {}),
            }
          : undefined
      // main keeps the record's copy in step, so a quit right after boot
      // re-persists the position even if the renderer never reports one
      if (viewState) documentStore.setViewState({ docId: result.meta.docId, ...viewState })
      items.push({
        meta: result.meta,
        text: result.text,
        autosaveText: autosave ? autosave.entry.text : null,
        active: path.toLowerCase() === activeLower,
        ...(viewState ? { viewState } : {}),
      })
      if (autosave) autosaveService.clear(autosave.docId)
    } catch {
      // file vanished or unreadable: drop it from the session silently
    }
  }

  // untitled autosaves become fresh untitled documents in the primary window
  if (spec.primary) {
    for (const { docId, entry } of autosaves) {
      if (entry.path !== null) continue
      const meta = documentStore.newUntitled(windowId)
      items.push({ meta, text: '', autosaveText: entry.text, active: false })
      autosaveService.clear(docId)
    }
  }

  // persist the just-restored state so a folder window's files survive a quit
  // right after boot (regardless of whether the sidebar or the docs opened first)
  syncSession()
  return items
}

// ---- quit (Swift: NSApp.terminate, which closes every document first) ----

/** the renderer aborted the in-flight close, so the quit sweep must stop */
let quitCanceled = false

/** settles the window the quit sweep is currently waiting on */
let quitWindowSettled: (() => void) | null = null

/**
 * Close one window through the normal `win:close-requested` round trip — the
 * renderer autosaves or runs its save prompts, then invokes `win:destroy` —
 * and resolve once it is really gone (or the user cancelled).
 */
function closeWindowForQuit(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    const settle = (): void => {
      if (settled) return
      settled = true
      win.removeListener('closed', settle)
      quitWindowSettled = null
      resolve()
    }
    quitWindowSettled = settle
    win.on('closed', settle)
    win.close()
  })
}

export function registerDocumentHandlers(argvFiles: string[] = []): void {
  coldStartFiles = argvFiles

  // window frames and chrome live in WindowManager; re-persist when they move
  windowManager.onSessionRelevantChange(syncSession)

  // When a window closes, forget its documents so the session stops listing it.
  // (Skipped while quitting: the cached session already reflects the windows open
  // at quit, and tearing them down one by one must not shrink it.)
  app.on('browser-window-created', (_event, win) => {
    win.on('closed', () => {
      documentStore.closeWindow(win.id)
      activeByWindow.delete(win.id)
      windowRestores.delete(win.id)
      if (windowManager.isQuitting) return
      const othersLive = BrowserWindow.getAllWindows().some(
        (other) => other.id !== win.id && !other.isDestroyed(),
      )
      if (othersLive) syncSession()
    })
  })

  ipcMain.handle(Invoke.docNew, (event, payload) => {
    const win = senderWindow(event)
    if (!win) return null
    // a launch placeholder is transient: the first real open takes it over
    const { transient } = (payload ?? {}) as DocNewRequest
    return documentStore.newUntitled(win.id, { transient: transient === true })
  })

  ipcMain.handle(Invoke.docDuplicate, (_event, payload) =>
    documentStore.duplicate((payload as { docId: string }).docId),
  )

  ipcMain.handle(Invoke.docRename, async (_event, payload) => {
    const { docId, newName } = payload as { docId: string; newName: string }
    const result = await documentStore.rename(docId, typeof newName === 'string' ? newName : '')
    if (result.ok) syncSession()
    return result
  })

  ipcMain.handle(Invoke.docMove, async (_event, payload) => {
    const result = await documentStore.move((payload as { docId: string }).docId)
    if (result.ok) syncSession()
    return result
  })

  ipcMain.handle(Invoke.docSetViewState, (_event, payload) => {
    documentStore.setViewState(payload as DocViewState)
    // Fold the new caret/scroll into the session snapshot right away. Closing
    // the LAST window with the traffic light goes window-all-closed →
    // app.quit → before-quit, which flushes the snapshot without rebuilding
    // it, so a position that never reached the snapshot is simply lost. This
    // is cheap: setWindows skips unchanged snapshots and debounces the write.
    syncSession()
  })

  /**
   * Tear a tab out into a window of its own: the source window lets the
   * document go (its file is untouched), and the new window reopens it from
   * the pending hand-off, carrying any unsaved edits along.
   */
  ipcMain.handle(Invoke.docDetachToWindow, (_event, payload) => {
    const { path, docId, text, dirty } = (payload ?? {}) as DocDetachRequest
    if (typeof path !== 'string' || path.length === 0) {
      // an untitled buffer has no file to reopen from: keep it where it is
      windowManager.createDocumentWindow()
      return
    }
    if (docId) {
      documentStore.release(docId)
      forgetDocument(docId)
      autosaveService.clear(docId)
    }
    windowManager.createDocumentWindowWithFiles([
      { path, ...(text !== undefined ? { restoreText: text } : {}), ...(dirty ? { dirty: true } : {}) },
    ])
    syncSession()
  })

  /**
   * Quit (Swift: `NSApp.terminate`, which closes every document first). Windows
   * close one at a time so at most one save prompt is ever on screen; with the
   * defaults (keep windows + autosave in place) none of them prompts at all.
   */
  ipcMain.handle(Invoke.appQuit, async (): Promise<boolean> => {
    quitCanceled = false
    // mark first: the per-window teardown must not shrink the saved session
    windowManager.markQuitting()
    syncSession()
    sessionStore.flush()

    for (const win of windowManager.getDocumentWindows()) {
      await closeWindowForQuit(win)
      if (quitCanceled) break
    }

    if (quitCanceled) {
      windowManager.clearQuitting()
      return false
    }
    windowManager.destroyPanels()
    app.quit()
    return true
  })

  // the renderer cancelled a save prompt: abort the quit sweep where it stands
  ipcMain.handle(Invoke.winCloseCanceled, () => {
    quitCanceled = true
    quitWindowSettled?.()
  })

  // File > Open (read-only) from a folder window spawns a new document window;
  // the renderer pulls this flag on boot to apply window-scoped Prevent Editing.
  ipcMain.handle(Invoke.winPendingOpenReadOnly, (event): boolean => {
    const win = senderWindow(event)
    return win ? windowManager.takePendingOpenReadOnly(win.id) : false
  })

  ipcMain.handle(Invoke.sessionPending, async (event): Promise<SessionRestoreItem[]> => {
    const win = senderWindow(event)
    if (!win) return []
    const spec = windowRestores.get(win.id)
    if (!spec) return []
    windowRestores.delete(win.id)
    return buildRestoreItems(win.id, spec)
  })

  // Covert backups are written unconditionally, as upstream autosaves elsewhere
  // whatever `enablesAutosaveInPlace` says — that setting only decides whether
  // the user's own file is rewritten, never whether a crash loses their work.
  ipcMain.handle(Invoke.docAutosave, (_event, payload) => {
    const { docId, text } = payload as { docId: string; text: string }
    const meta = documentStore.metaFor(docId)
    if (!meta) return
    // the freshest buffer main has: the close prompt scans it for characters
    // this document's encoding cannot hold
    latestText.set(docId, text)
    const entry: AutosaveEntry = {
      path: meta.path,
      displayName: meta.displayName,
      encoding: meta.encoding,
      lineEnding: meta.lineEnding,
      syntaxName: meta.syntaxName,
      text,
      savedAt: Date.now(),
    }
    autosaveService.record(docId, entry)
  })

  /**
   * File > Open: show the panel, then let the open pipeline place the files.
   * The chosen documents reach the renderer through `doc:open-in-window`
   * (which also carries the Prevent Editing flag), so nothing comes back here.
   */
  ipcMain.handle(Invoke.docOpenDialog, async (event, payload): Promise<DocumentOpenResult[]> => {
    const win = senderWindow(event)
    if (!win) return []
    const options = (payload ?? {}) as DocOpenDialogOptions
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: openDialogProperties(options),
      filters: OPEN_FILTERS,
    })
    if (canceled || filePaths.length === 0) return []
    await openPathsPerPreference(win, filePaths, { readOnly: options.readOnly })
    return []
  })

  // File > Open from a folder window: the same panel, but the files always land
  // in a fresh document window so the folder window stays dedicated to its
  // folder (upstream's File > Open always spawns a standalone window).
  ipcMain.handle(Invoke.docOpenDialogNewWindow, async (event, payload): Promise<void> => {
    const win = senderWindow(event)
    if (!win) return
    const options = (payload ?? {}) as DocOpenDialogOptions
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: openDialogProperties(options),
      filters: OPEN_FILTERS,
    })
    if (canceled || filePaths.length === 0) return
    await openPathsPerPreference(win, filePaths, { mode: 'window', readOnly: options.readOnly })
  })

  // Open Recent (and any other in-window route that hands main bare paths):
  // the destination is the pipeline's to choose, so a recent file claims the
  // boot window's untitled placeholder and honours `windowTabbing` just like
  // File ▸ Open, the CLI and a second instance do.
  ipcMain.handle(Invoke.docOpenPaths, async (event, payload): Promise<void> => {
    const { paths } = payload as { paths?: unknown }
    const files = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
    if (files.length === 0) return
    await openPathsPerPreference(senderWindow(event), files)
  })

  ipcMain.handle(Invoke.docOpenNewWindow, async (event, payload): Promise<void> => {
    const { paths } = payload as { paths?: unknown }
    const files = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
    if (files.length === 0) return
    await openPathsPerPreference(senderWindow(event), files, { mode: 'window' })
  })

  ipcMain.handle(Invoke.docOpenPath, async (event, payload): Promise<DocumentOpenResult | null> => {
    const win = senderWindow(event)
    if (!win) return null
    const { path, folderRoot } = payload as { path: string; folderRoot?: string | null }
    const session = folderSessions.get(win.id)
    const ownsFolder =
      folderRoot !== null &&
      folderRoot !== undefined &&
      session !== null &&
      session.root.toLowerCase() === folderRoot.toLowerCase()
    const result = await openGuarded(win, path, ownsFolder ? { folderRoot } : undefined)
    syncSession()
    return result
  })

  ipcMain.handle(Invoke.docDocumentsAtPath, (event, payload): string[] => {
    const win = senderWindow(event)
    if (!win) return []
    const { path } = payload as { path: string }
    return documentStore.documentIdsAtPath(win.id, path)
  })

  ipcMain.handle(Invoke.docSave, async (event, payload) => {
    const request = payload as DocumentSaveRequest
    latestText.set(request.docId, request.text)
    // upstream refuses the write and offers Review/Cancel when the encoding
    // cannot hold every character (Swift: DocumentSavingError.lossyEncoding)
    if (!(await confirmLossySave(senderWindow(event), request))) {
      return { ok: false, canceled: true }
    }
    const result = await documentStore.save(request)
    if (result.ok) {
      autosaveService.clear(request.docId)
      syncSession()
    }
    return result
  })

  ipcMain.handle(Invoke.docClose, (_event, payload) => {
    const { docId } = payload as { docId: string }
    documentStore.close(docId)
    forgetDocument(docId)
    autosaveService.clear(docId)
    cliServer.notifyDocClosed(docId)
    syncSession()
  })

  ipcMain.handle(Invoke.docSetDirty, (_event, payload) => {
    const { docId, dirty } = payload as { docId: string; dirty: boolean }
    documentStore.setDirty(docId, dirty)
  })

  ipcMain.handle(Invoke.docSetActive, (event, payload): string[] => {
    const docId = (payload as { docId: string | null }).docId
    const win = senderWindow(event)
    if (!win) return []
    activeByWindow.set(win.id, docId)
    const released = documentStore.releaseCleanFolderDocuments(win.id, docId)
    for (const id of released) {
      forgetDocument(id)
      autosaveService.clear(id)
      cliServer.notifyDocClosed(id)
    }
    syncSession()
    return released
  })

  ipcMain.handle(Invoke.docSetLineEnding, (_event, payload) => {
    const { docId, lineEnding } = payload as { docId: string; lineEnding: LineEnding }
    if (LINE_ENDINGS.has(lineEnding)) documentStore.setLineEnding(docId, lineEnding)
  })

  ipcMain.handle(Invoke.docRevert, (_event, payload) => {
    const { docId } = payload as { docId: string }
    autosaveService.clear(docId)
    return documentStore.revert(docId)
  })

  // external-change "Update": re-read from disk (same as revert, no confirmation)
  ipcMain.handle(Invoke.docReloadFromDisk, (_event, payload) =>
    documentStore.revert((payload as { docId: string }).docId),
  )

  // Warnings inspector: open/save-time inconsistent line endings + incompatible chars
  ipcMain.handle(Invoke.docWarnings, (_event, payload) =>
    documentStore.getWarnings((payload as { docId: string }).docId),
  )

  // live incompatible-character scan of the current buffer against a target encoding
  ipcMain.handle(Invoke.encodingLossyCheck, (_event, payload) => {
    const { text, encoding } = payload as EncodingLossyCheckRequest
    return documentStore.incompatibleCharacters(text, encoding)
  })

  ipcMain.handle(Invoke.docRecents, (): string[] => recentFiles.list())

  ipcMain.handle(Invoke.docClearRecents, () => {
    recentFiles.clear()
    app.clearRecentDocuments()
  })

  ipcMain.handle(Invoke.docShowInExplorer, (_event, payload) => {
    const meta = documentStore.getMeta((payload as { docId: string }).docId)
    if (meta?.path) shell.showItemInFolder(meta.path)
  })

  ipcMain.handle(Invoke.docCopyPath, (_event, payload) => {
    const meta = documentStore.getMeta((payload as { docId: string }).docId)
    if (meta?.path) clipboard.writeText(meta.path)
  })

  /**
   * The unsaved-changes prompt (Swift: `Document.canClose(withDelegate:…)`).
   * Buttons follow AppKit's order — Save, Don't Save, Cancel — so index 0 is
   * always "save", 1 always "discard", 2 always "cancel", in both variants.
   *
   * The lossy-encoding variant is upstream's own alert rather than AppKit's:
   * the message gains a second line naming the encoding, the detail spells out
   * what saving would drop, and the affirmative button becomes "Save Available
   * Text" (`DocumentClosingAlert.lossyEncoding.*`).
   */
  ipcMain.handle(Invoke.docConfirmClose, async (event, payload): Promise<CloseConfirmation> => {
    const { docId, displayName, text } = payload as {
      docId: string
      displayName: string
      /** the live buffer, when the caller has it; otherwise the last autosave */
      text?: string
    }
    const meta = documentStore.getMeta(docId)
    const buffer = typeof text === 'string' ? text : latestText.get(docId)
    const lossy =
      meta !== null && !lossySavingAllowed.has(docId) && savingWouldBeLossy(docId, buffer)

    const options = {
      type: 'warning' as const,
      ...closeAlertContent(displayName, lossy && meta ? encodingLabel(meta.encoding) : null),
      noLink: true,
    }
    const win = senderWindow(event)
    const { response } =
      win && !win.isDestroyed()
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options)
    // upstream's first button sets allowsLossySaving, so the save that follows
    // this prompt does not raise the save-time alert a second time
    if (response === 0 && lossy) lossySavingAllowed.add(docId)
    return closeConfirmationForResponse(response)
  })
}
