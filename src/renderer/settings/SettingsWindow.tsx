import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { WindowChrome } from '@renderer/shell/WindowChrome'
import { Toolbar } from '@renderer/shell/Toolbar'
import { initSettingsStore, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { cotInvoke } from '@renderer/app/useWindowState'
import { Invoke, Push, type Appearance } from '@shared/ipc/channels'
import type { CliToolStatus, EncodingMenuItem } from '@shared/ipc/channels'
import type {
  CharacterCountUnit,
  DocumentConflictOption,
  LineEnding,
  NoDocumentOnLaunchOption,
  Settings,
  UnicodeNormalizationForm,
  WritingDirection,
} from '@shared/settings/types'
import { ThemeEditorPane } from './ThemeEditorPane'
import { KeyBindingsEditorPane } from './KeyBindingsEditorPane'
import { FileDropEditorPane, SnippetsEditorPane } from './SnippetsEditorPane'
import { ModePane } from './ModePane'
import { SyntaxEditorPane } from './SyntaxEditorPane'
import { InstalledIcon, PANE_ICONS } from './PaneIcons'
import styles from './SettingsWindow.module.css'

/**
 * The nine settings panes of upstream CotEditor (Swift: SettingsPane), in
 * upstream's order. Everything upstream keeps elsewhere — the syntax editor
 * (a sheet of the Format pane), the theme editor (inline in Appearance), file
 * drop (a tab of Snippets), print options (the print dialog accessory), the
 * find options (the find panel's gear menu), Multiple Replace (its own panel)
 * and About (the app menu) — lives in those homes rather than in the tab strip.
 */
type PaneId =
  | 'general'
  | 'appearance'
  | 'window'
  | 'edit'
  | 'mode'
  | 'format'
  | 'snippets'
  | 'keyBindings'
  | 'donation'

const PANES: Array<{ id: PaneId; title: string }> = [
  { id: 'general', title: 'General' },
  { id: 'appearance', title: 'Appearance' },
  { id: 'window', title: 'Window' },
  { id: 'edit', title: 'Edit' },
  { id: 'mode', title: 'Mode' },
  { id: 'format', title: 'Format' },
  { id: 'snippets', title: 'Snippets' },
  { id: 'keyBindings', title: 'Key Bindings' },
  { id: 'donation', title: 'Donation' },
]

/** the two tabs of the Snippets pane (Swift: SnippetsSettingsView) */
type SnippetsTab = 'command' | 'fileDrop'

/** the app's help site, as opened by Help ▸ CotEditor Help */
const HELP_BASE = 'https://coteditor.com/help/'

function openHelp(anchor: string): void {
  void cotInvoke(Invoke.shellOpenExternal, `${HELP_BASE}#${anchor}`)
}

/**
 * Deep links from older builds (and from callers we do not own) still name the
 * panes that used to be top-level. The three that merely moved *inside* the
 * settings window are remapped onto their new host pane. The four that left the
 * window altogether — print options (the print dialog), the find options (the
 * find panel's gear menu), Multiple Replace (its own window) and About (the
 * About window) — are deliberately absent: sending them to General would land
 * the user on a pane holding none of the content they asked for. An unknown id
 * resolves to null and the window stays where it is, leaving the caller free to
 * open the real surface instead.
 */
const LEGACY_PANE_IDS: Record<string, PaneId> = {
  syntax: 'format', // the syntax list + editor sheet
  theme: 'appearance', // the theme list + editor, inline
  fileDrop: 'snippets', // second tab of Snippets
}

function resolvePaneId(raw: string): PaneId | null {
  if (PANES.some((item) => item.id === raw)) return raw as PaneId
  return LEGACY_PANE_IDS[raw] ?? null
}

export function SettingsWindow() {
  const [pane, setPane] = useState<PaneId>('general')
  const [snippetsTab, setSnippetsTab] = useState<SnippetsTab>('command')
  const settings = useSettingsStore((state) => state.settings)
  const ready = useSettingsStore((state) => state.ready)

  useEffect(() => initSettingsStore(), [])

  // deep-link from a menu command (e.g. Customize Syntax Menu…) to a pane
  useEffect(() => {
    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    return bridge.on(Push.settingsShowPane, (payload) => {
      const raw = (payload as { pane?: string }).pane
      if (!raw) return
      const next = resolvePaneId(raw)
      if (next === null) return
      if (raw === 'fileDrop') setSnippetsTab('fileDrop')
      else if (next === 'snippets') setSnippetsTab('command')
      setPane(next)
    })
  }, [])

  // upstream titles the settings window after the pane on show (Swift:
  // SettingsWindowController updates window.title from the selected tab)
  const paneTitle = PANES.find((item) => item.id === pane)?.title ?? 'Settings'
  useEffect(() => {
    document.title = paneTitle
  }, [paneTitle])

  return (
    <WindowChrome toolbar={<Toolbar title={paneTitle} />}>
      <div className={styles.settingsRoot}>
        <div className={styles.tabStrip} role="tablist" aria-label="Settings Panes">
          {PANES.map((item) => {
            const PaneIcon = PANE_ICONS[item.id]
            const active = pane === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? `${styles.tabItem} ${styles.tabItemActive}` : styles.tabItem}
                onClick={() => setPane(item.id)}
              >
                <span className={styles.tabIcon}>{PaneIcon ? <PaneIcon /> : null}</span>
                <span className={styles.tabLabel}>{item.title}</span>
              </button>
            )
          })}
        </div>
        <main className={styles.content}>
          {!ready ? (
            <div className={styles.loading}>Loading settings</div>
          ) : (
            <Pane
              pane={pane}
              settings={settings}
              snippetsTab={snippetsTab}
              onSelectSnippetsTab={setSnippetsTab}
            />
          )}
        </main>
      </div>
    </WindowChrome>
  )
}

function Pane({
  pane,
  settings,
  snippetsTab,
  onSelectSnippetsTab,
}: {
  pane: PaneId
  settings: Settings
  snippetsTab: SnippetsTab
  onSelectSnippetsTab: (tab: SnippetsTab) => void
}) {
  switch (pane) {
    case 'general':
      return <GeneralPane settings={settings} />
    case 'appearance':
      return <AppearancePane settings={settings} />
    case 'window':
      return <WindowPane settings={settings} />
    case 'edit':
      return <EditPane settings={settings} />
    case 'mode':
      return (
        <Section title="Mode">
          <ModePane />
        </Section>
      )
    case 'format':
      return <FormatPane settings={settings} />
    case 'snippets':
      return <SnippetsPane settings={settings} tab={snippetsTab} onSelectTab={onSelectSnippetsTab} />
    case 'keyBindings':
      return <KeyBindingsPane />
    case 'donation':
      return <DonationPane settings={settings} />
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2>{title}</h2>
      <div className={styles.formGrid}>{children}</div>
    </section>
  )
}

/** a section whose body lays itself out (list/table editors, tab panels) */
function WideSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2>{title}</h2>
      {children}
    </section>
  )
}

/** the circular "?" at a pane's bottom-right (Swift: HelpLink(anchor:)) */
function HelpButton({ anchor }: { anchor: string }) {
  return (
    <div className={styles.helpRow}>
      <button
        type="button"
        className={styles.helpButton}
        title="Help"
        aria-label="Help"
        onClick={() => openHelp(anchor)}
      >
        ?
      </button>
    </div>
  )
}

function BoolField<K extends keyof Settings>({
  settings,
  id,
  label,
}: {
  settings: Settings
  id: K
  label: string
}) {
  return (
    <label className={styles.checkboxRow}>
      <input
        type="checkbox"
        checked={Boolean(settings[id])}
        onChange={(event) => setSetting(id, event.currentTarget.checked as Settings[K])}
      />
      <span>{label}</span>
    </label>
  )
}

function NumberField<K extends keyof Settings>({
  settings,
  id,
  label,
  min,
  max,
  step = 1,
}: {
  settings: Settings
  id: K
  label: string
  min?: number
  max?: number
  step?: number
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number(settings[id])}
        onChange={(event) => setSetting(id, Number(event.currentTarget.value) as Settings[K])}
      />
    </label>
  )
}

function SelectField<K extends keyof Settings, V extends string>({
  settings,
  id,
  label,
  options,
  labels,
}: {
  settings: Settings
  id: K
  label: string
  options: readonly V[]
  /** human titles per option value; falls back to the raw value */
  labels?: Partial<Record<V, string>>
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <select value={String(settings[id])} onChange={(event) => setSetting(id, event.currentTarget.value as Settings[K])}>
        {options.map((option) => (
          <option key={option} value={option}>
            {labels?.[option] ?? option}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * A radio group for a small closed set of choices (Swift: `Picker` with
 * `.radioGroup` style). Native radios sharing one `name` bring AppKit's
 * keyboard behaviour — arrow keys move and select within the group, Tab leaves
 * it — and their `role="radio"` with the wrapper's `role="radiogroup"` gives
 * the same tree VoiceOver reads upstream.
 */
function RadioField<K extends keyof Settings, V extends string>({
  settings,
  id,
  label,
  options,
  labels,
}: {
  settings: Settings
  id: K
  label: string
  options: readonly V[]
  labels?: Partial<Record<V, string>>
}) {
  const groupName = `settings-${String(id)}`
  const current = String(settings[id])
  return (
    <div className={styles.radioGroup} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option} className={styles.radioRow}>
          <input
            type="radio"
            name={groupName}
            value={option}
            checked={current === option}
            onChange={() => setSetting(id, option as unknown as Settings[K])}
          />
          <span>{labels?.[option] ?? option}</span>
        </label>
      ))}
    </div>
  )
}

/** SelectField for numeric settings (the raw values mirror an AppKit enum) */
function NumberSelectField<K extends keyof Settings>({
  settings,
  id,
  label,
  options,
  title,
}: {
  settings: Settings
  id: K
  label: string
  options: ReadonlyArray<{ value: number; label: string }>
  /** tooltip on the whole row, for platform notes */
  title?: string
}) {
  return (
    <label className={styles.fieldRow} title={title}>
      <span>{label}</span>
      <select
        value={String(settings[id])}
        onChange={(event) => setSetting(id, Number(event.currentTarget.value) as Settings[K])}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/* ---------------------------------------------------------------- pickers -- */

/** a value list fetched once from the main process, refreshed on a push */
function useInvokedList<T>(channel: string, refreshOn?: string): T[] {
  const [items, setItems] = useState<T[]>([])
  useEffect(() => {
    let live = true
    const load = (): void => {
      void cotInvoke(channel).then((result) => {
        if (live) setItems((result as T[] | null) ?? [])
      })
    }
    load()
    if (refreshOn === undefined) return () => {
      live = false
    }
    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    const off = bridge.on(refreshOn, load)
    return () => {
      live = false
      off()
    }
  }, [channel, refreshOn])
  return items
}

/**
 * A popup over a list the main process owns (themes, syntaxes). The stored
 * value is kept in the list even when it no longer exists, so opening the pane
 * never silently rewrites a preference that points at deleted user data.
 */
function ListSelectField<K extends keyof Settings>({
  settings,
  id,
  label,
  names,
}: {
  settings: Settings
  id: K
  label: string
  names: readonly string[]
}) {
  const current = String(settings[id] ?? '')
  const options = useMemo(
    () => (current !== '' && !names.includes(current) ? [current, ...names] : [...names]),
    [names, current],
  )
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <select
        value={current}
        onChange={(event) => setSetting(id, event.currentTarget.value as Settings[K])}
      >
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** the Text Encoding popup, grouped exactly like the Format ▸ Text Encoding menu */
function EncodingField<K extends keyof Settings>({
  settings,
  id,
  label,
}: {
  settings: Settings
  id: K
  label: string
}) {
  const encodings = useInvokedList<EncodingMenuItem>(Invoke.encodingsAvailable)
  const current = String(settings[id] ?? '')
  const known = encodings.some((item) => item.label === current)
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <select
        value={current}
        onChange={(event) => setSetting(id, event.currentTarget.value as Settings[K])}
      >
        {!known && current !== '' ? <option value={current}>{current}</option> : null}
        {encodings.map((item) => (
          <option key={item.label} value={item.label}>
            {item.displayName}
          </option>
        ))}
      </select>
    </label>
  )
}

/** sample rendered under a font picker, so a name change is visible at once */
const FONT_SAMPLE = 'The quick brown fox jumps over the lazy dog. 0123456789'

/** offered when the platform will not enumerate installed fonts */
const FALLBACK_PROPORTIONAL_FONTS = [
  'Segoe UI',
  'Segoe UI Variable',
  'Inter',
  'Arial',
  'Calibri',
  'Verdana',
  'Tahoma',
  'Georgia',
  'Times New Roman',
  'Trebuchet MS',
  'Yu Gothic UI',
  'Meiryo',
  'Microsoft YaHei',
  'Malgun Gothic',
]

const FALLBACK_MONOSPACED_FONTS = [
  'Consolas',
  'Cascadia Code',
  'Cascadia Mono',
  'Courier New',
  'Lucida Console',
  'JetBrains Mono',
  'Fira Code',
  'Source Code Pro',
  'DejaVu Sans Mono',
  'MS Gothic',
]

interface LocalFontData {
  family: string
}

/**
 * Installed font families, best effort. `queryLocalFonts` is permission-gated
 * and absent on older engines; when it is unavailable or denied we fall back to
 * a curated list. Either way the field stays free-text, so a font the list does
 * not name can still be typed — the same escape hatch upstream's font panel has
 * via its search field.
 */
function useFontFamilies(monospaced: boolean): string[] {
  const [families, setFamilies] = useState<string[] | null>(null)
  useEffect(() => {
    const query = (window as unknown as { queryLocalFonts?: () => Promise<LocalFontData[]> })
      .queryLocalFonts
    if (typeof query !== 'function') return
    let live = true
    void query
      .call(window)
      .then((fonts) => {
        if (!live) return
        const names = [...new Set(fonts.map((font) => font.family))].sort((a, b) =>
          a.localeCompare(b),
        )
        if (names.length > 0) setFamilies(names)
      })
      .catch(() => {
        /* permission denied: the curated list stands in */
      })
    return () => {
      live = false
    }
  }, [])
  if (families !== null) return families
  return monospaced ? FALLBACK_MONOSPACED_FONTS : FALLBACK_PROPORTIONAL_FONTS
}

function FontField<K extends keyof Settings>({
  settings,
  id,
  label,
  monospaced = false,
}: {
  settings: Settings
  id: K
  label: string
  /** picks the fallback family list and the sample's generic fallback */
  monospaced?: boolean
}) {
  const families = useFontFamilies(monospaced)
  const listId = `font-list-${String(id)}`
  const value = String(settings[id] ?? '')
  const sampleFamily = `"${value}", ${monospaced ? 'monospace' : 'sans-serif'}`
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <div className={styles.fontField}>
        <input
          type="text"
          list={listId}
          spellCheck={false}
          value={value}
          onChange={(event) => setSetting(id, event.currentTarget.value as Settings[K])}
        />
        <datalist id={listId}>
          {families.map((family) => (
            <option key={family} value={family} />
          ))}
        </datalist>
        <div className={styles.fontSample} style={{ fontFamily: sampleFamily }} aria-hidden="true">
          {FONT_SAMPLE}
        </div>
      </div>
    </label>
  )
}

/**
 * The visibility half of upstream's "Customize Syntax Menu": every installed
 * syntax with a checkbox, checked when it appears in the Syntax menu. The
 * stored setting is the complement (`hiddenSyntaxes`), so unchecking adds.
 */
function SyntaxMenuField({ settings }: { settings: Settings }) {
  const names = useInvokedList<string>(Invoke.syntaxList, Push.syntaxesChanged)
  const hidden = settings.hiddenSyntaxes
  const sorted = useMemo(() => [...names].sort((a, b) => a.localeCompare(b)), [names])
  return (
    <div className={styles.checkList} role="group" aria-label="Syntax Menu">
      {sorted.map((name) => (
        <label key={name} className={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={!hidden.includes(name)}
            onChange={(event) => {
              const next = event.currentTarget.checked
                ? hidden.filter((item) => item !== name)
                : [...hidden, name]
              setSetting('hiddenSyntaxes', next)
            }}
          />
          <span>{name}</span>
        </label>
      ))}
    </div>
  )
}

/* ---------------------------------------------------------------- General -- */

/**
 * One row of the General pane's label/control grid: a right-aligned static
 * label in the first column and the control(s) in the second, with optional
 * grey helper text under them (Swift: the pane's `Grid` of `GridRow`s).
 */
function GeneralRow({
  label,
  htmlFor,
  wide = false,
  help,
  children,
}: {
  label: string
  /** when the row holds exactly one control, associate the label with it */
  htmlFor?: string
  /** long labels sit on their own full-width line above the control */
  wide?: boolean
  help?: ReactNode
  children: ReactNode
}) {
  const text = htmlFor ? (
    <label className={wide ? styles.rowLabelWide : styles.rowLabel} htmlFor={htmlFor}>
      {label}
    </label>
  ) : (
    <span className={wide ? styles.rowLabelWide : styles.rowLabel}>{label}</span>
  )
  return (
    <>
      {text}
      <div className={styles.rowBody}>
        {children}
        {help !== undefined ? <p className={styles.rowHelp}>{help}</p> : null}
      </div>
    </>
  )
}

const AUTOSAVE_HELP =
  'A system feature that automatically overwrites your files while editing. Even if turned off, CotEditor covertly creates a backup in case it unexpectedly quits.'

function GeneralPane({ settings }: { settings: Settings }) {
  const [warningsOpen, setWarningsOpen] = useState(false)
  return (
    <section className={styles.section}>
      <div className={styles.generalGrid}>
        <GeneralRow label="On startup:">
          <BoolField
            settings={settings}
            id="quitAlwaysKeepsWindows"
            label="Reopen windows from last session"
          />
        </GeneralRow>

        <GeneralRow label="When nothing else is open:" htmlFor="general-no-document">
          <select
            id="general-no-document"
            className={styles.popup}
            value={settings.noDocumentOnLaunchOption}
            onChange={(event) =>
              setSetting(
                'noDocumentOnLaunchOption',
                event.currentTarget.value as NoDocumentOnLaunchOption,
              )
            }
          >
            <option value="untitledDocument">Create New Document</option>
            <option value="openPanel">Show Open Dialog</option>
            <option value="none">Do Nothing</option>
          </select>
        </GeneralRow>

        <GeneralRow label="Document save:" help={AUTOSAVE_HELP}>
          <BoolField
            settings={settings}
            id="enablesAutosaveInPlace"
            label="Enable Auto Save with Versions"
          />
        </GeneralRow>

        <GeneralRow label="When document is changed by another application:" wide>
          <RadioField<keyof Settings, DocumentConflictOption>
            settings={settings}
            id="documentConflictOption"
            label="When document is changed by another application"
            options={['ignore', 'notify', 'revert']}
            labels={{
              ignore: "Keep CotEditor's version",
              notify: 'Ask how to resolve',
              revert: 'Update to modified version',
            }}
          />
        </GeneralRow>

        <GeneralRow label="Dialog warnings:">
          <button type="button" className={styles.pushButton} onClick={() => setWarningsOpen(true)}>
            Manage Warnings…
          </button>
        </GeneralRow>

        <hr className={styles.rule} />

        <GeneralRow
          label="Command-line tool:"
          help={
            <>
              With the <code>cot</code> command-line tool, you can launch CotEditor and let it open
              files from the command line.
            </>
          }
        >
          <CommandLineToolStatus />
        </GeneralRow>
      </div>

      <HelpButton anchor="settings_general" />

      {warningsOpen ? (
        <WarningsSheet settings={settings} onClose={() => setWarningsOpen(false)} />
      ) : null}
    </section>
  )
}

/**
 * The command-line tool row: a link into the help book plus, when `cot` is
 * actually reachable, a green check and the resolved launcher path. Upstream
 * shows nothing beside the button while the tool is not installed, so neither
 * do we — the helper text underneath already explains what it would do.
 */
function CommandLineToolStatus() {
  const [status, setStatus] = useState<CliToolStatus | null>(null)
  useEffect(() => {
    let live = true
    void cotInvoke(Invoke.cliStatus).then((result) => {
      if (live) setStatus(result as CliToolStatus)
    })
    return () => {
      live = false
    }
  }, [])

  return (
    <div className={styles.cliRow}>
      <button type="button" className={styles.pushButton} onClick={() => openHelp('howto_cot')}>
        Learn More…
      </button>
      {status?.installed && status.path !== null ? (
        <span className={styles.cliInstalled}>
          <span className={styles.cliCheck}>
            <InstalledIcon />
          </span>
          installed at <span className={styles.cliPath}>{status.path}</span>
        </span>
      ) : null}
    </div>
  )
}

/**
 * The Manage Warnings sheet (Swift: WarningsSettingView). It lists the alerts
 * that can actually be silenced — today just the inconsistent-line-ending one —
 * rather than inventing switches with nothing behind them.
 */
function WarningsSheet({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    sheetRef.current?.focus()
  }, [])

  return (
    <div
      className={styles.sheetBackdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={sheetRef}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="Manage Warnings"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }}
      >
        <p className={styles.sheetTitle}>Suppress the following warnings:</p>
        <BoolField
          settings={settings}
          id="suppressesInconsistentLineEndingAlert"
          label="Inconsistent line endings"
        />
        <div className={styles.sheetFooter}>
          <button type="button" className={styles.defaultButton} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

function AppearancePane({ settings }: { settings: Settings }) {
  const themes = useInvokedList<string>(Invoke.themeList, Push.themesChanged)
  return (
    <>
      <Section title="Fonts">
        <FontField settings={settings} id="fontName" label="Standard font" />
        <NumberField settings={settings} id="fontSize" label="Standard size" min={8} max={48} />
        <BoolField settings={settings} id="shouldAntialias" label="Antialias standard font" />
        <BoolField settings={settings} id="ligature" label="Use standard font ligatures" />
        <FontField settings={settings} id="monospacedFontName" label="Monospaced font" monospaced />
        <NumberField settings={settings} id="monospacedFontSize" label="Monospaced size" min={8} max={48} />
        <BoolField settings={settings} id="monospacedShouldAntialias" label="Antialias monospaced font" />
        <BoolField settings={settings} id="monospacedLigature" label="Use monospaced font ligatures" />
        <NumberField settings={settings} id="lineHeight" label="Line height" min={0.8} max={3} step={0.05} />
      </Section>
      <Section title="Window Appearance">
        <SelectField<keyof Settings, Appearance>
          settings={settings}
          id="documentAppearance"
          label="Appearance"
          options={['system', 'light', 'dark']}
          labels={{ system: 'Use System Setting', light: 'Light', dark: 'Dark' }}
        />
        <BoolField settings={settings} id="prefersOpaqueBarBackground" label="Use opaque bar backgrounds" />
        <BoolField settings={settings} id="showStatusBar" label="Show status bar" />
        <NumberField settings={settings} id="windowAlpha" label="Window opacity" min={0.2} max={1} step={0.05} />
        <BoolField settings={settings} id="pinsThemeAppearance" label="Pin theme appearance" />
      </Section>
      <Section title="Themes">
        <ListSelectField settings={settings} id="theme" label="Default theme" names={themes} />
      </Section>
      <WideSection title="Available Themes">
        <ThemeEditorPane />
      </WideSection>
    </>
  )
}

/**
 * "Open documents in tabs" mirrors `NSWindow.UserTabbingPreference`; the raw
 * values are the AppKit ones so the setting round-trips with macOS CotEditor.
 */
const WINDOW_TABBING_OPTIONS = [
  { value: -1, label: 'Respect System Setting' },
  { value: 0, label: 'Manual' },
  { value: 1, label: 'Always' },
  { value: 2, label: 'In Full Screen' },
] as const

const WINDOW_TABBING_HINT =
  'Windows has no system-wide window tabbing preference, so “Respect System Setting” follows the macOS factory default, In Full Screen.'

function WindowPane({ settings }: { settings: Settings }) {
  return (
    <>
      <Section title="Window">
        <NumberSelectField
          settings={settings}
          id="windowTabbing"
          label="Open documents in tabs"
          options={WINDOW_TABBING_OPTIONS}
          title={WINDOW_TABBING_HINT}
        />
        <BoolField settings={settings} id="fileBrowserShowsHiddenFiles" label="Show hidden files in the file browser" />
      </Section>
      <Section title="Editor View">
        <BoolField settings={settings} id="showLineNumbers" label="Show line numbers" />
        <BoolField settings={settings} id="showInvisibles" label="Show invisibles" />
        <BoolField settings={settings} id="showInvisibleNewLine" label="Show newline marks" />
        <BoolField settings={settings} id="showInvisibleTab" label="Show tab marks" />
        <BoolField settings={settings} id="showInvisibleSpace" label="Show spaces" />
        <BoolField settings={settings} id="showInvisibleWhitespaces" label="Show nonstandard whitespace" />
        <BoolField settings={settings} id="showInvisibleControl" label="Show control characters" />
        <BoolField settings={settings} id="showIndentGuides" label="Show indent guides" />
        <BoolField settings={settings} id="showPageGuide" label="Show page guide" />
        <NumberField settings={settings} id="pageGuideColumn" label="Page guide column" min={1} max={400} />
        <BoolField settings={settings} id="highlightCurrentLine" label="Highlight current line" />
        <BoolField settings={settings} id="wrapLines" label="Wrap lines" />
        <BoolField settings={settings} id="enablesHangingIndent" label="Use hanging indent" />
        <NumberField settings={settings} id="hangingIndentWidth" label="Hanging indent width" min={0} max={40} />
        <SelectField<keyof Settings, WritingDirection>
          settings={settings}
          id="writingDirection"
          label="Writing direction"
          options={['ltr', 'rtl', 'vertical']}
          labels={{ ltr: 'Left to Right', rtl: 'Right to Left', vertical: 'Vertical' }}
        />
        <NumberField settings={settings} id="overscrollRate" label="Overscroll" min={0} max={1} step={0.05} />
      </Section>
      <Section title="Status Bar">
        <BoolField settings={settings} id="showNavigationBar" label="Show navigation bar" />
        <BoolField settings={settings} id="showStatusBarLines" label="Show line count" />
        <BoolField settings={settings} id="showStatusBarChars" label="Show character count" />
        <BoolField settings={settings} id="showStatusBarWords" label="Show word count" />
        <BoolField settings={settings} id="showStatusBarLocation" label="Show location" />
        <BoolField settings={settings} id="showStatusBarLine" label="Show line" />
        <BoolField settings={settings} id="showStatusBarColumn" label="Show column" />
      </Section>
    </>
  )
}

function EditPane({ settings }: { settings: Settings }) {
  return (
    <Section title="Editing">
      <BoolField settings={settings} id="autoExpandTab" label="Insert spaces instead of tabs" />
      <NumberField settings={settings} id="tabWidth" label="Tab width" min={1} max={16} />
      <BoolField settings={settings} id="detectsIndentStyle" label="Detect indent style on open" />
      <BoolField settings={settings} id="autoIndent" label="Auto indent" />
      <BoolField settings={settings} id="indentWithTabKey" label="Indent with Tab at line head" />
      <BoolField settings={settings} id="autoTrimsTrailingWhitespace" label="Trim trailing whitespace on save" />
      <BoolField settings={settings} id="trimsWhitespaceOnlyLines" label="Trim whitespace-only lines" />
      <BoolField settings={settings} id="insertsCommentDelimitersAfterIndent" label="Insert comment delimiters after indent" />
      <BoolField settings={settings} id="appendsCommentSpacer" label="Append a space to comment delimiter" />
      <BoolField settings={settings} id="autoLinkDetection" label="Detect links automatically" />
      <BoolField settings={settings} id="highlightBraces" label="Highlight matching braces" />
      <BoolField settings={settings} id="highlightSelectionInstance" label="Highlight selected text instances" />
      <NumberField settings={settings} id="selectionInstanceHighlightDelay" label="Instance highlight delay" min={0} max={5} step={0.1} />
    </Section>
  )
}

function FormatPane({ settings }: { settings: Settings }) {
  const syntaxes = useInvokedList<string>(Invoke.syntaxList, Push.syntaxesChanged)
  return (
    <>
      <Section title="File Format">
        <SelectField<keyof Settings, LineEnding>
          settings={settings}
          id="lineEnding"
          label="Default line ending"
          options={['lf', 'crlf', 'cr']}
          labels={{ lf: 'LF — macOS / Unix', crlf: 'CRLF — Windows', cr: 'CR — Classic Mac OS' }}
        />
        <EncodingField settings={settings} id="encoding" label="Default encoding" />
        <BoolField settings={settings} id="saveUTF8BOM" label="Save UTF-8 with BOM" />
        <BoolField settings={settings} id="referToEncodingTag" label="Read encoding declarations" />
        <ListSelectField settings={settings} id="syntax" label="Default syntax" names={syntaxes} />
      </Section>
      <Section title="Character Count">
        <SelectField<keyof Settings, CharacterCountUnit>
          settings={settings}
          id="countUnit"
          label="Count unit"
          options={['graphemeCluster', 'unicodeScalar', 'utf16', 'byte']}
          labels={{
            graphemeCluster: 'Grapheme cluster',
            unicodeScalar: 'Unicode scalar',
            utf16: 'UTF-16',
            byte: 'Byte',
          }}
        />
        <SelectField<keyof Settings, UnicodeNormalizationForm>
          settings={settings}
          id="countNormalizationForm"
          label="Normalization"
          options={['nfd', 'nfc', 'nfkd', 'nfkc', 'nfkcCaseFold', 'modifiedNFD', 'modifiedNFC']}
          labels={{
            nfd: 'NFD',
            nfc: 'NFC',
            nfkd: 'NFKD',
            nfkc: 'NFKC',
            nfkcCaseFold: 'NFKC Casefold',
            modifiedNFD: 'Modified NFD',
            modifiedNFC: 'Modified NFC',
          }}
        />
        <BoolField settings={settings} id="countNormalizes" label="Normalize before counting" />
        <BoolField settings={settings} id="countIgnoresNewlines" label="Ignore newlines" />
        <BoolField settings={settings} id="countIgnoresWhitespaces" label="Ignore whitespace" />
        <BoolField settings={settings} id="countTreatsConsecutiveWhitespaceAsSingle" label="Treat consecutive whitespace as one" />
        <EncodingField settings={settings} id="countEncoding" label="Byte count encoding" />
      </Section>
      <Section title="Syntax">
        <NumberField settings={settings} id="maximumRecentSyntaxCount" label="Recent syntax count" min={0} max={30} />
        <BoolField settings={settings} id="usesTreeSitter" label="Use advanced highlighting (tree-sitter) where available" />
      </Section>
      <WideSection title="Syntax Menu">
        <p className={styles.groupHelp}>Uncheck a syntax to hide it from the Syntax menu.</p>
        <SyntaxMenuField settings={settings} />
      </WideSection>
      <WideSection title="Available Syntaxes">
        <SyntaxEditorPane />
      </WideSection>
    </>
  )
}

/** Snippets pane: the Command / File Drop tabs (Swift: SnippetsSettingsView) */
function SnippetsPane({
  settings: _settings,
  tab,
  onSelectTab,
}: {
  settings: Settings
  tab: SnippetsTab
  onSelectTab: (tab: SnippetsTab) => void
}) {
  return (
    <WideSection title="Snippets">
      <div className={styles.segmented} role="tablist" aria-label="Snippets">
        {(
          [
            ['command', 'Command'],
            ['fileDrop', 'File Drop'],
          ] as Array<[SnippetsTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? `${styles.segment} ${styles.segmentActive}` : styles.segment}
            onClick={() => onSelectTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'command' ? <SnippetsEditorPane /> : <FileDropEditorPane />}
    </WideSection>
  )
}

function KeyBindingsPane() {
  return (
    <Section title="Key Bindings">
      <KeyBindingsEditorPane />
    </Section>
  )
}

/** the badge shown beside the app name after a donation (Swift: BadgeType) */
const DONATION_BADGE_OPTIONS = ['mug', 'invisible'] as const
const DONATION_BADGE_LABELS: Record<(typeof DONATION_BADGE_OPTIONS)[number], string> = {
  mug: 'Mug',
  invisible: 'Invisible',
}

/**
 * Donation pane (Swift: DonationSettingsView). This port is unofficial and
 * takes no money of its own: the links go to the original project's real
 * donation channels so support reaches upstream CotEditor.
 */
function DonationPane({ settings }: { settings: Settings }) {
  const open = (url: string) => void cotInvoke(Invoke.shellOpenExternal, url)

  return (
    <>
      <Section title="Support CotEditor">
        <div className={styles.about}>
          <p>
            CotEditor is free, open-source software developed by volunteers. This Windows port is
            unofficial and accepts no donations of its own — please support the original project
            instead.
          </p>
        </div>
      </Section>
      <Section title="Badge">
        <SelectField<keyof Settings, (typeof DONATION_BADGE_OPTIONS)[number]>
          settings={settings}
          id="donationBadgeType"
          label="Badge type"
          options={DONATION_BADGE_OPTIONS}
          labels={DONATION_BADGE_LABELS}
        />
      </Section>
      <WideSection title="Donate to CotEditor">
        <div className={styles.linkRow}>
          <button type="button" onClick={() => open('https://coteditor.com/donate')}>
            Donation page…
          </button>
          <button type="button" onClick={() => open('https://github.com/sponsors/1024jp')}>
            GitHub Sponsors…
          </button>
          <button type="button" onClick={() => open('https://coteditor.com')}>
            coteditor.com…
          </button>
        </div>
      </WideSection>
    </>
  )
}
