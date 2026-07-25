import { Invoke, Push } from '@shared/ipc/channels'
import type {
  DocMoveResult,
  DocNewRequest,
  DocOpenDialogOptions,
  DocOpenInWindowPayload,
  DocRenameResult,
  DocViewState,
  PendingOpenEntry,
  WindowState,
} from '@shared/ipc/channels'
import type { DocumentMeta, DocumentOpenResult, DocumentSaveResult, LineEnding } from '@shared/documents/types'
import { BASIC_LINE_ENDINGS, LINE_ENDING_DESCRIPTIONS } from '@shared/documents/types'
import { resolveTabbing, type TabbingMode } from '@shared/documents/tabbing'

/** all six line endings, in menu order; the last three only show while Alt is held */
const ALL_LINE_ENDINGS: LineEnding[] = ['lf', 'cr', 'crlf', 'nel', 'ls', 'ps']
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { registerDynamicMenu } from '@renderer/commands/resolveMenu'
import { cotInvoke } from '@renderer/app/useWindowState'
import { activeMeta, activeSession, getSession, isDocDirty, useDocStore } from '@renderer/app/stores/docStore'
import { useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { useFolderHistory } from '@renderer/app/stores/folderHistoryStore'
import { useUiStore } from '@renderer/app/stores/uiStore'
import { useSyntaxThemeStore } from '@renderer/app/stores/syntaxThemeStore'
import { goToLine } from '@renderer/find/findController'
import { focusPaneView, focusedKey, paneIdFor } from '@renderer/editor/splitStore'
import { showOpenOptionsDialog } from '@renderer/panels/OpenOptionsDialog'
import { showRenameDialog } from '@renderer/panels/RenameDialog'
import { showVersionBrowser } from '@renderer/panels/VersionBrowserPanel'
import { autosaveAllDirty } from '@renderer/app/autosave'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'

/** Phase 2: document lifecycle commands, line-ending menu, recents, safe close. */

type CloseChoice = 'save' | 'cancel' | 'discard'

/**
 * Create an untitled document in this window. `transient` marks it as the
 * placeholder a real open replaces silently (upstream: transient document) and
 * is set only for the boot fallback — never for a user-initiated New.
 */
export async function newUntitledDocument(request?: DocNewRequest): Promise<void> {
  const meta = (await cotInvoke(Invoke.docNew, request)) as DocumentMeta
  useDocStore.getState().addDocument(meta, '')
}

/** the empty document a window falls back to on boot (replaceable by a real open) */
export function newTransientUntitledDocument(): Promise<void> {
  return newUntitledDocument({ transient: true })
}

/** true when this window browses a folder (upstream: a DirectoryDocument window) */
function inFolderWindow(): boolean {
  return useFileBrowserStore.getState().root !== null
}

/**
 * Show the native open panel with the accessory options chosen in
 * OpenOptionsDialog. `showHiddenFiles` reveals dotfiles in the panel;
 * `readOnly` opens the chosen document(s) with editing prevented (window-scoped
 * Prevent Editing, the same state Format > Prevent Editing toggles).
 */
export async function openViaDialogWithOptions(options: DocOpenDialogOptions): Promise<void> {
  // A folder window stays dedicated to its folder: File > Open there spawns a
  // separate document window (upstream never routes File > Open into a folder).
  if (inFolderWindow()) {
    await cotInvoke(Invoke.docOpenDialogNewWindow, options)
    return
  }
  const results = (await cotInvoke(Invoke.docOpenDialog, options)) as DocumentOpenResult[]
  for (const result of results) {
    addOrActivateDocument(result)
  }
  if (options.readOnly && results.length > 0) useUiStore.getState().setPreventEditing(true)
}

/**
 * Open Recent / other file-open menu paths.
 *
 * A folder window stays dedicated to its folder, so the file opens in a
 * separate document window (upstream never routes an open into a
 * DirectoryDocument). Everywhere else it goes through the shared open pipeline
 * — the same route as File ▸ Open, the CLI and a second instance — so it
 * consults `windowTabbing` and takes over an untouched untitled placeholder
 * instead of piling up beside it. The opened documents come back as
 * `doc:open-in-window` pushes, so nothing is returned here.
 */
function openFileFromMenu(path: string): void {
  if (inFolderWindow()) void cotInvoke(Invoke.docOpenNewWindow, { paths: [path] })
  else void cotInvoke(Invoke.docOpenPaths, { paths: [path] })
}

/**
 * This window's live full-screen state, mirrored from Push.winStateChanged.
 * `resolveTabbing` needs the frontmost window's state at the moment a command
 * runs; a command always runs in the window that has focus, so this window's
 * own state is the frontmost one.
 */
let windowIsFullscreen = false

/**
 * Where File ▸ New puts the new document (upstream: `DocumentController`
 * honours `NSWindow.userTabbingPreference`, whose macOS factory default opens a
 * window unless the frontmost one is full screen).
 *
 * A folder window is single-child, so New there always spawns a separate
 * document window regardless of the preference.
 */
export function newDocumentTarget(
  tabbingPreference: number,
  frontmostFullscreen: boolean,
  folderWindow: boolean,
): TabbingMode {
  if (folderWindow) return 'window'
  return resolveTabbing(tabbingPreference, frontmostFullscreen)
}

/** File ▸ New: a tab or a window, per the window-tabbing preference. */
export function newDocumentInProperWindow(): void {
  const target = newDocumentTarget(
    useSettingsStore.getState().settings.windowTabbing,
    windowIsFullscreen,
    inFolderWindow(),
  )
  if (target === 'window') void cotInvoke(Invoke.winNew)
  else void newUntitledDocument()
}

/** File ▸ New Tab and the tab bar's "+": always a tab of this window. */
export function newTabDocument(): void {
  void newUntitledDocument()
}

/**
 * Normalize what `win:pending-open-paths` hands over: `PendingOpenEntry`
 * records today, bare path strings in older hand-offs. Pure, so the mapping is
 * unit-tested without a bridge.
 */
export function pendingOpenEntries(raw: unknown): PendingOpenEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: PendingOpenEntry[] = []
  for (const item of raw) {
    // legacy hand-offs were bare path strings
    if (typeof item === 'string') {
      if (item.length > 0) entries.push({ path: item })
      continue
    }
    if (typeof item !== 'object' || item === null) continue
    const entry = item as Partial<PendingOpenEntry>
    if (typeof entry.path !== 'string' || entry.path.length === 0) continue
    entries.push({
      path: entry.path,
      ...(typeof entry.restoreText === 'string' ? { restoreText: entry.restoreText } : {}),
      ...(entry.dirty ? { dirty: true } : {}),
      ...(entry.readOnly ? { readOnly: true } : {}),
    })
  }
  return entries
}

/**
 * Open the files a freshly created document window was asked to open — the
 * new-window half of File > Open / Open Recent from a folder window, of the
 * "open in a window" tabbing mode, of a torn-off tab and of every CLI /
 * second-instance open that lands in a fresh window. Each entry may carry a
 * buffer (`restoreText`, dirty or not) and a read-only request. Pulled once on
 * boot; returns whether any file was requested so the caller can skip the
 * empty-untitled fallback.
 */
export async function restorePendingOpenFiles(): Promise<boolean> {
  const entries = pendingOpenEntries(await cotInvoke(Invoke.winPendingOpenPaths))
  if (entries.length === 0) return false
  let readOnly = false
  for (const entry of entries) {
    if (entry.readOnly) readOnly = true
    const result = (await cotInvoke(Invoke.docOpenPath, {
      path: entry.path,
    })) as DocumentOpenResult | null
    if (!result) continue
    if (entry.restoreText === undefined) {
      addOrActivateDocument(result)
      continue
    }
    if (!entry.dirty) {
      // a clean carried buffer (piped stdin) simply *is* the document's text,
      // exactly as the doc:open-in-window push treats restoreText
      addOrActivateDocument({ ...result, text: entry.restoreText })
      continue
    }
    // unsaved edits carried from another window (Open in New Window, a torn-off
    // tab): open the file, then edit the buffer in so it reads as unsaved work
    if (addOrActivateDocument(result)) {
      getSession(result.meta.docId)?.replaceAll(entry.restoreText)
    }
  }
  // File > Open (read-only) from a folder window threads the readOnly flag
  // through the pending handoff: apply window-scoped Prevent Editing once opened.
  if (!readOnly) readOnly = (await cotInvoke(Invoke.winPendingOpenReadOnly)) as boolean
  if (readOnly) useUiStore.getState().setPreventEditing(true)
  return true
}

/**
 * Apply a CLI open's caret hint (`cot -l`/`-c`/`--goto`) to the freshly opened
 * document. The editor pane mounts asynchronously after the document becomes
 * active, so retry each animation frame until the pane is mounted and the caret
 * placement lands (or a later open supersedes this document).
 */
function applyOpenGoto(docId: string, line: number, column: number, attempts = 0): void {
  if (attempts > 90) return
  // a later CLI open made another document active: abandon this goto
  if (useDocStore.getState().activeDocId !== docId) return
  const mounted = focusPaneView(paneIdFor(docId, focusedKey(docId)))
  // goToLine acts on the focused view; it lands only once the pane is active
  const done = mounted && goToLine({ line, column, relative: false })
  if (!done) requestAnimationFrame(() => applyOpenGoto(docId, line, column, attempts + 1))
}

/** @returns whether the document was newly added (false: an open one was activated) */
function addOrActivateDocument(result: DocumentOpenResult): boolean {
  const store = useDocStore.getState()
  if (result.alreadyOpen || store.metas[result.meta.docId]) {
    store.setActive(result.meta.docId)
    return false
  }
  store.addDocument(result.meta, result.text)
  return true
}

export async function openPath(path: string, folderRoot?: string | null): Promise<void> {
  const result = (await cotInvoke(Invoke.docOpenPath, { path, folderRoot })) as DocumentOpenResult | null
  if (result) addOrActivateDocument(result)
}

// ---- folder-document history (CotEditor 7.1 toolbar back/forward) ----

/** Windows-style test: is `path` the folder root itself or a descendant of it? */
function isUnderRoot(path: string, root: string): boolean {
  const norm = (p: string) => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  const np = norm(path)
  const nr = norm(root)
  return np === nr || np.startsWith(`${nr}\\`)
}

/** record the frontmost folder-child so the toolbar back/forward can revisit it */
function recordFolderHistory(activeDocId: string | null): void {
  const root = useFileBrowserStore.getState().root
  if (root === null || activeDocId === null) return
  const path = useDocStore.getState().metas[activeDocId]?.path ?? null
  if (path !== null && isUnderRoot(path, root)) useFolderHistory.getState().record(path)
}

export function folderHistoryBack(): void {
  const root = useFileBrowserStore.getState().root
  const path = useFolderHistory.getState().back()
  if (root !== null && path !== null) void openPath(path, root)
}

export function folderHistoryForward(): void {
  const root = useFileBrowserStore.getState().root
  const path = useFolderHistory.getState().forward()
  if (root !== null && path !== null) void openPath(path, root)
}

/** @returns false when the user canceled (Save As dialog) or saving failed */
async function saveDocument(docId: string, pickNewPath = false): Promise<boolean> {
  const session = getSession(docId)
  if (!session) return false
  const result = (await cotInvoke(Invoke.docSave, {
    docId,
    text: session.getText(),
    pickNewPath,
  })) as DocumentSaveResult
  if (!result.ok || !result.meta) return false
  session.markSaved()
  useDocStore.getState().updateMeta(result.meta)
  useDocStore.getState().markMetaDirty(docId, false)
  return true
}

/** @returns false when closing was canceled */
export async function closeDocument(docId: string): Promise<boolean> {
  const store = useDocStore.getState()
  const meta = store.metas[docId]
  if (!meta) return true
  if (isDocDirty(docId)) {
    const choice = (await cotInvoke(Invoke.docConfirmClose, {
      docId,
      displayName: meta.displayName,
    })) as CloseChoice
    if (choice === 'cancel') return false
    if (choice === 'save' && !(await saveDocument(docId))) return false
  }
  void cotInvoke(Invoke.docClose, { docId })
  store.removeDocument(docId)
  return true
}

async function closeActiveOrWindow(): Promise<void> {
  const { activeDocId, docIds } = useDocStore.getState()
  if (activeDocId === null) {
    void cotInvoke(Invoke.winClose)
    return
  }
  const closed = await closeDocument(activeDocId)
  if (closed && docIds.length <= 1) void cotInvoke(Invoke.winDestroy)
}

async function revertActive(): Promise<void> {
  const meta = activeMeta()
  const session = activeSession()
  if (!meta || !session || meta.path === null) return
  if (isDocDirty(meta.docId)) {
    const choice = (await cotInvoke(Invoke.docConfirmClose, {
      docId: meta.docId,
      displayName: meta.displayName,
    })) as CloseChoice
    if (choice !== 'discard') return
  }
  const result = (await cotInvoke(Invoke.docRevert, { docId: meta.docId })) as DocumentOpenResult
  session.replaceAll(result.text)
  session.markSaved()
  useDocStore.getState().updateMeta(result.meta)
  useDocStore.getState().markMetaDirty(meta.docId, false)
}

// ---- File-menu document operations (upstream NSDocument: duplicate/rename/move) ----

/**
 * File ▸ Duplicate. Main creates the copy; the new document takes over this
 * window's *current* text (upstream duplicates the unsaved state) and opens
 * unsaved, so nothing is written until the user saves it.
 */
async function duplicateActive(): Promise<void> {
  const meta = activeMeta()
  if (!meta) return
  const text = getSession(meta.docId)?.getText() ?? ''
  const duplicate = (await cotInvoke(Invoke.docDuplicate, {
    docId: meta.docId,
  })) as DocumentMeta | null
  if (!duplicate) return
  const store = useDocStore.getState()
  // add empty, then edit in the text so the copy reads as unsaved work
  store.addDocument(duplicate, '')
  if (text.length > 0) getSession(duplicate.docId)?.replaceAll(text)
  store.markMetaDirty(duplicate.docId, true)
}

/**
 * File ▸ Rename…. Main enforces the file-system rules and reports a failure
 * message, which the dialog shows inline. On success the document's syntax is
 * re-resolved from the new name (upstream re-runs syntax detection when the
 * file URL changes).
 */
function renameActive(): void {
  const meta = activeMeta()
  if (!meta || meta.path === null) return
  const docId = meta.docId
  showRenameDialog({
    currentName: meta.displayName,
    submit: async (newName) => {
      const result = (await cotInvoke(Invoke.docRename, { docId, newName })) as DocRenameResult
      if (!result.ok) return result.reason
      const store = useDocStore.getState()
      const latest = store.metas[docId]
      if (latest) store.updateMeta({ ...latest, path: result.path, displayName: newName })
      await reresolveSyntax(docId, newName)
      return null
    },
  })
}

/** re-run the name-keyed syntax resolution after a rename/move */
async function reresolveSyntax(docId: string, filename: string): Promise<void> {
  const firstLine = getSession(docId)?.doc.line(1).text ?? ''
  const name = await useSyntaxThemeStore.getState().resolveSyntaxForDocument(filename, firstLine)
  useSyntaxThemeStore.getState().setDocumentSyntax(docId, name)
}

/** File ▸ Move To…: main runs the directory picker and moves the file. */
async function moveActive(): Promise<void> {
  const meta = activeMeta()
  if (!meta || meta.path === null) return
  const result = (await cotInvoke(Invoke.docMove, { docId: meta.docId })) as DocMoveResult
  if (!result.ok || result.path === undefined) return
  const store = useDocStore.getState()
  const latest = store.metas[meta.docId]
  if (latest) store.updateMeta({ ...latest, path: result.path })
}

// ---- view state (caret/scroll) push, for session restore ----

const VIEW_STATE_DEBOUNCE_MS = 1000
/** docId -> latest unsent view state */
const pendingViewState = new Map<string, DocViewState>()
let viewStateTimer: number | null = null

/**
 * Remember a document's caret/scroll position for the next launch
 * (Swift: `Document.restorableState`). Calls coalesce per document and are
 * flushed a second after the last one, so scrolling never floods the IPC.
 *
 * Editor panes call this; nothing here listens to the editor itself.
 */
export function pushViewState(docId: string, state: Omit<DocViewState, 'docId'>): void {
  pendingViewState.set(docId, { ...pendingViewState.get(docId), ...state, docId })
  if (viewStateTimer !== null) return
  viewStateTimer = window.setTimeout(() => {
    viewStateTimer = null
    flushViewState()
  }, VIEW_STATE_DEBOUNCE_MS)
}

/** send every pending view state now (window close, quit) */
export function flushViewState(): void {
  if (viewStateTimer !== null) {
    window.clearTimeout(viewStateTimer)
    viewStateTimer = null
  }
  for (const state of pendingViewState.values()) void cotInvoke(Invoke.docSetViewState, state)
  pendingViewState.clear()
}

/**
 * Window close (traffic light, Alt+F4). With autosave-in-place and
 * keep-windows on (the defaults, matching macOS behavior), quitting never
 * prompts: dirty buffers are autosaved and restored on the next launch.
 * Otherwise every dirty document is resolved with a save prompt first.
 */
async function handleWindowCloseRequest(): Promise<void> {
  flushViewState()
  const settings = useSettingsStore.getState().settings
  if (settings.quitAlwaysKeepsWindows && settings.enablesAutosaveInPlace) {
    await autosaveAllDirty()
    void cotInvoke(Invoke.winDestroy)
    return
  }
  const { docIds } = useDocStore.getState()
  for (const docId of [...docIds]) {
    useDocStore.getState().setActive(docId)
    if (!(await closeDocument(docId))) {
      // the user backed out of a save prompt: main must abort the quit loop too
      void cotInvoke(Invoke.winCloseCanceled)
      return
    }
  }
  void cotInvoke(Invoke.winDestroy)
}

function setLineEnding(lineEnding: LineEnding): void {
  const meta = activeMeta()
  if (!meta || meta.lineEnding === lineEnding) return
  void cotInvoke(Invoke.docSetLineEnding, { docId: meta.docId, lineEnding })
  useDocStore.getState().updateMeta({ ...meta, lineEnding })
  useDocStore.getState().markMetaDirty(meta.docId, true)
}

export function registerDocumentCommands(): () => void {
  const bridge = (window as unknown as {
    cot: { on: (ch: string, cb: (p: unknown) => void) => () => void }
  }).cot

  // File-menu shape follows the autosave setting, read live on every menu open
  // (upstream: NSDocument hides Save As / Revert to Saved when autosaving in
  // place, and hides Duplicate / Rename / Move To / Revert To when not).
  const autosaves = (): boolean => useSettingsStore.getState().settings.enablesAutosaveInPlace
  const hasSavedFile = (): boolean => activeMeta()?.path != null

  const disposeCommands = registerCommands({
    [Cmd.file.new]: { run: () => newDocumentInProperWindow() },
    [Cmd.file.newTab]: {
      run: () => newTabDocument(),
      // a folder window shows one child at a time: it has no tabs
      isEnabled: () => !inFolderWindow(),
    },
    [Cmd.file.open]: { run: () => showOpenOptionsDialog() },
    [Cmd.file.save]: {
      run: () => {
        const meta = activeMeta()
        if (meta) void saveDocument(meta.docId)
      },
      isEnabled: () => activeMeta() !== null,
    },
    [Cmd.file.saveAs]: {
      // Ctrl+Shift+S keeps this id (accelerator uniqueness) but does what the
      // menu would: Duplicate while autosaving in place, Save As otherwise
      run: () => {
        const meta = activeMeta()
        if (!meta) return
        if (autosaves()) void duplicateActive()
        else void saveDocument(meta.docId, true)
      },
      isEnabled: () => activeMeta() !== null,
      isVisible: () => !autosaves(),
    },
    [Cmd.file.duplicate]: {
      run: () => void duplicateActive(),
      isEnabled: () => activeMeta() !== null,
      isVisible: autosaves,
    },
    [Cmd.file.rename]: {
      run: () => renameActive(),
      isEnabled: hasSavedFile,
      isVisible: autosaves,
    },
    [Cmd.file.moveTo]: {
      run: () => void moveActive(),
      isEnabled: hasSavedFile,
      isVisible: autosaves,
    },
    [Cmd.file.browseVersions]: {
      run: () => showVersionBrowser(),
      isEnabled: hasSavedFile,
      isVisible: autosaves,
    },
    [Cmd.file.close]: { run: () => void closeActiveOrWindow() },
    [Cmd.file.revert]: {
      run: () => void revertActive(),
      isEnabled: hasSavedFile,
      // the flat item is the no-autosave form
      isVisible: () => !autosaves(),
    },
    [Cmd.file.revertToSaved]: {
      run: () => void revertActive(),
      isEnabled: hasSavedFile,
      // the Revert To ▸ child is the autosave form
      isVisible: autosaves,
    },
    [Cmd.file.showInExplorer]: {
      run: () => {
        const meta = activeMeta()
        if (meta) void cotInvoke(Invoke.docShowInExplorer, { docId: meta.docId })
      },
      isEnabled: () => activeMeta()?.path != null,
    },
    [Cmd.file.copyPath]: {
      run: () => {
        const meta = activeMeta()
        if (meta) void cotInvoke(Invoke.docCopyPath, { docId: meta.docId })
      },
      isEnabled: () => activeMeta()?.path != null,
    },
    [Cmd.edit.undo]: {
      run: () => activeSession()?.undo(),
      isEnabled: () => activeSession()?.canUndo ?? false,
    },
    [Cmd.edit.redo]: {
      run: () => activeSession()?.redo(),
      isEnabled: () => activeSession()?.canRedo ?? false,
    },
  })

  // upstream reveals the legacy Unicode line endings only while Option is held
  let altHeld = false
  const onKeyChange = (event: KeyboardEvent) => {
    altHeld = event.altKey
  }
  window.addEventListener('keydown', onKeyChange, true)
  window.addEventListener('keyup', onKeyChange, true)

  const disposeLineEndings = registerDynamicMenu('lineEndings', (): ResolvedMenuEntry[] => {
    const current = activeMeta()?.lineEnding
    // an exotic current ending stays visible even without Alt (matches upstream)
    const listed = ALL_LINE_ENDINGS.filter(
      (le) => altHeld || le === current || (BASIC_LINE_ENDINGS as LineEnding[]).includes(le),
    )
    return listed.map((le) => ({
      kind: 'item',
      id: `lineEnding:${le}`,
      title: LINE_ENDING_DESCRIPTIONS[le],
      enabled: activeMeta() !== null,
      state: current === le ? 'on' : 'off',
      onSelect: () => setLineEnding(le),
    }))
  })

  const disposeRecents = registerDynamicMenu('recentDocuments', (): ResolvedMenuEntry[] => [
    // resolved synchronously from the last fetch; refreshed on every menu open
    ...recentPathsCache.map(
      (path): ResolvedMenuEntry => ({
        kind: 'item',
        id: `recent:${path}`,
        title: path.split(/[\\/]/).pop() ?? path,
        enabled: true,
        onSelect: () => openFileFromMenu(path),
      }),
    ),
    ...(recentPathsCache.length > 0 ? [{ kind: 'separator' } as const] : []),
    {
      kind: 'item',
      id: 'recent:clear',
      title: 'Clear Menu',
      enabled: recentPathsCache.length > 0,
      onSelect: () => {
        recentPathsCache = []
        void cotInvoke(Invoke.docClearRecents)
      },
    },
  ])

  // keep the recents cache warm; menus resolve synchronously
  let recentPathsCache: string[] = []
  const refreshRecents = () => {
    void cotInvoke(Invoke.docRecents).then((paths) => {
      recentPathsCache = paths as string[]
    })
  }
  refreshRecents()
  const recentsTimer = window.setInterval(refreshRecents, 5000)

  // mirror the frontmost tab to main so the session can restore it next launch
  const unsubActive = useDocStore.subscribe((state, prev) => {
    if (state.activeDocId !== prev.activeDocId) {
      recordFolderHistory(state.activeDocId)
      void cotInvoke(Invoke.docSetActive, { docId: state.activeDocId }).then((released) => {
        if (!Array.isArray(released)) return
        for (const docId of released) useDocStore.getState().removeDocument(docId as string)
      })
    }
  })

  const unsubMeta = bridge.on(Push.docMetaChanged, (payload) => {
    useDocStore.getState().updateMeta(payload as DocumentMeta)
  })
  const unsubOpen = bridge.on(Push.docOpenInWindow, (payload) => {
    const hints = payload as DocumentOpenResult & DocOpenInWindowPayload
    // piped stdin (cot) rides along as restoreText: use it as the new document's buffer
    const result: DocumentOpenResult =
      typeof hints.restoreText === 'string' ? { ...hints, text: hints.restoreText } : hints
    addOrActivateDocument(result)
    // cot --readonly forwards readOnly here: apply window-scoped Prevent Editing
    if (hints.readOnly) useUiStore.getState().setPreventEditing(true)
    // cot -s/--syntax: assign the syntax to the opened document
    if (typeof hints.syntax === 'string') {
      useSyntaxThemeStore.getState().setDocumentSyntax(result.meta.docId, hints.syntax)
    }
    // cot -l/-c/--goto: place the caret once the document's editor pane mounts
    if (hints.goto) applyOpenGoto(result.meta.docId, hints.goto.line, hints.goto.column)
  })
  const unsubActivate = bridge.on(Push.docActivate, (payload) => {
    const { docId } = payload as { docId: string }
    useDocStore.getState().setActive(docId)
  })
  const unsubClosed = bridge.on(Push.docClosed, (payload) => {
    const { docId } = payload as { docId: string }
    useDocStore.getState().removeDocument(docId)
  })
  const unsubClose = bridge.on(Push.winCloseRequested, () => {
    void handleWindowCloseRequest()
  })

  // keep the full-screen flag current so File > New resolves tabbing live
  void cotInvoke(Invoke.winGetState).then((state) => {
    if (state) windowIsFullscreen = (state as WindowState).fullscreen
  })
  const unsubWindowState = bridge.on(Push.winStateChanged, (payload) => {
    windowIsFullscreen = (payload as WindowState).fullscreen
  })

  return () => {
    disposeCommands()
    disposeLineEndings()
    disposeRecents()
    window.clearInterval(recentsTimer)
    window.removeEventListener('keydown', onKeyChange, true)
    window.removeEventListener('keyup', onKeyChange, true)
    unsubActive()
    unsubMeta()
    unsubOpen()
    unsubActivate()
    unsubClosed()
    unsubClose()
    unsubWindowState()
    flushViewState()
  }
}
