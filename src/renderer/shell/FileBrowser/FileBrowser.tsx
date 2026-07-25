import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react'
import { Invoke } from '@shared/ipc/channels'
import type {
  FolderEntry,
  FolderEntryContentKind,
  FolderEntryInfo,
  FolderFileOpRequest,
  FolderOpResult,
} from '@shared/ipc/channels'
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
import { detachToNewWindow } from '@renderer/app/fileBrowserCommands'
import { formatByteCount } from '@shared/documents/byteCount'
import { MiddleTruncatedLabel } from '@renderer/ui/MiddleTruncatedLabel'
import {
  displayName,
  formatModifiedDate,
  openTargetPath,
  pathKey,
  previewKindLabel,
  previewMediaKind,
  routeForEntry,
  toFileUrl,
} from './previewModel'
import { FolderFind } from './FolderFind'
import styles from './FileBrowser.module.css'

/**
 * The left-hand file-browser sidebar (Swift: FileBrowserViewController).
 * Lazy tree over the opened folder: rows come pre-flattened from the store,
 * directories expand in place, and files are classified by the main process
 * before they open — plain text goes to the editor, anything else lands in the
 * preview pane (Swift: PreviewDocument), which is not a document and therefore
 * never reaches Open Recent.
 * Context menu mirrors upstream: New File/Folder, Open in New Window, Rename,
 * Duplicate, Move to Recycle Bin (Trash), Reveal in Explorer (Finder), Copy Path.
 */

/** Show a folder child, routing it through the main-process classification. */
async function openFolderChild(entry: FolderEntry): Promise<void> {
  const root = useFileBrowserStore.getState().root
  const kind = (await cotInvoke(Invoke.folderClassifyEntry, {
    path: openTargetPath(entry),
  })) as FolderEntryContentKind
  const route = routeForEntry(entry, kind)
  if (route.kind === 'preview') {
    // deliberately no document record: a preview can never reach Open Recent
    useFileBrowserStore.getState().setPreview(route.path)
    return
  }
  if (route.kind === 'text') {
    useFileBrowserStore.getState().setPreview(null)
    await openPath(route.path, root)
  }
}

/**
 * Upstream's `openDocumentAsPlainText(_:)`, i.e. `openDocument(at:asPlainText: true)`,
 * which skips the Document/PreviewDocument decision entirely. Here that is the
 * editor route taken without the classification round trip; the main process
 * still offers its "doesn’t appear to be text data" prompt,
 * which is where the forced open is confirmed.
 */
async function openAsPlainText(path: string): Promise<void> {
  const root = useFileBrowserStore.getState().root
  useFileBrowserStore.getState().setPreview(null)
  await openPath(path, root)
}

/**
 * Hand the file to whatever application owns it (upstream: the preview's
 * "Open with External Editor"). `shell:open-external` resolves the `file://`
 * URL back to a path and hands it to `shell.openPath`.
 */
function openWithDefaultApp(path: string): void {
  void cotInvoke(Invoke.shellOpenExternal, toFileUrl(path))
}

/**
 * Upstream `addFile`/`addFolder`: create the item, then put its row straight
 * into edit mode so the placeholder name can be typed over.
 */
function createInDir(op: 'createFile' | 'createFolder', dir: string): void {
  const state = useFileBrowserStore.getState()
  // upstream's addFile/addFolder call `clearFilter()` first, so the new row is
  // never hidden behind a query that does not match its placeholder name
  if (state.filter !== '') state.setFilter('')
  void runFileOp({ op, dir }).then((created) => {
    if (created) void state.loadDir(dir).then(() => state.startRename(created))
  })
}

/**
 * Where a new item lands (upstream `targetFolderNode(for:)`): the target row
 * itself when it is a directory, otherwise its parent — and the browsing root
 * when nothing is selected.
 */
function containingDir(row: FileBrowserRow | null): string {
  const state = useFileBrowserStore.getState()
  if (row === null) return state.root!
  if (row.entry.kind === 'directory' && row.dirPath) return row.dirPath
  return row.entry.path.slice(0, row.entry.path.length - row.entry.name.length - 1)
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
    if (row.entry.kind === 'directory') {
      if (row.dirPath) useFileBrowserStore.getState().toggleExpand(row.dirPath)
      return
    }
    void openFolderChild(row.entry)
  }, [])

  const contextEntries = useCallback(
    (row: FileBrowserRow | null): ResolvedMenuEntry[] => {
      const state = useFileBrowserStore.getState()
      const path = row?.entry.path ?? null
      // ops on a directory target its own contents; on a file, its parent
      const dir = containingDir(row)

      const item = (
        id: string,
        title: string,
        onSelect: () => void,
        enabled = true,
      ): ResolvedMenuEntry => ({ kind: 'item', id, title, enabled, onSelect })

      return [
        item('fb:newFile', 'New File', () => createInDir('createFile', dir)),
        item('fb:newFolder', 'New Folder', () => createInDir('createFolder', dir)),
        { kind: 'separator' },
        // upstream `openInWindow(at:)`: the child LEAVES this folder document and
        // gets a window of its own, carrying any unsaved buffer with it
        item(
          'fb:openInWindow',
          'Open in New Window',
          () => void detachToNewWindow(openTargetPath(row!.entry)),
          row !== null && row.entry.kind === 'file',
        ),
        item(
          'fb:openAsPlainText',
          'Open as Plain Text',
          () => void openAsPlainText(openTargetPath(row!.entry)),
          row !== null && row.entry.kind === 'file',
        ),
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

  /**
   * The sidebar's add affordance (upstream: the footer's circular "+" menu
   * button, whose menu is exactly New File / New Folder). It is the only
   * always-visible entry point for creating items now that the port's
   * non-upstream sidebar header is gone; the row context menu still offers the
   * same two commands.
   */
  const onAddMenu = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      const state = useFileBrowserStore.getState()
      const target = rows.find((r) => r.entry.path === state.selectedPath) ?? null
      const dir = containingDir(target)
      openMenu({
        entries: [
          {
            kind: 'item',
            id: 'fb:add:newFile',
            title: 'New File',
            enabled: true,
            onSelect: () => createInDir('createFile', dir),
          },
          {
            kind: 'item',
            id: 'fb:add:newFolder',
            title: 'New Folder',
            enabled: true,
            onSelect: () => createInDir('createFolder', dir),
          },
        ],
        anchorRect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
        placement: 'below', // the host flips it above when the bottom is short
      })
    },
    [openMenu, rows],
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
      {/* Upstream's file browser has no header of its own: the folder name is
          the window title, and the sidebar opens straight onto the tree. */}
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
              // upstream's centered messageField, shown only while filtering
              <p className={styles.emptyMessage}>
                {store.filter ? 'No Filter Results' : 'Empty folder'}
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
          {/* upstream's footer stack: `NSStackView(views: [addButton, filterField])`
              — the circular "+" menu button leading, the filter field trailing */}
          <div className={styles.footer}>
            <button
              type="button"
              className={styles.addButton}
              title="Add"
              aria-label="Add"
              aria-haspopup="menu"
              onClick={onAddMenu}
            >
              <PlusIcon />
            </button>
            <FilterField />
          </div>
        </>
      )}
      <div className={styles.resizeHandle} onMouseDown={onResizeStart} />
    </div>
  )
}

/**
 * The footer's filter field (Swift: `FilterSearchField`, defined in
 * Views/SwiftUI/FilterField.swift and installed by FileBrowserViewController
 * next to the "+" button). Upstream's is always visible, placeholder "Filter",
 * `sendsSearchStringImmediately`, with the search-field button drawn as a
 * filter glyph that highlights while a query is active and the standard clear
 * button emptying the query (`clearFilter()`, which upstream also calls
 * whenever an item is added or renamed).
 *
 * Upstream debounces by 0.5 s because its filter walks the folder off-disk;
 * this port filters the already-loaded rows in `visibleRows`, so the query
 * applies on each keystroke.
 */
function FilterField() {
  const filter = useFileBrowserStore((s) => s.filter)
  const active = filter !== ''

  return (
    <div className={active ? `${styles.filterField} ${styles.filterFieldActive}` : styles.filterField}>
      <span className={styles.filterIcon} aria-hidden="true">
        <FilterIcon />
      </span>
      <input
        type="text"
        className={styles.filterInput}
        placeholder="Filter"
        aria-label="File browser filter"
        value={filter}
        onChange={(e) => useFileBrowserStore.getState().setFilter(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          // Escape in a search field empties it (AppKit's cancel behavior)
          if (e.key === 'Escape') {
            e.preventDefault()
            useFileBrowserStore.getState().setFilter('')
          }
        }}
      />
      {active ? (
        <button
          type="button"
          className={styles.filterClear}
          title="Clear"
          aria-label="Clear"
          onClick={() => useFileBrowserStore.getState().setFilter('')}
        >
          <ClearIcon />
        </button>
      ) : null}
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
      // the visible label is middle-truncated, so the row carries the full name
      aria-label={entry.name}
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
      <span className={styles.icon}>
        <RowIcon entry={entry} />
        {/* upstream marks an alias with `aliasArrowView` — an `arrow.alias.fill`
            image view centered on the row icon, not a trailing text badge */}
        {entry.isAlias ? (
          <span className={styles.aliasArrow} role="img" aria-label="Alias">
            <AliasArrowIcon />
          </span>
        ) : null}
      </span>
      {renaming ? (
        <RenameField entry={entry} />
      ) : (
        // upstream sets .byTruncatingMiddle on the filename field, so a long
        // name keeps both its head and its extension. The tooltip carries what
        // the row cannot show: the full path, and an alias's target.
        <MiddleTruncatedLabel
          className={styles.name}
          text={entry.name}
          title={
            entry.isAlias && entry.aliasTarget
              ? `${entry.path} → ${entry.aliasTarget}`
              : entry.path
          }
        />
      )}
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

/**
 * Quick-Look-style preview shown in the editor area for a folder child that is
 * not plain text (Swift: PreviewDocument). It is read-only and, crucially, is
 * NOT a document — no document record exists for it, so it never lands in Open
 * Recent, matching upstream's DataDocument-based preview.
 *
 * Images arrive as a data URL from the main process; audio, video and PDF are
 * loaded straight from their `file://` URL and fall back to the metadata card
 * when the platform refuses to render them.
 */
export function FilePreview({ path }: { path: string }) {
  const media = previewMediaKind(path)
  const name = displayName(path)
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setDataUrl(null)
    setFailed(false)
    if (previewMediaKind(path) !== 'image') return
    let canceled = false
    void cotInvoke(Invoke.folderReadImage, { path }).then((url) => {
      if (canceled) return
      if (typeof url === 'string') setDataUrl(url)
      else setFailed(true)
    })
    return () => {
      canceled = true
    }
  }, [path])

  const fileUrl = toFileUrl(path)

  let body: ReactElement
  if (failed) {
    body = <PreviewInfoCard path={path} />
  } else if (media === 'image') {
    body = dataUrl ? (
      <img className={styles.previewImage} src={dataUrl} alt={name} />
    ) : (
      <p className={styles.previewNote}>Loading…</p>
    )
  } else if (media === 'audio') {
    body = (
      <audio className={styles.previewMedia} src={fileUrl} controls onError={() => setFailed(true)}>
        <track kind="captions" />
      </audio>
    )
  } else if (media === 'video') {
    body = (
      <video className={styles.previewVideo} src={fileUrl} controls onError={() => setFailed(true)}>
        <track kind="captions" />
      </video>
    )
  } else if (media === 'pdf') {
    body = <iframe className={styles.previewFrame} src={fileUrl} title={name} />
  } else {
    body = <PreviewInfoCard path={path} />
  }

  return (
    <div className={styles.preview} role="document" aria-label={name}>
      <div className={styles.previewBody}>{body}</div>
      <MiddleTruncatedLabel className={styles.previewName} text={name} title={path} />
      <div className={styles.previewActions}>
        <button type="button" className={styles.previewButton} onClick={() => openWithDefaultApp(path)}>
          Open with Default App
        </button>
        <button
          type="button"
          className={styles.previewButton}
          onClick={() => void runFileOp({ op: 'reveal', path })}
        >
          Reveal in Explorer
        </button>
        <button
          type="button"
          className={styles.previewButton}
          onClick={() => void openAsPlainText(path)}
        >
          Open as Plain Text
        </button>
      </div>
    </div>
  )
}

/** what upstream shows when a preview has no renderable content: the file's facts */
function PreviewInfoCard({ path }: { path: string }) {
  const [info, setInfo] = useState<FolderEntryInfo | null>(null)

  useEffect(() => {
    setInfo(null)
    let canceled = false
    void cotInvoke(Invoke.folderEntryInfo, { path }).then((result) => {
      if (!canceled) setInfo((result as FolderEntryInfo | null) ?? null)
    })
    return () => {
      canceled = true
    }
  }, [path])

  return (
    <dl className={styles.previewInfo}>
      <dt>Name</dt>
      <dd>{displayName(path)}</dd>
      <dt>Kind</dt>
      <dd>{previewKindLabel(path)}</dd>
      <dt>Size</dt>
      <dd>{info ? formatByteCount(info.size) : '—'}</dd>
      <dt>Modified</dt>
      <dd>{formatModifiedDate(info?.modifiedAt ?? null)}</dd>
      <dt>Where</dt>
      <dd title={path}>{path.slice(0, path.length - displayName(path).length - 1) || path}</dd>
      <dt>Preview</dt>
      <dd>Not available. Use Open with Default App or Open as Plain Text.</dd>
    </dl>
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

/**
 * The row icon, following upstream's `File.Kind.symbolName` switch: `folder`,
 * `photo`, `film`, `music.note` and `document` for everything else. The kind
 * comes from the same extension table the preview pane routes with.
 */
function RowIcon({ entry }: { entry: FolderEntry }): ReactElement {
  if (entry.kind === 'directory') return <FolderIcon />
  switch (previewMediaKind(entry.path)) {
    case 'image':
      return <ImageIcon />
    case 'video':
      return <MovieIcon />
    case 'audio':
      return <AudioIcon />
    default:
      return <FileIcon />
  }
}

/** upstream's `photo`: a framed picture with a horizon and a sun */
function ImageIcon(): ReactElement {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <rect
        x="1.5"
        y="3"
        width="13"
        height="10"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.1"
        fill="none"
      />
      <circle cx="5.4" cy="6.4" r="1.05" fill="currentColor" />
      <path
        d="M2.2 12l3.3-3.4 2.1 2.1 2.6-2.9 3.5 4.2"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

/** upstream's `film` */
function MovieIcon(): ReactElement {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <rect
        x="1.5"
        y="3"
        width="13"
        height="10"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.1"
        fill="none"
      />
      <path
        d="M4.6 3v10M11.4 3v10M1.5 8h13"
        stroke="currentColor"
        strokeWidth="1"
        fill="none"
      />
    </svg>
  )
}

/** upstream's `music.note` */
function AudioIcon(): ReactElement {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M6.5 11.5V3.6l6-1.3v7.6"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
        fill="none"
      />
      <circle cx="4.9" cy="11.7" r="1.7" stroke="currentColor" strokeWidth="1.1" fill="none" />
      <circle cx="10.9" cy="10.3" r="1.7" stroke="currentColor" strokeWidth="1.1" fill="none" />
    </svg>
  )
}

/**
 * The alias badge (upstream: `arrow.alias.fill`, drawn with the palette
 * [labelColor, controlBackgroundColor]). The two-color palette is what makes
 * the arrow readable on top of the icon, so the glyph is stroked twice: once
 * thickly in the background color as a halo, once in the label color.
 */
function AliasArrowIcon(): ReactElement {
  const paths = (
    <>
      <path d="M2.3 8.6c0-3.2 2-5 5-5.3" />
      <path d="M5.6 1.1 8.4 3.3 5.7 5.5" />
    </>
  )
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <g
        stroke="var(--sidebar-alias-halo)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        {paths}
      </g>
      <g
        stroke="var(--sidebar-alias-arrow)"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        {paths}
      </g>
    </svg>
  )
}

/**
 * The filter field's leading glyph: upstream swaps the search field's magnifier
 * for `line.3.horizontal.decrease.circle`, filled and accent-tinted while a
 * query is active (the fill is done in CSS by tinting this glyph).
 */
function FilterIcon(): ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1.1" fill="none" />
      <path
        d="M3.4 4.2h5.2M4.2 6h3.6M5 7.8h2"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}

/** the search field's clear button (AppKit's cancel button) */
function ClearIcon(): ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="5" fill="currentColor" />
      <path
        d="M4.2 4.2 7.8 7.8M7.8 4.2 4.2 7.8"
        stroke="var(--chrome-bg, #ececec)"
        strokeWidth="1.3"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}

/** the footer add button's glyph (upstream: the `plus` symbol) */
function PlusIcon(): ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M6 1.6v8.8M1.6 6h8.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}
