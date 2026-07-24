import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  FolderSearchDonePayload,
  FolderSearchFileResult,
  FolderSearchResultsPayload,
} from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { openPath } from '@renderer/app/documentCommands'
import { getActiveView } from '@renderer/editor/activeView'
import { EditorSelection } from '@codemirror/state'
import { FileScopeEditor } from './FileScopeEditor'
import styles from './FolderFind.module.css'

/**
 * Find in Folder (upstream 7.1): the sidebar's search pane. Results stream in
 * grouped by file; clicking a match opens the document and selects the range.
 */

interface FolderFindState {
  query: string
  running: boolean
  files: FolderSearchFileResult[]
  matchCount: number
  fileCount: number
  finished: boolean
  error: string | null
  setQuery: (query: string) => void
}

export const useFolderFindStore = create<FolderFindState>((set) => ({
  query: '',
  running: false,
  files: [],
  matchCount: 0,
  fileCount: 0,
  finished: false,
  error: null,
  setQuery: (query) => set({ query }),
}))

function startSearch(): void {
  const root = useFileBrowserStore.getState().root
  const { query } = useFolderFindStore.getState()
  if (!root || query.trim().length === 0) return
  useFolderFindStore.setState({
    running: true,
    files: [],
    matchCount: 0,
    fileCount: 0,
    finished: false,
    error: null,
  })
  const selectedName = getSetting('folderFindSelectedScope')
  const scope = selectedName
    ? getSetting('fileScopes').find((s) => s.name === selectedName) ?? null
    : null
  void cotInvoke(Invoke.folderSearchStart, {
    root,
    pattern: query,
    usesRegex: getSetting('folderFindUsesRegularExpression'),
    ignoresCase: getSetting('folderFindIgnoresCase'),
    includesHiddenFiles: getSetting('folderFindIncludesHiddenFiles'),
    includesOtherFileTypes: getSetting('folderFindIncludesOtherFileTypes'),
    scope,
  })
}

/** sentinel select values (scope options use an `s:` prefix, so these can't collide) */
const NONE_VALUE = ''
const EDIT_VALUE = '__edit_scopes__'

/** open a match's file and select the range once the editor mounts */
async function openMatch(path: string, from: number, to: number): Promise<void> {
  useFileBrowserStore.getState().setPreview(null)
  await openPath(path, useFileBrowserStore.getState().root)
  window.setTimeout(() => {
    const view = getActiveView()
    if (!view) return
    const max = view.state.doc.length
    const anchor = Math.min(from, max)
    const head = Math.min(to, max)
    view.dispatch({
      selection: EditorSelection.range(anchor, head),
      scrollIntoView: true,
    })
    view.focus()
  }, 150)
}

export function FolderFind() {
  const state = useFolderFindStore()
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [editorOpen, setEditorOpen] = useState(false)
  const fileScopes = useSettingsStore((s) => s.settings.fileScopes)
  const persistedScope = useSettingsStore((s) => s.settings.folderFindSelectedScope)
  const inputRef = useRef<HTMLInputElement>(null)

  // resolve the persisted choice; a name that no longer exists falls back to None
  const selectedScope =
    persistedScope && fileScopes.some((s) => s.name === persistedScope) ? persistedScope : null

  const onScopeChange = (value: string) => {
    if (value === EDIT_VALUE) {
      setEditorOpen(true)
      return // opening the editor must not change the persisted choice
    }
    setSetting('folderFindSelectedScope', value === NONE_VALUE ? null : value.slice(2))
  }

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
        error: done.error ?? null,
      })
    })
    return () => {
      unsubResults()
      unsubDone()
      void cotInvoke(Invoke.folderSearchCancel)
    }
  }, [])

  const toggleOption = (key: 'folderFindUsesRegularExpression' | 'folderFindIgnoresCase') => {
    setSetting(key, !getSetting(key))
  }

  return (
    <div className={styles.pane}>
      <div className={styles.searchRow}>
        <input
          ref={inputRef}
          type="search"
          className={styles.field}
          placeholder="Find in folder"
          aria-label="Folder search pattern"
          value={state.query}
          onChange={(e) => state.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') startSearch()
          }}
        />
        <button type="button" className={styles.go} onClick={startSearch} aria-label="Search">
          {state.running ? '…' : '⌕'}
        </button>
      </div>
      <div className={styles.optionsRow}>
        <OptionToggle
          label=".*"
          title="Regular expression"
          settingKey="folderFindUsesRegularExpression"
          onToggle={toggleOption}
        />
        <OptionToggle
          label="Aa"
          title="Ignore case"
          settingKey="folderFindIgnoresCase"
          onToggle={toggleOption}
        />
        <select
          className={styles.scope}
          title="File scope"
          aria-label="File scope"
          value={selectedScope ? `s:${selectedScope}` : NONE_VALUE}
          onChange={(e) => onScopeChange(e.target.value)}
        >
          <option value={NONE_VALUE}>None</option>
          {fileScopes.map((s) => (
            <option key={s.name} value={`s:${s.name}`}>
              {s.name}
            </option>
          ))}
          <option disabled>──────────</option>
          <option value={EDIT_VALUE}>Edit Scopes…</option>
        </select>
        <span className={styles.status} aria-live="polite">
          {state.error
            ? state.error
            : state.finished
              ? `${state.matchCount.toLocaleString()} matches in ${state.files.length} files`
              : state.running
                ? 'Searching…'
                : ''}
        </span>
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
                title={file.path}
                onClick={() => setExpanded((e) => ({ ...e, [file.path]: !isOpen }))}
              >
                <span className={isOpen ? `${styles.chevron} ${styles.chevronOpen}` : styles.chevron}>
                  ▸
                </span>
                <span className={styles.fileName}>{name}</span>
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
        {state.finished && state.files.length === 0 && !state.error ? (
          <p className={styles.empty}>No matches</p>
        ) : null}
      </div>
      {editorOpen ? <FileScopeEditor onClose={() => setEditorOpen(false)} /> : null}
    </div>
  )
}

function OptionToggle({
  label,
  title,
  settingKey,
  onToggle,
}: {
  label: string
  title: string
  settingKey: 'folderFindUsesRegularExpression' | 'folderFindIgnoresCase'
  onToggle: (key: 'folderFindUsesRegularExpression' | 'folderFindIgnoresCase') => void
}) {
  const [, force] = useState(0)
  const active = getSetting(settingKey)
  return (
    <button
      type="button"
      className={active ? `${styles.option} ${styles.optionActive}` : styles.option}
      title={title}
      aria-pressed={active}
      onClick={() => {
        onToggle(settingKey)
        force((n) => n + 1)
      }}
    >
      {label}
    </button>
  )
}
