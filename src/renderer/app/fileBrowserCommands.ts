import { Invoke, Push } from '@shared/ipc/channels'
import type { FolderDirChangedPayload, FolderOpenResult } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'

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
 * folder documents. Folder Find opens the sidebar too; the search pane itself
 * lands with Find in Folder (Phase 16).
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
    [Cmd.find.findInFolder]: {
      run: () => {
        store().setVisible(true)
        store().setMode('find')
      },
      isEnabled: () => store().root !== null,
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
