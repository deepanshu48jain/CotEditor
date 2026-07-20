import { Invoke, Push } from '@shared/ipc/channels'
import type { FolderDirChangedPayload, FolderOpenResult } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { closeDocument } from '@renderer/app/documentCommands'

/**
 * Reopens the last session's folder at launch (upstream restores folder
 * windows through "Reopen windows from last session"; the gating happens in
 * main). Call after the command listeners are registered — the sidebar opens
 * through the same `folder:opened` push as a fresh open.
 */
export async function restoreFolderSession(): Promise<void> {
  const root = (await cotInvoke(Invoke.folderSessionRoot)) as string | null
  if (root !== null) await cotInvoke(Invoke.folderOpenPath, { path: root })
}

/**
 * Switch this window's single browsing root to `path`. Upstream opens each
 * folder in its own window, so replacing the root here stands in for closing
 * the old folder window: the outgoing folder's open documents are closed first
 * (a cancelled save prompt aborts the switch), then the new root is adopted.
 * `folderChooseDialog` only picks the path so this teardown runs before the
 * session is torn down.
 */
async function openFolder(path: string): Promise<void> {
  const currentRoot = useFileBrowserStore.getState().root
  if (currentRoot !== null) {
    const docIds = (await cotInvoke(Invoke.docDocumentsAtPath, {
      path: currentRoot,
    })) as string[]
    for (const docId of docIds) {
      if (!(await closeDocument(docId))) return // user cancelled a save prompt
    }
  }
  await cotInvoke(Invoke.folderOpenPath, { path })
}

/**
 * File-browser sidebar commands (Swift: WindowContentViewController's sidebar
 * half). `Open Folder…` starts a browsing session; the sidebar toggles only
 * exist while one is active — like upstream, where the sidebar belongs to
 * folder documents. Folder Find opens the sidebar too; the search pane itself
 * lands with Find in Folder (Phase 16).
 */
export function registerFileBrowserCommands(): () => void {
  const bridge = (
    window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
  ).cot

  const store = () => useFileBrowserStore.getState()

  const disposeCommands = registerCommands({
    [Cmd.file.openFolder]: {
      run: () =>
        void cotInvoke(Invoke.folderChooseDialog).then((path) => {
          if (typeof path === 'string') void openFolder(path)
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
    [Cmd.find.findInFolder]: {
      run: () => {
        store().setVisible(true)
        store().setMode('find')
      },
      isEnabled: () => store().root !== null,
    },
  })

  // a folder opened for this window (dialog, second instance, drag onto app)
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
