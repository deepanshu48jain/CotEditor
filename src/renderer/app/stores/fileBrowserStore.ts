import { create } from 'zustand'
import { Invoke } from '@shared/ipc/channels'
import type { FolderEntry, FolderOpenResult, FolderReadResult } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useFolderHistory } from '@renderer/app/stores/folderHistoryStore'
import { pathKey } from '@renderer/shell/FileBrowser/previewModel'

/**
 * Left-sidebar file-browser state (Swift: FileBrowserViewController +
 * FileNode). The tree is a flat map of directory path -> loaded children;
 * expansion drives lazy loads and main-process watches. Like the inspector,
 * visibility is per-window and not persisted. The sidebar only exists once a
 * folder is opened (upstream shows it only for folder documents).
 */

export interface FileBrowserState {
  /** browsing root; null = no folder open, sidebar unavailable */
  root: string | null
  rootName: string
  visible: boolean
  /** which sidebar pane is showing: the file tree or Find in Folder */
  mode: 'files' | 'find'
  width: number
  /** dir path -> its loaded, sorted entries */
  children: Record<string, FolderEntry[]>
  /** dir paths currently expanded in the tree */
  expanded: Record<string, boolean>
  /** dir paths that failed to read (permission etc.), shown disabled */
  errors: Record<string, string>
  /** selected row path (file or dir) */
  selectedPath: string | null
  /** path being renamed inline, if any */
  renamingPath: string | null
  /**
   * Name filter over the loaded tree, driven by the sidebar footer's filter
   * field (upstream's `FilterSearchField`, sitting beside the "+" button).
   * `visibleRows` honors it; an empty string is upstream's non-filtering state.
   */
  filter: string
  showHidden: boolean
  /**
   * Non-text child shown in the preview pane instead of the editor (Swift:
   * PreviewDocument). It is deliberately NOT a document: nothing is registered
   * with the document store, so it can never reach Open Recent.
   */
  previewPath: string | null

  openFolder: (result: FolderOpenResult) => Promise<void>
  toggleVisible: () => void
  setVisible: (visible: boolean) => void
  setMode: (mode: 'files' | 'find') => void
  setWidth: (width: number) => void
  loadDir: (path: string) => Promise<void>
  toggleExpand: (path: string) => void
  select: (path: string | null) => void
  startRename: (path: string | null) => void
  setFilter: (filter: string) => void
  setShowHidden: (show: boolean) => void
  setPreview: (path: string | null) => void
  /** drop every reference to a child that left this window (Open in New Window) */
  releasePath: (path: string) => void
}

export const useFileBrowserStore = create<FileBrowserState>((set, get) => ({
  root: null,
  rootName: '',
  visible: false,
  mode: 'files',
  width: 220,
  children: {},
  expanded: {},
  errors: {},
  selectedPath: null,
  renamingPath: null,
  filter: '',
  showHidden: false,
  previewPath: null,

  openFolder: async (result) => {
    useFolderHistory.getState().reset() // a new browsing root starts fresh history
    set({
      root: result.root,
      rootName: result.name,
      visible: true,
      children: {},
      expanded: { [result.root]: true },
      errors: {},
      selectedPath: null,
      renamingPath: null,
      filter: '',
      previewPath: null,
    })
    await get().loadDir(result.root)
  },

  toggleVisible: () => set((s) => ({ visible: !s.visible })),
  setVisible: (visible) => set({ visible }),
  setMode: (mode) => set({ mode }),
  setWidth: (width) => set({ width: Math.min(500, Math.max(150, width)) }),

  loadDir: async (path) => {
    const result = (await cotInvoke(Invoke.folderReadDir, { path })) as FolderReadResult
    if (result.ok) {
      set((s) => {
        const errors = { ...s.errors }
        delete errors[path]
        return { children: { ...s.children, [path]: result.entries }, errors }
      })
    } else {
      set((s) => ({ errors: { ...s.errors, [path]: result.error } }))
    }
  },

  toggleExpand: (path) => {
    const isExpanded = get().expanded[path] ?? false
    if (isExpanded) {
      set((s) => ({ expanded: { ...s.expanded, [path]: false } }))
      void cotInvoke(Invoke.folderUnwatchDir, { path })
    } else {
      set((s) => ({ expanded: { ...s.expanded, [path]: true } }))
      if (!get().children[path]) void get().loadDir(path)
      else void cotInvoke(Invoke.folderReadDir, { path }) // re-arm the watch, refresh silently
    }
  },

  select: (path) => set({ selectedPath: path }),
  startRename: (path) => set({ renamingPath: path }),
  setFilter: (filter) => set({ filter }),
  setShowHidden: (show) => set({ showHidden: show }),
  setPreview: (path) => set({ previewPath: path }),

  // Upstream's openInWindow(at:) detaches the child from the DirectoryDocument:
  // it leaves `documents`, `currentDocument` is cleared, and the folder window
  // stops showing it. The sidebar row stays (the file is still in the folder),
  // but nothing may still point at it.
  releasePath: (path) => {
    const key = pathKey(path)
    set((s) => ({
      selectedPath: s.selectedPath && pathKey(s.selectedPath) === key ? null : s.selectedPath,
      previewPath: s.previewPath && pathKey(s.previewPath) === key ? null : s.previewPath,
      renamingPath: s.renamingPath && pathKey(s.renamingPath) === key ? null : s.renamingPath,
    }))
  },
}))

/** one row of the flattened tree the sidebar renders */
export interface FileBrowserRow {
  entry: FolderEntry
  depth: number
  /** effective directory path to expand/browse (alias target for aliases) */
  dirPath: string | null
  expanded: boolean
}

/**
 * Flatten loaded+expanded directories into visible rows. With a filter active,
 * every loaded entry whose name matches is listed (upstream filters the tree
 * to matching nodes); without one, only expanded levels show.
 */
export function visibleRows(state: FileBrowserState): FileBrowserRow[] {
  const { root, children, expanded, filter, showHidden } = state
  if (!root) return []
  const query = filter.trim().toLowerCase()
  const rows: FileBrowserRow[] = []

  const walk = (dir: string, depth: number) => {
    const entries = children[dir]
    if (!entries) return
    for (const entry of entries) {
      if (entry.hidden && !showHidden) continue
      const dirPath =
        entry.kind === 'directory' ? (entry.isAlias ? entry.aliasTarget : entry.path) : null
      const isExpanded = dirPath !== null && (expanded[dirPath] ?? false)
      const matches = query === '' || entry.name.toLowerCase().includes(query)
      if (matches) rows.push({ entry, depth, dirPath, expanded: isExpanded })
      // filtered mode searches every loaded level; normal mode honors expansion
      if (dirPath !== null && (isExpanded || (query !== '' && children[dirPath]))) {
        walk(dirPath, depth + 1)
      }
    }
  }

  walk(root, 0)
  return rows
}
