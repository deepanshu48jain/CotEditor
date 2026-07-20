import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Invoke, Push } from '@shared/ipc/channels'
import type {
  FolderSearchDonePayload,
  FolderSearchFileResult,
  FolderSearchResultsPayload,
} from '@shared/ipc/channels'
import { cotInvoke } from '@renderer/app/useWindowState'
import { getSetting, setSetting } from '@renderer/app/stores/settingsStore'
import { useFileBrowserStore } from '@renderer/app/stores/fileBrowserStore'
import { openPath } from '@renderer/app/documentCommands'
import { getActiveView } from '@renderer/editor/activeView'
import { EditorSelection } from '@codemirror/state'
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
  void cotInvoke(Invoke.folderSearchStart, {
    root,
    pattern: query,
    usesRegex: getSetting('folderFindUsesRegularExpression'),
    ignoresCase: getSetting('folderFindIgnoresCase'),
    includesHiddenFiles: getSetting('folderFindIncludesHiddenFiles'),
    includesOtherFileTypes: getSetting('folderFindIncludesOtherFileTypes'),
  })
}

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
  const inputRef = useRef<HTMLInputElement>(null)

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
