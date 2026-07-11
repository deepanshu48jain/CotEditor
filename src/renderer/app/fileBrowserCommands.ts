import { Invoke, Push } from '@shared/ipc/channels'
import type { FolderDirChangedPayload, FolderOpenResult } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import { closeDocument, newUntitledDocument } from '@renderer/app/documentCommands'

/** case-insensitive Windows path comparison form */
const normalizePath = (path: string): string => path.replace(/\//g, '\\').toLowerCase()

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
      run: () => void cotInvoke(Invoke.folderOpenDialog),
    },
    // Windows adaptation: upstream needs no such command — a folder is its
    // own window there, dismissed by closing it (and only windows open at
    // quit are restored). In this single-window port, closing the window IS
    // quitting, so the session would faithfully bring the folder back
    // forever; this command is the explicit dismissal. It closes the
    // folder's open documents (a cancelled save prompt aborts), ends the
    // browsing session, and clears the folder from the saved session.
    [Cmd.file.closeFolder]: {
      run: async () => {
        const root = store().root
        if (root === null) return
        const prefix = `${normalizePath(root).replace(/\\+$/, '')}\\`
        for (const docId of [...useDocStore.getState().docIds]) {
          const path = useDocStore.getState().metas[docId]?.path
          if (path != null && normalizePath(path).startsWith(prefix)) {
            if (!(await closeDocument(docId))) return
          }
        }
        store().closeFolder() // invokes folder:close, which clears the session root
        if (useDocStore.getState().docIds.length === 0) void newUntitledDocument()
      },
      isEnabled: () => store().root !== null,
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
