import { Invoke, Push } from '@shared/ipc/channels'
import type { DocOpenDialogOptions, DocOpenInWindowPayload } from '@shared/ipc/channels'
import type { DocumentMeta, DocumentOpenResult, DocumentSaveResult, LineEnding } from '@shared/documents/types'
import { BASIC_LINE_ENDINGS, LINE_ENDING_DESCRIPTIONS } from '@shared/documents/types'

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
import { autosaveAllDirty } from '@renderer/app/autosave'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'

/** Phase 2: document lifecycle commands, line-ending menu, recents, safe close. */

type CloseChoice = 'save' | 'cancel' | 'discard'

export async function newUntitledDocument(): Promise<void> {
  const meta = (await cotInvoke(Invoke.docNew)) as DocumentMeta
  useDocStore.getState().addDocument(meta, '')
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

/** Open Recent / other file-open menu paths: in a folder window, open in a
 * separate document window rather than as a tab beside the folder's children. */
function openFileFromMenu(path: string): void {
  if (inFolderWindow()) void cotInvoke(Invoke.docOpenNewWindow, { paths: [path] })
  else void openPath(path)
}

/** New / New Tab: in a folder window an untitled document belongs in its own
 * window (it is not a folder child), matching upstream's standalone New. */
export function newDocumentInProperWindow(): void {
  if (inFolderWindow()) void cotInvoke(Invoke.winNew)
  else void newUntitledDocument()
}

/**
 * Open the files a freshly created document window was asked to open (the
 * new-window half of File > Open / Open Recent from a folder window). Pulled
 * once on boot; returns whether any file was requested so the caller can skip
 * the empty-untitled fallback.
 */
export async function restorePendingOpenFiles(): Promise<boolean> {
  const paths = (await cotInvoke(Invoke.winPendingOpenPaths)) as string[]
  if (!Array.isArray(paths) || paths.length === 0) return false
  for (const path of paths) await openPath(path)
  // File > Open (read-only) from a folder window threads the readOnly flag
  // through the pending handoff: apply window-scoped Prevent Editing once opened.
  const readOnly = (await cotInvoke(Invoke.winPendingOpenReadOnly)) as boolean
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

function addOrActivateDocument(result: DocumentOpenResult): void {
  const store = useDocStore.getState()
  if (result.alreadyOpen || store.metas[result.meta.docId]) {
    store.setActive(result.meta.docId)
    return
  }
  store.addDocument(result.meta, result.text)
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

/**
 * Window close (traffic light, Alt+F4). With autosave-in-place and
 * keep-windows on (the defaults, matching macOS behavior), quitting never
 * prompts: dirty buffers are autosaved and restored on the next launch.
 * Otherwise every dirty document is resolved with a save prompt first.
 */
async function handleWindowCloseRequest(): Promise<void> {
  const settings = useSettingsStore.getState().settings
  if (settings.quitAlwaysKeepsWindows && settings.enablesAutosaveInPlace) {
    await autosaveAllDirty()
    void cotInvoke(Invoke.winDestroy)
    return
  }
  const { docIds } = useDocStore.getState()
  for (const docId of [...docIds]) {
    useDocStore.getState().setActive(docId)
    if (!(await closeDocument(docId))) return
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

  const disposeCommands = registerCommands({
    [Cmd.file.new]: { run: () => newDocumentInProperWindow() },
    [Cmd.file.newTab]: { run: () => newDocumentInProperWindow() },
    [Cmd.file.open]: { run: () => showOpenOptionsDialog() },
    [Cmd.file.save]: {
      run: () => {
        const meta = activeMeta()
        if (meta) void saveDocument(meta.docId)
      },
      isEnabled: () => activeMeta() !== null,
    },
    [Cmd.file.saveAs]: {
      run: () => {
        const meta = activeMeta()
        if (meta) void saveDocument(meta.docId, true)
      },
      isEnabled: () => activeMeta() !== null,
    },
    [Cmd.file.close]: { run: () => void closeActiveOrWindow() },
    [Cmd.file.revert]: {
      run: () => void revertActive(),
      isEnabled: () => activeMeta()?.path != null,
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
  }
}
