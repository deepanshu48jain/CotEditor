import { Invoke, Push } from '@shared/ipc/channels'
import type {
  DocDetachRequest,
  FolderDirChangedPayload,
  FolderOpenResult,
} from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { getSession, useDocStore } from '@renderer/app/stores/docStore'
import { pathKey } from '@renderer/shell/FileBrowser/previewModel'

/**
 * Open in New Window (Swift: `DirectoryDocument.openInWindow(at:)`).
 *
 * Upstream *detaches* the child: it drops it from the folder document's
 * `documents`, clears `currentDocument`, and hands it its own window
 * controllers. A PreviewDocument cannot own a window, so upstream closes it and
 * reopens the file as a normal document instead.
 *
 * The port mirrors that shape: any live buffer text and dirty flag travel with
 * the file so unsaved work survives the move, the folder window forgets the
 * path, and a previewed child simply reopens as a document in the new window.
 */
export async function detachToNewWindow(path: string): Promise<void> {
  const key = pathKey(path)
  const docState = useDocStore.getState()
  const docId =
    docState.docIds.find((id) => {
      const docPath = docState.metas[id]?.path
      return docPath != null && pathKey(docPath) === key
    }) ?? null

  const request: DocDetachRequest = { path }
  if (docId !== null) {
    request.docId = docId
    const session = getSession(docId)
    const dirty = (docState.contentDirty[docId] ?? false) || (docState.metaDirty[docId] ?? false)
    // only a dirty buffer needs carrying: a clean one is identical to the file
    if (session && dirty) {
      request.text = session.getText()
      request.dirty = true
    }
  }

  // no stale selection, preview or rename may survive the child leaving
  useFileBrowserStore.getState().releasePath(path)
  await cotInvoke(Invoke.docDetachToWindow, request)
  if (docId !== null) useDocStore.getState().removeDocument(docId)
}

/**
 * Open the folder this window was created to browse (folder windows only).
 * Called at boot after the command listeners are registered — main returns the
 * pending root once, and the sidebar opens through the same `folder:opened`
 * push as a fresh open. Plain document windows get null and do nothing.
 */
export async function restoreFolderSession(): Promise<boolean> {
  const root = (await cotInvoke(Invoke.folderSessionRoot)) as string | null
  if (root === null) return false
  await cotInvoke(Invoke.folderOpenPath, { path: root })
  return true
}

/**
 * File-browser sidebar commands (Swift: WindowContentViewController's sidebar
 * half). `Open Folder…` starts a browsing session; the sidebar toggles only
 * exist while one is active — like upstream, where the sidebar belongs to
 * folder documents. Folder Find is a sidebar mode, reached through View ▸
 * Sidebar ▸ Folder Find (and File Browser to come back) — upstream has no
 * Find-menu entry for it, and the sidebar itself carries no header buttons.
 */
export function registerFileBrowserCommands(): () => void {
  const bridge = (
    window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
  ).cot

  const store = () => useFileBrowserStore.getState()

  const disposeCommands = registerCommands({
    // Open Folder opens the folder in its own window (upstream opens a
    // DirectoryDocument window, leaving any existing window untouched); closing
    // that window closes the folder.
    [Cmd.file.openFolder]: {
      run: () =>
        void cotInvoke(Invoke.folderChooseDialog).then((path) => {
          if (typeof path === 'string') void cotInvoke(Invoke.folderNewWindow, { path })
        }),
    },
    [Cmd.view.toggleSidebar]: {
      run: () => store().toggleVisible(),
      isEnabled: () => store().root !== null,
      state: () => (store().root !== null && store().visible ? 'on' : 'off'),
    },
    [Cmd.view.showFileBrowser]: {
      run: () => {
        store().setVisible(true)
        store().setMode('files')
      },
      isEnabled: () => store().root !== null,
      state: () =>
        store().root !== null && store().visible && store().mode === 'files' ? 'on' : 'off',
    },
    [Cmd.view.showFolderFinder]: {
      run: () => {
        store().setVisible(true)
        store().setMode('find')
      },
      isEnabled: () => store().root !== null,
      state: () =>
        store().root !== null && store().visible && store().mode === 'find' ? 'on' : 'off',
    },
  })

  // the folder this window was created to browse, pushed once when it opens on boot
  const unsubOpened = bridge.on(Push.folderOpened, (payload) => {
    void store().openFolder(payload as FolderOpenResult)
  })

  // contents of a watched (expanded) directory changed on disk: re-read it
  const unsubChanged = bridge.on(Push.folderDirChanged, (payload) => {
    const { dir } = payload as FolderDirChangedPayload
    if (store().children[dir]) void store().loadDir(dir)
  })

  return () => {
    disposeCommands()
    unsubOpened()
    unsubChanged()
  }
}
