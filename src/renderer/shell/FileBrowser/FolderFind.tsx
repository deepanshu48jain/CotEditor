import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { create } from 'zustand'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  FolderSearchDonePayload,
  FolderSearchFileResult,
  FolderSearchResultsPayload,
} from '@shared/ipc/channels'
import type { FileScope } from '@shared/find/fileScope'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { useDocStore } from '@renderer/app/stores/docStore'
import { openPath } from '@renderer/app/documentCommands'
import { getActiveView } from '@renderer/editor/activeView'
import { onDocumentChange } from '@renderer/editor/docChanges'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import { MiddleTruncatedLabel } from '@renderer/ui/MiddleTruncatedLabel'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { EditorSelection } from '@codemirror/state'
import { FileScopeEditor } from './FileScopeEditor'
import { pathKey } from './previewModel'
import {
  remapFileResults,
  resolveSelectedScope,
  resultSummaryMessage,
  sortedScopeNames,
} from './folderFindModel'
import styles from './FolderFind.module.css'

/**
 * Find in Folder (upstream 7.1 `FolderFindView` + `FolderFinder`): the sidebar's
 * search pane. Results stream in grouped by file; clicking a match opens the
 * document and selects the matched range.
 *
 * The behaviors carried over from `FolderFinder`:
 *  - editing the find string while a search runs cancels it (`findStringDidChange`);
 *  - while results are displayed, edits to any open document remap that file's
 *    match ranges (`Summary.updateMatchRanges`), so jumps stay accurate;
 *  - a scope holding an invalid pattern beeps and says so instead of quietly
 *    reporting "no matches".
 */

interface FolderFindState {
  query: string
  running: boolean
  files: FolderSearchFileResult[]
  matchCount: number
  fileCount: number
  skippedCount: number
  unreadableCount: number
  finished: boolean
  error: string | null
  /** the chosen scope could not be compiled, so nothing was searched */
  invalidScope: boolean
  setQuery: (query: string) => void
}

const IDLE_RESULTS = {
  running: false,
  files: [] as FolderSearchFileResult[],
  matchCount: 0,
  fileCount: 0,
  skippedCount: 0,
  unreadableCount: 0,
  finished: false,
  error: null as string | null,
  invalidScope: false,
}

export const useFolderFindStore = create<FolderFindState>((set) => ({
  query: '',
  ...IDLE_RESULTS,
  setQuery: (query) => set({ query }),
}))

/** the scope the next search runs with, or null when the selection is stale/None */
function activeScope(): FileScope | null {
  const scopes = getSetting('folderFindSavedScopes')
  const name = resolveSelectedScope(scopes, getSetting('folderFindSelectedScope'))
  return name === null ? null : (scopes[name] ?? null)
}

function startSearch(): void {
  const root = useFileBrowserStore.getState().root
  const { query } = useFolderFindStore.getState()
  if (!root || query.trim().length === 0) return
  useFolderFindStore.setState({ ...IDLE_RESULTS, running: true })
  void cotInvoke(Invoke.folderSearchStart, {
    root,
    pattern: query,
    usesRegex: getSetting('folderFindUsesRegularExpression'),
    ignoresCase: getSetting('folderFindIgnoresCase'),
    includesHiddenFiles: getSetting('folderFindIncludesHiddenFiles'),
    includesOtherFileTypes: getSetting('folderFindIncludesOtherFileTypes'),
    scope: activeScope(),
  })
}

/**
 * Upstream `findStringDidChange(to:)`: a running search is abandoned as soon as
 * the query changes, so stale results never land on a different question.
 */
function cancelRunningSearch(): void {
  if (!useFolderFindStore.getState().running) return
  void cotInvoke(Invoke.folderSearchCancel)
  useFolderFindStore.setState({ ...IDLE_RESULTS })
}

/** how long to wait for the editor to swap in before giving up on the jump */
const JUMP_TIMEOUT_MS = 2000

/**
 * Open a match's file and select the matched range (upstream
 * `FolderFinder.selectResult(fileURL:range:)`, which selects, scrolls and
 * flashes the find indicator once the document is frontmost).
 *
 * Opening a *different* document remounts the editor, so the jump waits for the
 * document store to report the expected file and for a view to exist — an
 * already-open file jumps on the very first frame.
 */
async function openMatch(path: string, from: number, to: number): Promise<void> {
  useFileBrowserStore.getState().setPreview(null)
  await openPath(path, useFileBrowserStore.getState().root)

  const key = pathKey(path)
  const deadline = Date.now() + JUMP_TIMEOUT_MS
  const attempt = () => {
    const { activeDocId, metas } = useDocStore.getState()
    const activePath = activeDocId ? (metas[activeDocId]?.path ?? null) : null
    const view = getActiveView()
    if (activePath !== null && pathKey(activePath) === key && view) {
      const max = view.state.doc.length
      const anchor = Math.min(from, max)
      const head = Math.min(Math.max(to, anchor), max)
      view.dispatch({
        selection: EditorSelection.range(anchor, head),
        scrollIntoView: true,
      })
      view.focus()
      return
    }
    if (Date.now() < deadline) requestAnimationFrame(attempt)
  }
  requestAnimationFrame(attempt)
}

const SCOPE_LABEL_NONE = 'File Scope'

export function FolderFind() {
  const state = useFolderFindStore()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<{ name: string | null } | null>(null)
  const savedScopes = useSettingsStore((s) => s.settings.folderFindSavedScopes)
  const persistedScope = useSettingsStore((s) => s.settings.folderFindSelectedScope)
  const includesHiddenFiles = useSettingsStore((s) => s.settings.folderFindIncludesHiddenFiles)
  const includesOtherFileTypes = useSettingsStore(
    (s) => s.settings.folderFindIncludesOtherFileTypes,
  )
  const usesRegex = useSettingsStore((s) => s.settings.folderFindUsesRegularExpression)
  const ignoresCase = useSettingsStore((s) => s.settings.folderFindIgnoresCase)
  const inputRef = useRef<HTMLInputElement>(null)
  const { openMenu } = useMenuHost()

  // a persisted name that no longer exists falls back to "no scope"
  const selectedScope = resolveSelectedScope(savedScopes, persistedScope)

  useEffect(() => {
    inputRef.current?.focus()
    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    const unsubResults = bridge.on(Push.folderSearchResults, (payload) => {
      const { files } = payload as FolderSearchResultsPayload
      useFolderFindStore.setState((s) => ({
        files: [...s.files, ...files],
        matchCount: s.matchCount + files.reduce((sum, f) => sum + f.matches.length, 0),
      }))
    })
    const unsubDone = bridge.on(Push.folderSearchDone, (payload) => {
      const done = payload as FolderSearchDonePayload
      useFolderFindStore.setState({
        running: false,
        finished: true,
        fileCount: done.fileCount,
        skippedCount: done.skippedCount ?? 0,
        unreadableCount: done.unreadableCount ?? 0,
        invalidScope: done.invalidScope === true,
        error: done.error ?? null,
      })
      // upstream beeps when it refuses to run rather than reporting zero results
      if (done.invalidScope === true) void cotInvoke(Invoke.appBeep)
    })
    return () => {
      unsubResults()
      unsubDone()
      void cotInvoke(Invoke.folderSearchCancel)
    }
  }, [])

  /**
   * Live match updates (upstream `FolderFinder.documentTextDidChange`): while
   * results are on screen every edit to an open document remaps that file's
   * ranges; an edit landing mid-search invalidates the run instead.
   */
  useEffect(() => {
    if (!state.finished && !state.running) return
    return onDocumentChange((docId, changes, docLength) => {
      if (!changes.empty && useFolderFindStore.getState().running) {
        cancelRunningSearch()
        return
      }
      const path = useDocStore.getState().metas[docId]?.path
      if (!path || changes.empty) return
      const files = useFolderFindStore.getState().files
      const next = remapFileResults(files, path, changes, docLength)
      if (next) useFolderFindStore.setState({ files: next })
    })
  }, [state.finished, state.running])

  const scopeMenuEntries = useCallback((): ResolvedMenuEntry[] => {
    const scopes = useSettingsStore.getState().settings.folderFindSavedScopes
    const current = resolveSelectedScope(
      scopes,
      useSettingsStore.getState().settings.folderFindSelectedScope,
    )
    const names = sortedScopeNames(scopes)
    const entries: ResolvedMenuEntry[] = [
      {
        kind: 'item',
        id: 'ff:hidden',
        title: 'Include Hidden Files',
        enabled: true,
        state: getSetting('folderFindIncludesHiddenFiles') ? 'on' : 'off',
        onSelect: () =>
          setSetting('folderFindIncludesHiddenFiles', !getSetting('folderFindIncludesHiddenFiles')),
      },
      {
        kind: 'item',
        id: 'ff:otherTypes',
        title: 'Include Other File Types',
        enabled: true,
        state: getSetting('folderFindIncludesOtherFileTypes') ? 'on' : 'off',
        onSelect: () =>
          setSetting(
            'folderFindIncludesOtherFileTypes',
            !getSetting('folderFindIncludesOtherFileTypes'),
          ),
      },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'ff:saveNamed',
        title: 'Save as Named Scope…',
        enabled: true,
        onSelect: () => setEditing({ name: null }),
      },
      {
        kind: 'item',
        id: 'ff:editScope',
        title: 'Edit File Scope…',
        enabled: current !== null,
        onSelect: () => setEditing({ name: current }),
      },
      {
        kind: 'item',
        id: 'ff:clearScope',
        title: 'Clear File Scope',
        enabled: current !== null,
        onSelect: () => setSetting('folderFindSelectedScope', null),
      },
    ]
    if (names.length > 0) {
      entries.push({ kind: 'separator' })
      for (const name of names) {
        entries.push({
          kind: 'item',
          id: `ff:scope:${name}`,
          title: name,
          enabled: true,
          state: name === current ? 'on' : 'off',
          onSelect: () => setSetting('folderFindSelectedScope', name),
        })
      }
      entries.push({ kind: 'separator' })
      entries.push({
        kind: 'item',
        id: 'ff:manageScopes',
        title: 'Manage Saved Scopes…',
        enabled: true,
        onSelect: () => setEditing({ name: current ?? names[0] ?? null }),
      })
    }
    return entries
  }, [])

  const openScopeMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect()
      openMenu({
        entries: scopeMenuEntries(),
        anchorRect: { x: rect.left, y: rect.bottom, width: rect.width, height: 0 },
        placement: 'below',
      })
    },
    [openMenu, scopeMenuEntries],
  )

  const scopeLabel = selectedScope ?? SCOPE_LABEL_NONE
  const searching = state.running

  return (
    <div className={styles.pane}>
      <div className={styles.searchRow}>
        <input
          ref={inputRef}
          type="search"
          className={styles.field}
          placeholder="Search in Folder"
          aria-label="Folder search pattern"
          value={state.query}
          onChange={(e) => {
            state.setQuery(e.target.value)
            cancelRunningSearch()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') startSearch()
          }}
        />
        <button type="button" className={styles.go} onClick={startSearch} aria-label="Search">
          {searching ? '…' : '⌕'}
        </button>
      </div>
      <div className={styles.optionsRow}>
        <OptionToggle
          label=".*"
          title="Regular expression"
          active={usesRegex}
          onToggle={() => setSetting('folderFindUsesRegularExpression', !usesRegex)}
        />
        <OptionToggle
          label="Aa"
          title="Ignore case"
          active={ignoresCase}
          onToggle={() => setSetting('folderFindIgnoresCase', !ignoresCase)}
        />
        <button
          type="button"
          className={
            selectedScope ? `${styles.scopeButton} ${styles.scopeButtonActive}` : styles.scopeButton
          }
          title="File scope"
          aria-label="File scope"
          aria-haspopup="menu"
          onClick={openScopeMenu}
        >
          {scopeLabel} ▾
        </button>
      </div>
      {/* upstream keeps these two inside the File Scope menu; the sidebar also
          shows them inline so the search corpus is visible without a click */}
      <div className={styles.scopeToggles}>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={includesHiddenFiles}
            onChange={(e) => setSetting('folderFindIncludesHiddenFiles', e.target.checked)}
          />
          Hidden files
        </label>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={includesOtherFileTypes}
            onChange={(e) => setSetting('folderFindIncludesOtherFileTypes', e.target.checked)}
          />
          Other file types
        </label>
      </div>
      <div className={styles.results} role="tree" aria-label="Search Results">
        {state.files.map((file) => {
          const name = file.path.split(/[\\/]/).pop() ?? file.path
          const isOpen = expanded[file.path] ?? true
          return (
            <div key={file.path}>
              <div
                className={styles.fileRow}
                role="treeitem"
                aria-expanded={isOpen}
                aria-label={name}
                title={file.path}
                onClick={() => setExpanded((e) => ({ ...e, [file.path]: !isOpen }))}
              >
                <span className={isOpen ? `${styles.chevron} ${styles.chevronOpen}` : styles.chevron}>
                  ▸
                </span>
                <MiddleTruncatedLabel className={styles.fileName} text={name} />
                <span className={styles.count}>{file.matches.length}</span>
              </div>
              {isOpen
                ? file.matches.map((match, index) => (
                    <div
                      key={index}
                      className={styles.matchRow}
                      role="treeitem"
                      title={`Line ${match.line}`}
                      onClick={() => void openMatch(file.path, match.from, match.to)}
                    >
                      <span className={styles.lineNo}>{match.line}</span>
                      <span className={styles.lineText}>{match.lineText.trim() || ' '}</span>
                    </div>
                  ))
                : null}
            </div>
          )
        })}
        {state.finished && state.files.length === 0 && !state.error && !state.invalidScope ? (
          <p className={styles.empty}>No matches</p>
        ) : null}
      </div>
      <div className={styles.footer} aria-live="polite">
        {state.invalidScope
          ? `The file scope “${selectedScope ?? 'selected'}” contains an invalid rule, so no files were searched.`
          : state.error
            ? state.error
            : searching
              ? 'Searching in folder…'
              : state.finished
                ? resultSummaryMessage(state)
                : ''}
      </div>
      {editing ? (
        <FileScopeEditor initialName={editing.name} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  )
}

function OptionToggle({
  label,
  title,
  active,
  onToggle,
}: {
  label: string
  title: string
  active: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      className={active ? `${styles.option} ${styles.optionActive}` : styles.option}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onClick={onToggle}
    >
      {label}
    </button>
  )
}
