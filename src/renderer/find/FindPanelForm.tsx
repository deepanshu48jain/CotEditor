import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import { useMenuHost } from '@renderer/ui/Menu/MenuHost'
import type { ResolvedMenuEntry } from '@renderer/ui/Menu/model'
import { Popover } from '@renderer/ui/Popover/Popover'
import { getSetting, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { setFindOption } from './findStore'
import styles from './FindPanel.module.css'

/**
 * The presentational Find & Replace form — a faithful HTML rendition of
 * CotEditor's `FindPanelFieldView` + `FindPanelButtonView`: the find/replace
 * fields with their search-history popups, the inline scope toggles (Regular
 * Expression + quick reference, Ignore Case, In Selection) and the action
 * buttons.
 *
 * Props in, callbacks out: it neither talks to the find engine nor to IPC, so
 * the detached panel window drives it. The only state it reads directly is the
 * settings store, which backs the inline option toggles and the search history
 * (the same UserDefaults keys CotEditor uses) and is mirrored into every window.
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

export function ChevronIcon({
  direction,
  size = 11,
}: {
  direction: 'left' | 'right' | 'up' | 'down'
  size?: number
}) {
  const paths = {
    left: 'M10 3 5 8l5 5',
    right: 'M6 3l5 5-5 5',
    up: 'M3 10l5-5 5 5',
    down: 'M3 6l5 5 5-5',
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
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
      {/* frameless window: floating surfaces must opt out of the drag region */}
      <div className={styles.noDrag}>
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
        <p className={styles.regexNote}>
          The syntax conforms to the ICU Regular Expressions specifications.
        </p>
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

  const classes = [styles.field]
  // a grown (multi-line) pattern keeps its accessories on the first line;
  // the common single-line field centres them instead
  if (rows > 1) classes.push(styles.fieldMultiline!)
  if (props.flash) classes.push(styles.fieldFlash!)

  return (
    <div className={classes.join(' ')}>
      {/* the icon doubles as the recent-searches popup button, so it carries a
          disclosure chevron the way upstream's NSSearchField menu template does */}
      <button
        type="button"
        className={styles.iconButton}
        title={props.historyTitle}
        aria-label={props.historyTitle}
        data-menu-anchor
        onClick={openHistoryMenu}
      >
        {props.icon === 'search' ? <MagnifierIcon /> : <PencilIcon />}
        <span className={styles.iconChevron}>
          <ChevronIcon direction="down" size={8} />
        </span>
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

// MARK: Form

export interface FindPanelFormProps {
  findString: string
  replaceString: string
  onFindChange: (value: string) => void
  onReplaceChange: (value: string) => void
  /** Enter in the find field; `backward` is true for Shift+Enter */
  onSubmit: (backward: boolean) => void
  onFindNext: () => void
  onFindPrevious: () => void
  onFindAll: () => void
  onHighlightAll: () => void
  onSelectAllMatches: () => void
  onReplace: () => void
  onReplaceAll: () => void
  /** badge inside the find field, e.g. '3 found'; null hides it */
  findBadge?: string | null
  /** draw the find badge in the not-found (red) style */
  findBadgeDanger?: boolean
  /** badge inside the replace field, e.g. '2 replaced'; null hides it */
  replaceBadge?: string | null
  /** bump to flash the find field red (CotEditor's "beep") */
  notFoundToken?: number
  /** bump to focus and select the find field */
  focusToken?: number
  /** extra controls at the end of the option row (the panel window's gear menu) */
  optionsAccessory?: ReactNode
}

export function FindPanelForm(props: FindPanelFormProps) {
  const usesRegex = useSettingsStore((s) => s.settings.findUsesRegularExpression)
  const ignoresCase = useSettingsStore((s) => s.settings.findIgnoresCase)
  const inSelection = useSettingsStore((s) => s.settings.findInSelection)

  const { openMenu } = useMenuHost()
  const findFieldRef = useRef<HTMLTextAreaElement>(null)
  const [flash, setFlash] = useState(false)
  const [regexRefAnchor, setRegexRefAnchor] = useState<DOMRect | null>(null)

  const focusToken = props.focusToken ?? 0
  const notFoundToken = props.notFoundToken ?? 0

  // Find > Find… while open re-focuses and selects the find field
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

  const openFindAllMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    openMenu({
      entries: [
        {
          kind: 'item',
          id: 'findPanel.highlightAll',
          title: 'Highlight All',
          enabled: true,
          onSelect: props.onHighlightAll,
        },
        {
          kind: 'item',
          id: 'findPanel.selectAll',
          title: 'Select All',
          enabled: true,
          onSelect: props.onSelectAllMatches,
        },
      ],
      anchorRect: event.currentTarget.getBoundingClientRect(),
      placement: 'below',
    })
  }

  return (
    <>
      <div className={styles.body}>
        <PanelField
          value={props.findString}
          placeholder="Find"
          icon="search"
          badge={props.findBadge ?? null}
          badgeDanger={props.findBadgeDanger}
          flash={flash}
          historyKey="findHistory"
          historyTitle="Recent Searches"
          clearHistoryTitle="Clear Recent Searches"
          fieldRef={findFieldRef}
          onChange={props.onFindChange}
          onSubmit={props.onSubmit}
        />
        <PanelField
          value={props.replaceString}
          placeholder="Replace with"
          icon="pencil"
          badge={props.replaceBadge ?? null}
          historyKey="replaceHistory"
          historyTitle="Recent Replacements"
          clearHistoryTitle="Clear Recent Replacements"
          onChange={props.onReplaceChange}
        />

        <div className={styles.options}>
          <span className={styles.regexGroup}>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={usesRegex}
                onChange={(event) =>
                  setFindOption('findUsesRegularExpression', event.target.checked)
                }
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
          {props.optionsAccessory}
        </div>
      </div>

      <div className={styles.buttons}>
        <div className={styles.splitButton}>
          <button
            type="button"
            className={styles.splitMain}
            title="Find and list all matches."
            onClick={props.onFindAll}
          >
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
          onClick={props.onReplaceAll}
        >
          Replace All
        </button>
        <span className={styles.buttonsSpacer} />
        <button
          type="button"
          className={styles.push}
          title="Replace the current selection with the replacement text, then find the next match."
          onClick={props.onReplace}
        >
          Replace
        </button>
        <div className={styles.segmented}>
          <button
            type="button"
            className={styles.segPrev}
            title="Find previous match."
            aria-label="Find Previous"
            onClick={props.onFindPrevious}
          >
            <ChevronIcon direction="left" />
          </button>
          <button
            type="button"
            className={styles.segNext}
            title="Find next match."
            aria-label="Find Next"
            onClick={props.onFindNext}
          >
            <ChevronIcon direction="right" />
          </button>
        </div>
      </div>

      {regexRefAnchor !== null ? (
        <RegexReferencePopover anchor={regexRefAnchor} onClose={() => setRegexRefAnchor(null)} />
      ) : null}
    </>
  )
}
