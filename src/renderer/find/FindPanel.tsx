import { Fragment, useEffect, useRef, useState } from 'react'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { Popover } from '@renderer/ui/Popover/Popover'
import { getSetting, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { RESULT_HUE_COUNT, type FindResultItem } from './findModel'
import { setFindOption, useFindStore, type FindOptionKey } from './findStore'
import {
  findAll,
  findNext,
  findPrevious,
  highlightAll,
  jumpToResult,
  replaceAll,
  replaceAndFindNext,
  scheduleIncrementalSearch,
  selectAllMatches,
} from './findController'
import styles from './FindPanel.module.css'

/**
 * The Find & Replace panel, a faithful HTML rendition of CotEditor's find
 * window (FindPanelFieldView / FindPanelButtonView / FindPanelResultView).
 *
 * DOCUMENTED DEVIATION from the macOS original: CotEditor's find panel is a
 * separate NSPanel window; here it is a floating, draggable overlay INSIDE the
 * document window (Electron child windows cannot share the app's menu/command
 * focus model cheaply). It defaults to the top-right corner and remembers its
 * dragged position in the find store for the session.
 */

// MARK: Icons

function MagnifierIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <circle cx="6.5" cy="6.5" r="4.3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <line
        x1="9.9"
        y1="9.9"
        x2="13.6"
        y2="13.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
      <path
        d="M2.2 13.8l.9-3.6 8.3-8.3a1.3 1.3 0 0 1 1.9 0l.8.8a1.3 1.3 0 0 1 0 1.9l-8.3 8.3-3.6.9z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ChevronIcon({ direction }: { direction: 'left' | 'right' | 'up' | 'down' }) {
  const paths = {
    left: 'M10 3 5 8l5 5',
    right: 'M6 3l5 5-5 5',
    up: 'M3 10l5-5 5 5',
    down: 'M3 6l5 5 5-5',
  }
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden>
      <path
        d={paths[direction]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// MARK: Regex quick reference (RegularExpressionReferenceView)

interface RegexDefinition {
  term: string
  description: string
}

const REGEX_CHARACTERS: RegexDefinition[] = [
  { term: '.', description: 'any character' },
  { term: '\\R', description: 'new line character' },
  { term: '\\t', description: 'tab character' },
  { term: '\\w', description: 'word character' },
  { term: '\\s', description: 'whitespace character' },
  { term: '\\S', description: 'non-whitespace character' },
  { term: '\\d', description: 'decimal number' },
  { term: '[A-Z]', description: 'any character in range A to Z' },
  { term: '[^A-Z]', description: 'any character not in range A to Z' },
]

const REGEX_ANCHORS: RegexDefinition[] = [
  { term: '^', description: 'beginning of the line' },
  { term: '$', description: 'end of the line' },
  { term: '\\b', description: 'word boundary' },
]

const REGEX_QUANTIFIERS: RegexDefinition[] = [
  { term: '?', description: '1 or 0 times' },
  { term: '*', description: '0 or more times' },
  { term: '+', description: '1 or more times' },
  { term: '{n,m}', description: 'at least n but not more than m times' },
  { term: '{n,}', description: 'at least n times' },
  { term: '{,n}', description: 'at least 0 but not more than n times' },
  { term: '{n}', description: 'n times' },
]

const REGEX_EXTENDED_GROUPS: RegexDefinition[] = [
  { term: '(?=subexp)', description: 'look-ahead' },
  { term: '(?<=subexp)', description: 'look-behind' },
]

const REGEX_BACK_REFERENCE: RegexDefinition[] = [{ term: '$1', description: 'first match' }]

function RegexSection({ title, items }: { title: string; items: RegexDefinition[] }) {
  return (
    <div className={styles.regexSection}>
      <h4>{title}</h4>
      {items.map((item) => (
        <Fragment key={item.term}>
          <span className={styles.regexTerm}>{item.term}</span>
          <span>{item.description}</span>
        </Fragment>
      ))}
    </div>
  )
}

function RegexReferencePopover({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  return (
    <Popover anchorRect={anchor} placement="below" onClose={onClose}>
      <div>
        <div className={styles.popoverTitle}>Basic Regular Expression Syntax</div>
        <div className={styles.regexReference}>
          <div className={styles.regexColumn}>
            <RegexSection title="Characters" items={REGEX_CHARACTERS} />
            <RegexSection title="Anchors" items={REGEX_ANCHORS} />
          </div>
          <div className={styles.regexColumn}>
            <RegexSection title="Quantifiers" items={REGEX_QUANTIFIERS} />
            <RegexSection title="Extended Groups" items={REGEX_EXTENDED_GROUPS} />
            <RegexSection title="Back Reference" items={REGEX_BACK_REFERENCE} />
          </div>
        </div>
        <p className={styles.regexNote}>The syntax conforms to the ICU Regular Expressions specifications.</p>
      </div>
    </Popover>
  )
}

// MARK: Advanced options popover (FindSettingsView)

function OptionCheck({ label, optionKey }: { label: string; optionKey: FindOptionKey }) {
  const value = useSettingsStore((s) => s.settings[optionKey])
  return (
    <label className={styles.check}>
      <input
        type="checkbox"
        checked={value}
        onChange={(event) => setFindOption(optionKey, event.target.checked)}
      />
      {label}
    </label>
  )
}

function AdvancedOptionsPopover({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  return (
    <Popover anchorRect={anchor} placement="below" onClose={onClose}>
      <div className={styles.advanced}>
        <div className={styles.popoverTitle}>Advanced Find Options</div>
        <OptionCheck label="Wrap search around" optionKey="findIsWrap" />
        <OptionCheck label="Search incrementally" optionKey="findSearchesIncrementally" />
        <div className={styles.sectionTitle}>Textual Search</div>
        <OptionCheck label="Match only whole words" optionKey="findMatchesFullWord" />
        <OptionCheck label="Distinguish characters strictly" optionKey="findTextIsLiteralSearch" />
        <OptionCheck label="Ignore diacritical marks" optionKey="findTextIgnoresDiacriticMarks" />
        <OptionCheck label="Ignore width differences" optionKey="findTextIgnoresWidth" />
        <div className={styles.sectionTitle}>Regular Expression Search</div>
        <OptionCheck label="Dot matches line separators" optionKey="findRegexIsSingleline" />
        <OptionCheck label="Anchors match lines" optionKey="findRegexIsMultiline" />
        <OptionCheck label="Use Unicode word boundaries" optionKey="findRegexUsesUnicodeBoundaries" />
        <OptionCheck label="Unescape replacement text" optionKey="findRegexUnescapesReplacementString" />
      </div>
    </Popover>
  )
}

// MARK: Field

interface PanelFieldProps {
  value: string
  placeholder: string
  icon: 'search' | 'pencil'
  badge: string | null
  badgeDanger?: boolean
  flash?: boolean
  historyKey: 'findHistory' | 'replaceHistory'
  historyTitle: string
  clearHistoryTitle: string
  fieldRef?: React.RefObject<HTMLTextAreaElement | null>
  onChange: (value: string) => void
  /** Enter (Shift reverses); when absent Enter falls through to the textarea */
  onSubmit?: (backward: boolean) => void
}

function PanelField(props: PanelFieldProps) {
  const { openMenu } = useMenuHost()
  const rows = Math.min(3, Math.max(1, props.value.split('\n').length))

  const openHistoryMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const anchor = event.currentTarget.getBoundingClientRect()
    const history = getSetting(props.historyKey)
    const entries: ResolvedMenuEntry[] = []
    if (history.length > 0) {
      entries.push({ kind: 'header', title: props.historyTitle })
      history.forEach((value, index) => {
        entries.push({
          kind: 'item',
          id: `${props.historyKey}:${index}`,
          title: value.length <= 64 ? value : `${value.slice(0, 64)}…`,
          enabled: true,
          onSelect: () => props.onChange(value),
        })
      })
      entries.push({ kind: 'separator' })
    }
    entries.push({
      kind: 'item',
      id: `${props.historyKey}:clear`,
      title: props.clearHistoryTitle,
      enabled: history.length > 0,
      onSelect: () => setSetting(props.historyKey, []),
    })
    openMenu({ entries, anchorRect: anchor, placement: 'below' })
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter') return
    if (event.altKey) {
      // Alt+Enter inserts a line break into the (multiline) pattern
      event.preventDefault()
      const element = event.currentTarget
      element.setRangeText('\n', element.selectionStart, element.selectionEnd, 'end')
      props.onChange(element.value)
      return
    }
    if (props.onSubmit) {
      event.preventDefault()
      props.onSubmit(event.shiftKey)
    }
  }

  return (
    <div className={props.flash ? `${styles.field} ${styles.fieldFlash}` : styles.field}>
      <button
        type="button"
        className={styles.iconButton}
        title={props.historyTitle}
        aria-label={props.historyTitle}
        data-menu-anchor
        onClick={openHistoryMenu}
      >
        {props.icon === 'search' ? <MagnifierIcon /> : <PencilIcon />}
      </button>
      <textarea
        ref={props.fieldRef}
        className={styles.textarea}
        rows={rows}
        value={props.value}
        placeholder={props.placeholder}
        spellCheck={false}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className={styles.accessory}>
        {props.badge !== null ? (
          <span
            className={
              props.badgeDanger === true ? `${styles.badge} ${styles.badgeNotFound}` : styles.badge
            }
          >
            {props.badge}
          </span>
        ) : null}
        {props.value.length > 0 ? (
          <button
            type="button"
            className={styles.clearButton}
            title="Clear"
            aria-label="Clear"
            onClick={() => props.onChange('')}
          >
            ×
          </button>
        ) : null}
      </div>
    </div>
  )
}

// MARK: Result list (FindPanelResultView)

function ResultList() {
  const items = useFindStore((s) => s.resultItems)
  const hideResults = useFindStore((s) => s.hideResults)
  const fontSize = useSettingsStore((s) => s.settings.findResultViewFontSize)
  return (
    <div className={styles.results}>
      <div className={styles.resultsHeader}>
        <button
          type="button"
          className={styles.resultsClose}
          title="Close find result"
          aria-label="Close find result"
          onClick={hideResults}
        >
          <ChevronIcon direction="up" />
        </button>
        <span>Found {items.length} {items.length === 1 ? 'match' : 'matches'}</span>
      </div>
      <div className={styles.resultsScroll} style={{ fontSize: `${fontSize}px` }}>
        <table className={styles.resultsTable}>
          <thead>
            <tr>
              <th className={styles.lineCell}>Line</th>
              <th>Matched Text</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <ResultRow key={item.id} item={item} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ResultRow({ item }: { item: FindResultItem }) {
  return (
    <tr className={styles.resultRow} onClick={() => jumpToResult(item.from, item.to)}>
      <td className={styles.lineCell}>{item.lineNumber}</td>
      <td className={styles.textCell}>
        {item.segments.map((segment, index) =>
          segment.group === null ? (
            <span key={index}>{segment.text}</span>
          ) : (
            <span key={index} className={styles[`g${segment.group % RESULT_HUE_COUNT}`]}>
              {segment.text}
            </span>
          ),
        )}
      </td>
    </tr>
  )
}

// MARK: Panel

export function FindPanel() {
  const visible = useFindStore((s) => s.panelVisible)
  if (!visible) return null
  return <PanelBody />
}

function PanelBody() {
  const findString = useFindStore((s) => s.findString)
  const replaceString = useFindStore((s) => s.replaceString)
  const setFindString = useFindStore((s) => s.setFindString)
  const setReplaceString = useFindStore((s) => s.setReplaceString)
  const lastResult = useFindStore((s) => s.lastResult)
  const resultVisible = useFindStore((s) => s.resultVisible)
  const position = useFindStore((s) => s.panelPosition)
  const focusToken = useFindStore((s) => s.focusToken)
  const notFoundToken = useFindStore((s) => s.notFoundToken)

  const usesRegex = useSettingsStore((s) => s.settings.findUsesRegularExpression)
  const ignoresCase = useSettingsStore((s) => s.settings.findIgnoresCase)
  const inSelection = useSettingsStore((s) => s.settings.findInSelection)

  const { openMenu } = useMenuHost()
  const panelRef = useRef<HTMLDivElement>(null)
  const findFieldRef = useRef<HTMLTextAreaElement>(null)
  const [flash, setFlash] = useState(false)
  const [advancedAnchor, setAdvancedAnchor] = useState<DOMRect | null>(null)
  const [regexRefAnchor, setRegexRefAnchor] = useState<DOMRect | null>(null)

  // find.find while open re-focuses and selects the find field
  useEffect(() => {
    findFieldRef.current?.focus()
    findFieldRef.current?.select()
  }, [focusToken])

  // the "beep": brief red flash of the find field
  useEffect(() => {
    if (notFoundToken === 0) return
    setFlash(true)
    const timer = window.setTimeout(() => setFlash(false), 600)
    return () => window.clearTimeout(timer)
  }, [notFoundToken])

  const onFindChange = (value: string) => {
    setFindString(value)
    scheduleIncrementalSearch()
  }

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    const store = useFindStore.getState()
    if (store.resultVisible) store.hideResults()
    else store.hidePanel()
  }

  // drag by the title bar; position is remembered in the store for the session
  const onTitlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button') !== null) return
    const panel = panelRef.current
    if (panel === null) return
    const rect = panel.getBoundingClientRect()
    const offsetX = event.clientX - rect.left
    const offsetY = event.clientY - rect.top
    const onMove = (moveEvent: PointerEvent) => {
      const left = Math.min(
        Math.max(moveEvent.clientX - offsetX, 4),
        Math.max(4, window.innerWidth - rect.width - 4),
      )
      const top = Math.min(
        Math.max(moveEvent.clientY - offsetY, 4),
        Math.max(4, window.innerHeight - 32),
      )
      useFindStore.getState().setPanelPosition({ left, top })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const openFindAllMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    openMenu({
      entries: [
        {
          kind: 'item',
          id: 'findPanel.highlightAll',
          title: 'Highlight All',
          enabled: true,
          onSelect: () => highlightAll(),
        },
        {
          kind: 'item',
          id: 'findPanel.selectAll',
          title: 'Select All',
          enabled: true,
          onSelect: () => selectAllMatches(),
        },
      ],
      anchorRect: event.currentTarget.getBoundingClientRect(),
      placement: 'below',
    })
  }

  const findBadge =
    lastResult !== null && lastResult.action === 'find' && findString.length > 0
      ? lastResult.count > 0
        ? `${lastResult.count} found`
        : 'Not found'
      : null
  const replaceBadge =
    lastResult !== null && lastResult.action === 'replace' ? `${lastResult.count} replaced` : null

  return (
    <div
      ref={panelRef}
      className={styles.panel}
      style={position !== null ? { left: position.left, top: position.top, right: 'auto' } : undefined}
      role="dialog"
      aria-label="Find & Replace"
      onKeyDown={onPanelKeyDown}
    >
      <div className={styles.titleBar} onPointerDown={onTitlePointerDown}>
        <button
          type="button"
          className={styles.closeButton}
          title="Close"
          aria-label="Close"
          onClick={() => useFindStore.getState().hidePanel()}
        >
          ×
        </button>
        <span className={styles.title}>Find &amp; Replace</span>
      </div>

      <div className={styles.body}>
        <PanelField
          value={findString}
          placeholder="Find"
          icon="search"
          badge={findBadge}
          badgeDanger={lastResult !== null && lastResult.count === 0}
          flash={flash}
          historyKey="findHistory"
          historyTitle="Recent Searches"
          clearHistoryTitle="Clear Recent Searches"
          fieldRef={findFieldRef}
          onChange={onFindChange}
          onSubmit={(backward) => (backward ? findPrevious(false) : findNext(false))}
        />
        <PanelField
          value={replaceString}
          placeholder="Replace with"
          icon="pencil"
          badge={replaceBadge}
          historyKey="replaceHistory"
          historyTitle="Recent Replacements"
          clearHistoryTitle="Clear Recent Replacements"
          onChange={setReplaceString}
        />

        <div className={styles.options}>
          <span className={styles.regexGroup}>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={usesRegex}
                onChange={(event) => setFindOption('findUsesRegularExpression', event.target.checked)}
              />
              Regular Expression
            </label>
            <button
              type="button"
              className={styles.helpButton}
              title="Show quick reference for regular expression syntax."
              aria-label="Regular expression quick reference"
              data-popover-anchor
              onClick={(event) =>
                setRegexRefAnchor(
                  regexRefAnchor === null ? event.currentTarget.getBoundingClientRect() : null,
                )
              }
            >
              ?
            </button>
          </span>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={ignoresCase}
              onChange={(event) => setFindOption('findIgnoresCase', event.target.checked)}
            />
            Ignore Case
          </label>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={inSelection}
              onChange={(event) => setFindOption('findInSelection', event.target.checked)}
            />
            In Selection
          </label>
          <span className={styles.optionsSpacer} />
          <button
            type="button"
            className={styles.iconButton}
            title="Show advanced options"
            aria-label="Advanced options"
            data-popover-anchor
            onClick={(event) =>
              setAdvancedAnchor(
                advancedAnchor === null ? event.currentTarget.getBoundingClientRect() : null,
              )
            }
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
              <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <circle cx="4.8" cy="8" r="0.9" fill="currentColor" />
              <circle cx="8" cy="8" r="0.9" fill="currentColor" />
              <circle cx="11.2" cy="8" r="0.9" fill="currentColor" />
            </svg>
          </button>
        </div>
      </div>

      <div className={styles.buttons}>
        <div className={styles.splitButton}>
          <button type="button" className={styles.splitMain} title="Find and list all matches." onClick={() => findAll()}>
            Find All
          </button>
          <button
            type="button"
            className={styles.splitArrow}
            aria-label="Find All options"
            data-menu-anchor
            onClick={openFindAllMenu}
          >
            <ChevronIcon direction="down" />
          </button>
        </div>
        <button
          type="button"
          className={styles.push}
          title="Replace all matches with the replacement text."
          onClick={() => replaceAll()}
        >
          Replace All
        </button>
        <span className={styles.buttonsSpacer} />
        <button
          type="button"
          className={styles.push}
          title="Replace the current selection with the replacement text, then find the next match."
          onClick={() => replaceAndFindNext(false)}
        >
          Replace
        </button>
        <div className={styles.segmented}>
          <button
            type="button"
            className={styles.segPrev}
            title="Find previous match."
            aria-label="Find Previous"
            onClick={() => findPrevious(false)}
          >
            <ChevronIcon direction="left" />
          </button>
          <button
            type="button"
            className={styles.segNext}
            title="Find next match."
            aria-label="Find Next"
            onClick={() => findNext(false)}
          >
            <ChevronIcon direction="right" />
          </button>
        </div>
      </div>

      {resultVisible ? <ResultList /> : null}

      {advancedAnchor !== null ? (
        <AdvancedOptionsPopover anchor={advancedAnchor} onClose={() => setAdvancedAnchor(null)} />
      ) : null}
      {regexRefAnchor !== null ? (
        <RegexReferencePopover anchor={regexRefAnchor} onClose={() => setRegexRefAnchor(null)} />
      ) : null}
    </div>
  )
}
