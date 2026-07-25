import { useEffect, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Push, type FindFieldStrings, type FindResultItem, type FindResultReport } from '@shared/ipc/channels'
import { Cmd } from '@renderer/commands/commandIds'
import { registerCommands } from '@renderer/commands/registry'
import { installKeymap } from '@renderer/commands/keymap'
import { initSettingsStore, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { useWindowState } from '@renderer/app/useWindowState'
import { Popover } from '@renderer/ui/Popover/Popover'
import { TrafficLights } from '@renderer/shell/TrafficLights'
import { FindPanelForm, ChevronIcon } from './FindPanelForm'
import { setFindOption, type FindOptionKey } from './findStore'
import {
  cancelPanelTimers,
  hideFindPanel,
  scheduleFieldStringSync,
  scheduleIncrementalFind,
  sendFindExecute,
  useFindPanelStore,
} from './findPanelStore'
import formStyles from './FindPanel.module.css'
import styles from './FindPanelWindow.module.css'

/**
 * Root of the DETACHED Find & Replace panel window — the port of CotEditor's
 * floating find NSPanel (`FindPanelController`). It lives outside the document
 * windows, floats above them, and always acts on whichever document window is
 * frontmost: every action goes out as `find:execute`, main routes it to the
 * frontmost document window as `find:perform`, and the outcome comes back as
 * `find:result`.
 *
 * The window is frameless, so the title band is the drag handle
 * (`-webkit-app-region: drag`) and every control opts out of it again.
 */

export function FindPanelWindow() {
  useWindowState()

  const findString = useFindPanelStore((s) => s.findString)
  const replaceString = useFindPanelStore((s) => s.replaceString)
  const result = useFindPanelStore((s) => s.result)
  const resultItems = useFindPanelStore((s) => s.resultItems)
  const notFoundToken = useFindPanelStore((s) => s.notFoundToken)
  const focusToken = useFindPanelStore((s) => s.focusToken)

  const [gearAnchor, setGearAnchor] = useState<DOMRect | null>(null)

  useEffect(() => {
    initSettingsStore()
    const store = useFindPanelStore.getState()

    // the panel has no menu bar of its own: bind the find chords to the same
    // command ids the document window uses, then let the shared keymap resolve
    // them (so user key-binding overrides apply here too)
    const disposeCommands = registerCommands({
      [Cmd.find.find]: { run: () => useFindPanelStore.getState().requestFocus() },
      [Cmd.find.findNext]: { run: () => sendFindExecute('find-next') },
      [Cmd.find.findPrevious]: { run: () => sendFindExecute('find-previous') },
      [Cmd.find.findAll]: { run: () => sendFindExecute('find-all') },
      [Cmd.find.selectAllMatches]: { run: () => sendFindExecute('select-all-matches') },
      [Cmd.find.replace]: { run: () => sendFindExecute('replace') },
      [Cmd.find.replaceAndFindNext]: { run: () => sendFindExecute('replace-and-find') },
      [Cmd.find.replaceAll]: { run: () => sendFindExecute('replace-all') },
      [Cmd.find.highlightAll]: { run: () => sendFindExecute('highlight-all') },
      [Cmd.find.removeHighlights]: { run: () => sendFindExecute('unhighlight') },
    })
    const disposeKeymap = installKeymap()

    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    const unsubResult = bridge.on(Push.findResult, (payload) => {
      store.applyResult(payload as FindResultReport)
    })
    const unsubFields = bridge.on(Push.findFieldChanged, (payload) => {
      store.applyFieldStrings(payload as FindFieldStrings)
    })

    return () => {
      disposeCommands()
      disposeKeymap()
      unsubResult()
      unsubFields()
      cancelPanelTimers()
    }
  }, [])

  // becoming the key window focuses the find field, like CotEditor's find panel
  // (but never steals focus from a control the user just clicked)
  useEffect(() => {
    const onFocus = () => {
      const active = document.activeElement
      if (active !== null && active !== document.body) return
      useFindPanelStore.getState().requestFocus()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const onFindChange = (value: string) => {
    useFindPanelStore.getState().setFindString(value)
    scheduleFieldStringSync()
    scheduleIncrementalFind()
  }

  const onReplaceChange = (value: string) => {
    useFindPanelStore.getState().setReplaceString(value)
    scheduleFieldStringSync()
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    const store = useFindPanelStore.getState()
    // Esc collapses the result list first when one is up, then closes the panel
    if (store.resultItems !== null) store.hideResults()
    else hideFindPanel()
  }

  const summary = result?.summary ?? ''
  const isReplaceSummary = summary.endsWith('replaced')
  const notFound = result !== null && result.count === 0
  const badge = summary.length > 0 ? summary : null

  return (
    // Esc is handled here rather than on window, so it does not also reach an
    // open popover/menu (they portal outside this subtree and close themselves)
    <div
      className={styles.window}
      role="dialog"
      aria-label="Find & Replace"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className={styles.header}>
        {/* a real macOS title bar: only Close is live on a utility panel, and
            closing hides the panel rather than destroying its window */}
        <div className={styles.lights}>
          <TrafficLights onClose={() => hideFindPanel()} disabled={{ minimize: true, zoom: true }} />
        </div>
        <span className={styles.title}>Find &amp; Replace</span>
      </div>

      <FindPanelForm
        findString={findString}
        replaceString={replaceString}
        onFindChange={onFindChange}
        onReplaceChange={onReplaceChange}
        onSubmit={(backward) => sendFindExecute(backward ? 'find-previous' : 'find-next')}
        onFindNext={() => sendFindExecute('find-next')}
        onFindPrevious={() => sendFindExecute('find-previous')}
        onFindAll={() => sendFindExecute('find-all')}
        onHighlightAll={() => sendFindExecute('highlight-all')}
        onSelectAllMatches={() => sendFindExecute('select-all-matches')}
        onReplace={() => sendFindExecute('replace')}
        onReplaceAll={() => sendFindExecute('replace-all')}
        findBadge={isReplaceSummary ? null : badge}
        findBadgeDanger={notFound}
        replaceBadge={isReplaceSummary ? badge : null}
        notFoundToken={notFoundToken}
        focusToken={focusToken}
        optionsAccessory={
          <button
            type="button"
            className={styles.gearButton}
            title="Show advanced find options"
            aria-label="Find options"
            data-popover-anchor
            onClick={(event) =>
              setGearAnchor(
                gearAnchor === null ? event.currentTarget.getBoundingClientRect() : null,
              )
            }
          >
            <GearIcon />
          </button>
        }
      />

      {/* the result count lives in the field badge only — upstream shows it
          once, inside the find/replace field it belongs to */}
      {resultItems !== null ? (
        <ResultList items={resultItems} onHide={() => useFindPanelStore.getState().hideResults()} />
      ) : null}

      {gearAnchor !== null ? (
        <FindOptionsMenu anchor={gearAnchor} onClose={() => setGearAnchor(null)} />
      ) : null}
    </div>
  )
}

// MARK: Gear menu (absorbs the former Settings ▸ Find pane)

function GearIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="4.8" cy="8" r="0.9" fill="currentColor" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" />
      <circle cx="11.2" cy="8" r="0.9" fill="currentColor" />
    </svg>
  )
}

function OptionCheck({ label, optionKey }: { label: string; optionKey: FindOptionKey }) {
  const value = useSettingsStore((s) => s.settings[optionKey])
  return (
    <label className={styles.gearCheck}>
      <input
        type="checkbox"
        checked={value}
        onChange={(event) => setFindOption(optionKey, event.target.checked)}
      />
      {label}
    </label>
  )
}

/**
 * The panel's gear menu (CotEditor's `FindSettingsView`). It owns every find
 * option that is not one of the three inline toggles, which is why the Settings
 * window no longer needs a Find pane — the options are still the same
 * UserDefaults-backed settings keys.
 */
function FindOptionsMenu({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  return (
    <Popover anchorRect={anchor} placement="below" onClose={onClose}>
      <div className={styles.gearMenu}>
        <div className={styles.gearTitle}>Find Options</div>
        <OptionCheck label="Wrap search around" optionKey="findIsWrap" />
        <OptionCheck label="Search incrementally" optionKey="findSearchesIncrementally" />
        <div className={styles.gearSection}>Textual Search</div>
        <OptionCheck label="Match only whole words" optionKey="findMatchesFullWord" />
        <OptionCheck label="Distinguish characters strictly" optionKey="findTextIsLiteralSearch" />
        <OptionCheck label="Ignore diacritical marks" optionKey="findTextIgnoresDiacriticMarks" />
        <OptionCheck label="Ignore width differences" optionKey="findTextIgnoresWidth" />
        <div className={styles.gearSection}>Regular Expression Search</div>
        <OptionCheck label="Dot matches line separators" optionKey="findRegexIsSingleline" />
        <OptionCheck label="Anchors match lines" optionKey="findRegexIsMultiline" />
        <OptionCheck label="Use Unicode word boundaries" optionKey="findRegexUsesUnicodeBoundaries" />
        <OptionCheck
          label="Unescape replacement text"
          optionKey="findRegexUnescapesReplacementString"
        />
      </div>
    </Popover>
  )
}

// MARK: Result list (FindPanelResultView, attached to the panel upstream)

function ResultList({ items, onHide }: { items: FindResultItem[]; onHide: () => void }) {
  const fontSize = useSettingsStore((s) => s.settings.findResultViewFontSize)
  return (
    <div className={`${formStyles.results} ${styles.resultsBody}`}>
      <div className={formStyles.resultsHeader}>
        <button
          type="button"
          className={formStyles.resultsClose}
          title="Close find result"
          aria-label="Close find result"
          onClick={onHide}
        >
          <ChevronIcon direction="up" />
        </button>
        <span>
          Found {items.length} {items.length === 1 ? 'match' : 'matches'}
        </span>
      </div>
      <div className={formStyles.resultsScroll} style={{ fontSize: `${fontSize}px` }}>
        <table className={formStyles.resultsTable}>
          <thead>
            <tr>
              <th className={formStyles.lineCell}>Line</th>
              <th>Matched Text</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr
                key={`${item.from}:${index}`}
                className={formStyles.resultRow}
                onClick={() =>
                  sendFindExecute('jump-to', {
                    from: item.from,
                    to: item.to,
                    ...(item.path !== undefined ? { path: item.path } : {}),
                  })
                }
              >
                <td className={formStyles.lineCell}>{item.line}</td>
                <td className={formStyles.textCell}>{item.lineText}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
