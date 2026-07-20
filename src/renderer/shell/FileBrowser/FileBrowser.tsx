import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react'
import { Invoke } from '@shared/ipc/channels'
import type { FolderFileOpRequest, FolderOpResult } from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import {
  useFileBrowserStore,
  visibleRows,
  type FileBrowserRow,
} from '@renderer/app/stores/fileBrowserStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import { closeDocument, openPath } from '@renderer/app/documentCommands'
import { FolderFind } from './FolderFind'
import styles from './FileBrowser.module.css'

/**
 * The left-hand file-browser sidebar (Swift: FileBrowserViewController).
 * Lazy tree over the opened folder: rows come pre-flattened from the store,
 * directories expand in place, files open as tabs, images preview instead.
 * Context menu mirrors upstream: New File/Folder, Rename, Duplicate,
 * Move to Recycle Bin (Trash), Reveal in Explorer (Finder), Copy Path.
 */

const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif',
])

function isImagePath(path: string): boolean {
  const dot = path.lastIndexOf('.')
  return dot >= 0 && IMAGE_EXTENSIONS.has(path.slice(dot).toLowerCase())
}

/** case-insensitive Windows path key for matching tree rows to open documents */
function pathKey(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

async function runFileOp(request: FolderFileOpRequest): Promise<string | null> {
  if (request.op === 'trash') {
    const docIds = (await cotInvoke(Invoke.docDocumentsAtPath, { path: request.path })) as string[]
    for (const docId of docIds) {
      if (!(await closeDocument(docId))) return null
    }
  }
  const result = (await cotInvoke(Invoke.folderFileOp, request)) as FolderOpResult
  if (!result.ok) {
    void cotInvoke(Invoke.appShowMessage, { type: 'warning', message: result.error })
    return null
  }
  return result.path ?? null
}

export function FileBrowser() {
  const store = useFileBrowserStore()
  const rows = useMemo(() => visibleRows(store), [store])
  const { openMenu } = useMenuHost()
  const treeRef = useRef<HTMLDivElement>(null)

  // A folder window shows one child at a time and has no tab bar, so the
  // sidebar marks the current file (bold) and open-but-unsaved children (a dot).
  const activeKey = useDocStore((s) => {
    const path = s.activeDocId ? (s.metas[s.activeDocId]?.path ?? null) : null
    return path ? pathKey(path) : null
  })
  const dirtyKeyList = useDocStore((s) => {
    const keys: string[] = []
    for (const id of s.docIds) {
      const path = s.metas[id]?.path
      if (path && ((s.contentDirty[id] ?? false) || (s.metaDirty[id] ?? false))) keys.push(pathKey(path))
    }
    return keys.sort().join('\n') // primitive result keeps selector equality stable
  })
  const dirtyKeys = useMemo(
    () => new Set(dirtyKeyList ? dirtyKeyList.split('\n') : []),
    [dirtyKeyList],
  )

  const openEntry = useCallback((row: FileBrowserRow) => {
    const target = row.entry.isAlias && row.entry.aliasTarget ? row.entry.aliasTarget : row.entry.path
    if (row.entry.kind === 'directory') {
      if (row.dirPath) useFileBrowserStore.getState().toggleExpand(row.dirPath)
      return
    }
    if (isImagePath(target)) {
      useFileBrowserStore.getState().setPreview(target)
      return
    }
    useFileBrowserStore.getState().setPreview(null)
    void openPath(target, useFileBrowserStore.getState().root)
  }, [])

  const contextEntries = useCallback(
    (row: FileBrowserRow | null): ResolvedMenuEntry[] => {
      const state = useFileBrowserStore.getState()
      const path = row?.entry.path ?? null
      // ops on a directory target its own contents; on a file, its parent
      const containingDir =
        row === null
          ? state.root!
          : row.entry.kind === 'directory' && row.dirPath
            ? row.dirPath
            : row.entry.path.slice(0, row.entry.path.length - row.entry.name.length - 1)

      const item = (
        id: string,
        title: string,
        onSelect: () => void,
        enabled = true,
      ): ResolvedMenuEntry => ({ kind: 'item', id, title, enabled, onSelect })

      return [
        item('fb:newFile', 'New File', () => {
          void runFileOp({ op: 'createFile', dir: containingDir }).then((created) => {
            if (created) void state.loadDir(containingDir).then(() => state.startRename(created))
          })
        }),
        item('fb:newFolder', 'New Folder', () => {
          void runFileOp({ op: 'createFolder', dir: containingDir }).then((created) => {
            if (created) void state.loadDir(containingDir).then(() => state.startRename(created))
          })
        }),
        { kind: 'separator' },
        item('fb:rename', 'Rename…', () => state.startRename(path), path !== null),
        item(
          'fb:duplicate',
          'Duplicate',
          () => void runFileOp({ op: 'duplicate', path: path! }),
          path !== null,
        ),
        item(
          'fb:trash',
          'Move to Recycle Bin',
          () => {
            void runFileOp({ op: 'trash', path: path! })
            if (state.selectedPath === path) state.select(null)
            if (state.previewPath === path) state.setPreview(null)
          },
          path !== null,
        ),
        { kind: 'separator' },
        item(
          'fb:reveal',
          'Reveal in Explorer',
          () => void runFileOp({ op: 'reveal', path: path ?? state.root! }),
        ),
        item(
          'fb:copyPath',
          'Copy Path',
          () => void runFileOp({ op: 'copyPath', path: path ?? state.root! }),
        ),
        { kind: 'separator' },
        {
          kind: 'item',
          id: 'fb:showHidden',
          title: 'Show Hidden Files',
          enabled: true,
          state: state.showHidden ? 'on' : 'off',
          onSelect: () => state.setShowHidden(!state.showHidden),
        },
      ]
    },
    [],
  )

  const onRowContextMenu = useCallback(
    (event: MouseEvent, row: FileBrowserRow | null) => {
      event.preventDefault()
      event.stopPropagation()
      if (row) useFileBrowserStore.getState().select(row.entry.path)
      openMenu({
        entries: contextEntries(row),
        anchorRect: { x: event.clientX, y: event.clientY, width: 0, height: 0 },
        placement: 'below',
      })
    },
    [openMenu, contextEntries],
  )

  // basic keyboard navigation over the flattened rows (Up/Down/Enter/arrows)
  const onTreeKeyDown = useCallback(
    (event: KeyboardEvent) => {
      const state = useFileBrowserStore.getState()
      const index = rows.findIndex((r) => r.entry.path === state.selectedPath)
      const current = index >= 0 ? rows[index] : undefined
      const selectAt = (i: number) => {
        const row = rows[Math.max(0, Math.min(rows.length - 1, i))]
        if (row) state.select(row.entry.path)
      }
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault()
          selectAt(index < 0 ? 0 : index + 1)
          break
        case 'ArrowUp':
          event.preventDefault()
          selectAt(index < 0 ? 0 : index - 1)
          break
        case 'ArrowRight':
          if (current?.dirPath && !current.expanded) {
            event.preventDefault()
            state.toggleExpand(current.dirPath)
          }
          break
        case 'ArrowLeft':
          if (current?.dirPath && current.expanded) {
            event.preventDefault()
            state.toggleExpand(current.dirPath)
          }
          break
        case 'Enter':
          if (current) {
            event.preventDefault()
            if (event.altKey) state.startRename(current.entry.path)
            else openEntry(current)
          }
          break
        case 'F2':
          if (current) {
            event.preventDefault()
            state.startRename(current.entry.path)
          }
          break
        case 'Delete':
          if (current) {
            event.preventDefault()
            void runFileOp({ op: 'trash', path: current.entry.path })
          }
          break
      }
    },
    [rows, openEntry],
  )

  // sidebar width drag
  const onResizeStart = useCallback((event: MouseEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = useFileBrowserStore.getState().width
    const onMove = (e: globalThis.MouseEvent) => {
      useFileBrowserStore.getState().setWidth(startWidth + (e.clientX - startX))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  if (!store.root || !store.visible) return null

  const rootError = store.errors[store.root]
  const rootChildren = store.children[store.root]

  return (
    <div
      className={styles.sidebar}
      style={{ width: store.width }}
      role="complementary"
      aria-label="File Browser"
    >
      <div className={styles.header}>
        <span className={styles.icon + ' ' + styles.iconFolder}>
          <FolderIcon />
        </span>
        <span className={styles.headerTitle} title={store.root}>
          {store.rootName}
        </span>
        <button
          type="button"
          className={
            store.mode === 'find'
              ? `${styles.headerButton} ${styles.headerButtonActive}`
              : styles.headerButton
          }
          title="Find in Folder"
          aria-label="Find in Folder"
          onClick={() =>
            useFileBrowserStore.getState().setMode(store.mode === 'find' ? 'files' : 'find')
          }
        >
          ⌕
        </button>
        <button
          type="button"
          className={styles.headerButton}
          title="New File"
          aria-label="New File"
          onClick={() => {
            void runFileOp({ op: 'createFile', dir: store.root! }).then((created) => {
              if (created) {
                const s = useFileBrowserStore.getState()
                void s.loadDir(s.root!).then(() => s.startRename(created))
              }
            })
          }}
        >
          <NewFileIcon />
        </button>
      </div>
      {store.mode === 'find' ? (
        <FolderFind />
      ) : (
        <>
          <div
            ref={treeRef}
            className={styles.tree}
            role="tree"
            aria-label={store.rootName}
            tabIndex={0}
            onKeyDown={onTreeKeyDown}
            onContextMenu={(e) => onRowContextMenu(e, null)}
            onClick={() => useFileBrowserStore.getState().select(null)}
          >
            {rootError ? (
              <p className={styles.emptyMessage}>{rootError}</p>
            ) : rootChildren && rows.length === 0 ? (
              <p className={styles.emptyMessage}>
                {store.filter ? 'No matches' : 'Empty folder'}
              </p>
            ) : (
              rows.map((row) => {
                const key = row.entry.kind === 'file' ? pathKey(row.entry.path) : null
                return (
                  <TreeRow
                    key={row.entry.path}
                    row={row}
                    selected={row.entry.path === store.selectedPath}
                    renaming={row.entry.path === store.renamingPath}
                    active={key !== null && key === activeKey}
                    dirty={key !== null && dirtyKeys.has(key)}
                    onOpen={openEntry}
                    onContextMenu={onRowContextMenu}
                  />
                )
              })
            )}
          </div>
          <div className={styles.filterWrap}>
            <input
              type="search"
              className={styles.filterField}
              placeholder="Filter"
              aria-label="Filter files"
              value={store.filter}
              onChange={(e) => useFileBrowserStore.getState().setFilter(e.target.value)}
            />
          </div>
        </>
      )}
      <div className={styles.resizeHandle} onMouseDown={onResizeStart} />
    </div>
  )
}

interface TreeRowProps {
  row: FileBrowserRow
  selected: boolean
  renaming: boolean
  active: boolean
  dirty: boolean
  onOpen: (row: FileBrowserRow) => void
  onContextMenu: (event: MouseEvent, row: FileBrowserRow) => void
}

function TreeRow({ row, selected, renaming, active, dirty, onOpen, onContextMenu }: TreeRowProps) {
  const { entry, depth, dirPath, expanded } = row
  const classes = [styles.row]
  if (selected) classes.push(styles.rowSelected)
  if (active) classes.push(styles.rowActive)
  if (entry.hidden) classes.push(styles.rowHidden)

  return (
    <div
      className={classes.join(' ')}
      style={{ paddingLeft: 4 + depth * 14 }}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={dirPath ? expanded : undefined}
      onClick={(e) => {
        e.stopPropagation()
        useFileBrowserStore.getState().select(entry.path)
        if (entry.kind === 'file') onOpen(row)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onOpen(row)
      }}
      onContextMenu={(e) => onContextMenu(e, row)}
    >
      <span
        className={expanded ? `${styles.disclosure} ${styles.disclosureOpen}` : styles.disclosure}
        onClick={(e) => {
          e.stopPropagation()
          if (dirPath) useFileBrowserStore.getState().toggleExpand(dirPath)
        }}
      >
        {entry.kind === 'directory' ? <ChevronIcon /> : null}
      </span>
      <span
        className={entry.kind === 'directory' ? `${styles.icon} ${styles.iconFolder}` : styles.icon}
      >
        {entry.kind === 'directory' ? <FolderIcon /> : <FileIcon />}
      </span>
      {renaming ? (
        <RenameField entry={entry} />
      ) : (
        <span className={styles.name} title={entry.path}>
          {entry.name}
        </span>
      )}
      {entry.isAlias ? (
        <span className={styles.aliasBadge} title={entry.aliasTarget ?? undefined}>
          ↗
        </span>
      ) : null}
      {dirty ? <span className={styles.dirtyDot} title="Unsaved changes" aria-label="Unsaved changes" /> : null}
    </div>
  )
}

function RenameField({ entry }: { entry: { name: string; path: string } }) {
  const [value, setValue] = useState(entry.name)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    // select the stem, leaving the extension untouched (Explorer behavior)
    const dot = entry.name.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : entry.name.length)
  }, [entry.name])

  const commit = async () => {
    useFileBrowserStore.getState().startRename(null)
    if (value.trim() && value !== entry.name) {
      await runFileOp({ op: 'rename', path: entry.path, newName: value })
    }
  }

  return (
    <input
      ref={inputRef}
      className={styles.renameField}
      value={value}
      aria-label="Rename"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void commit()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') void commit()
        if (e.key === 'Escape') useFileBrowserStore.getState().startRename(null)
      }}
    />
  )
}

/** Image preview pane shown in the editor area for picture selections. */
export function FilePreview({ path }: { path: string }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const name = path.split(/[\\/]/).pop() ?? path

  useEffect(() => {
    let canceled = false
    setDataUrl(null)
    setFailed(false)
    void cotInvoke(Invoke.folderReadImage, { path }).then((url) => {
      if (canceled) return
      if (typeof url === 'string') setDataUrl(url)
      else setFailed(true)
    })
    return () => {
      canceled = true
    }
  }, [path])

  return (
    <div className={styles.preview} role="img" aria-label={name}>
      {dataUrl ? (
        <img className={styles.previewImage} src={dataUrl} alt={name} />
      ) : (
        <p>{failed ? 'The image could not be loaded.' : 'Loading…'}</p>
      )}
      <span className={styles.previewName} title={path}>
        {name}
      </span>
    </div>
  )
}

function ChevronIcon(): ReactElement {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path
        d="M3.5 1.5L7.5 5l-4 3.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

function FolderIcon(): ReactElement {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M1.5 4.5v8h13v-6.5h-7l-1.5-2h-4.5z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

function FileIcon(): ReactElement {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4 1.5h5L12.5 5v9.5H4z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M9 1.5V5h3.5" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" fill="none" />
    </svg>
  )
}

function NewFileIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4 1.5h5L12.5 5v9.5H4z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M6 9.5h4.5M8.25 7.25v4.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" fill="none" />
    </svg>
  )
}
