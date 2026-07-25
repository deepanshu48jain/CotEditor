import { ipcMain } from 'electron'
import { Invoke } from '@shared/ipc/channels'
import type { DocumentVersion, DocumentVersionContent } from '@shared/ipc/channels'
import { versionStore } from '../documents/VersionStore'

/**
 * Saved-revision browsing (Swift: NSDocument's "Browse All Versions…", backed
 * by the macOS document versions store). Windows has no OS-level version
 * store, so the port keeps its own revision snapshots next to the autosave
 * data; these two channels are the whole read side of that store.
 */
export function registerVersionHandlers(): void {
  ipcMain.handle(Invoke.versionsList, (_event, payload): DocumentVersion[] => {
    const { path } = payload as { path: string }
    return versionStore.list(path)
  })

  ipcMain.handle(Invoke.versionsRead, (_event, payload): DocumentVersionContent | null => {
    const { path, id } = payload as { path: string; id: string }
    return versionStore.read(path, id)
  })
}
