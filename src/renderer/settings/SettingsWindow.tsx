import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { WindowChrome } from '@renderer/shell/WindowChrome'
import { Toolbar } from '@renderer/shell/Toolbar'
import { COMMAND_ACCELERATORS } from '@renderer/commands/menuSpec'
import { COMMAND_TITLES } from '@renderer/commands/commandTitles'
import { initSettingsStore, setSetting, useSettingsStore } from '@renderer/app/stores/settingsStore'
import { Push, type Appearance } from '@shared/ipc/channels'
import type {
  CharacterCountUnit,
  DocumentConflictOption,
  LineEnding,
  NoDocumentOnLaunchOption,
  PrintAlignmentType,
  PrintInfoType,
  Settings,
  UnicodeNormalizationForm,
  WritingDirection,
} from '@shared/settings/types'
import { ThemeEditorPane } from './ThemeEditorPane'
import { KeyBindingsEditorPane } from './KeyBindingsEditorPane'
import { FileDropEditorPane, SnippetsEditorPane } from './SnippetsEditorPane'
import { ModePane } from './ModePane'
import { SyntaxEditorPane } from './SyntaxEditorPane'
import styles from './SettingsWindow.module.css'

type PaneId =
  | 'general'
  | 'appearance'
  | 'window'
  | 'edit'
  | 'mode'
  | 'format'
  | 'snippets'
  | 'fileDrop'
  | 'print'
  | 'find'
  | 'keyBindings'
  | 'syntax'
  | 'theme'
  | 'multipleReplace'
  | 'about'

const PANES: Array<{ id: PaneId; title: string }> = [
  { id: 'general', title: 'General' },
  { id: 'appearance', title: 'Appearance' },
  { id: 'window', title: 'Window' },
  { id: 'edit', title: 'Edit' },
  { id: 'mode', title: 'Mode' },
  { id: 'format', title: 'Format' },
  { id: 'snippets', title: 'Snippets' },
  { id: 'fileDrop', title: 'File Drop' },
  { id: 'print', title: 'Print' },
  { id: 'find', title: 'Find' },
  { id: 'keyBindings', title: 'Key Bindings' },
  { id: 'syntax', title: 'Syntax' },
  { id: 'theme', title: 'Theme' },
  { id: 'multipleReplace', title: 'Multiple Replace' },
  { id: 'about', title: 'About' },
]

export function SettingsWindow() {
  const [pane, setPane] = useState<PaneId>('general')
  const settings = useSettingsStore((state) => state.settings)
  const ready = useSettingsStore((state) => state.ready)

  useEffect(() => initSettingsStore(), [])

  // deep-link from a menu command (e.g. Customize Syntax Menu…) to a pane
  useEffect(() => {
    const bridge = (
      window as unknown as { cot: { on: (ch: string, cb: (p: unknown) => void) => () => void } }
    ).cot
    return bridge.on(Push.settingsShowPane, (payload) => {
      const next = (payload as { pane?: string }).pane
      if (next && PANES.some((p) => p.id === next)) setPane(next as PaneId)
    })
  }, [])

  return (
    <WindowChrome toolbar={<Toolbar title="Settings" />}>
      <div className={styles.settingsRoot}>
        <aside className={styles.sidebar} aria-label="Settings Panes">
          {PANES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={pane === item.id ? `${styles.sidebarItem} ${styles.sidebarItemActive}` : styles.sidebarItem}
              onClick={() => setPane(item.id)}
            >
              {item.title}
            </button>
          ))}
        </aside>
        <main className={styles.content}>
          {!ready ? <div className={styles.loading}>Loading settings</div> : <Pane pane={pane} settings={settings} />}
        </main>
      </div>
    </WindowChrome>
  )
}

function Pane({ pane, settings }: { pane: PaneId; settings: Settings }) {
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
      return <SnippetsPane settings={settings} />
    case 'fileDrop':
      return <FileDropPane settings={settings} />
    case 'print':
      return <PrintPane settings={settings} />
    case 'find':
      return <FindPane settings={settings} />
    case 'keyBindings':
      return <KeyBindingsPane />
    case 'syntax':
      return <SyntaxPane settings={settings} />
    case 'theme':
      return <ThemePane settings={settings} />
    case 'multipleReplace':
      return <MultipleReplacePane settings={settings} />
    case 'about':
      return <AboutPane />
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

function TextField<K extends keyof Settings>({
  settings,
  id,
  label,
}: {
  settings: Settings
  id: K
  label: string
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <input
        type="text"
        value={String(settings[id] ?? '')}
        onChange={(event) => setSetting(id, event.currentTarget.value as Settings[K])}
      />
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

function JsonField<K extends keyof Settings>({
  settings,
  id,
  label,
}: {
  settings: Settings
  id: K
  label: string
}) {
  const [draft, setDraft] = useState(() => JSON.stringify(settings[id], null, 2))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDraft(JSON.stringify(settings[id], null, 2))
    setError(null)
  }, [settings, id])

  return (
    <label className={styles.jsonRow}>
      <span>{label}</span>
      <textarea
        value={draft}
        spellCheck={false}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          try {
            setSetting(id, JSON.parse(draft) as Settings[K])
            setError(null)
          } catch {
            setError('Invalid JSON')
          }
        }}
      />
      {error ? <strong className={styles.error}>{error}</strong> : null}
    </label>
  )
}

function CsvField<K extends keyof Settings>({
  settings,
  id,
  label,
}: {
  settings: Settings
  id: K
  label: string
}) {
  return (
    <label className={styles.fieldRow}>
      <span>{label}</span>
      <input
        type="text"
        value={(settings[id] as string[]).join(', ')}
        onChange={(event) =>
          setSetting(
            id,
            event.currentTarget.value
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean) as Settings[K],
          )
        }
      />
    </label>
  )
}

function GeneralPane({ settings }: { settings: Settings }) {
  return (
    <>
      <Section title="Launch and Documents">
        <BoolField settings={settings} id="quitAlwaysKeepsWindows" label="Reopen windows from last session" />
        <SelectField<keyof Settings, NoDocumentOnLaunchOption>
          settings={settings}
          id="noDocumentOnLaunchOption"
          label="When no document is open"
          options={['untitledDocument', 'openPanel', 'none']}
          labels={{
            untitledDocument: 'Create New Document',
            openPanel: 'Show Open Dialog',
            none: 'Do Nothing',
          }}
        />
        <BoolField settings={settings} id="enablesAutosaveInPlace" label="Autosave documents in place" />
        <SelectField<keyof Settings, DocumentConflictOption>
          settings={settings}
          id="documentConflictOption"
          label="When file changes on disk"
          options={['ignore', 'notify', 'revert']}
          labels={{
            ignore: "Keep CotEditor's edition",
            notify: 'Ask how to resolve',
            revert: 'Update to modified edition',
          }}
        />
        <BoolField settings={settings} id="suppressesInconsistentLineEndingAlert" label="Suppress inconsistent line ending alerts" />
      </Section>
    </>
  )
}

function AppearancePane({ settings }: { settings: Settings }) {
  return (
    <>
      <Section title="Fonts">
        <TextField settings={settings} id="fontName" label="Standard font" />
        <NumberField settings={settings} id="fontSize" label="Standard size" min={8} max={48} />
        <BoolField settings={settings} id="shouldAntialias" label="Antialias standard font" />
        <BoolField settings={settings} id="ligature" label="Use standard font ligatures" />
        <TextField settings={settings} id="monospacedFontName" label="Monospaced font" />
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
        <TextField settings={settings} id="theme" label="Default theme" />
        <BoolField settings={settings} id="pinsThemeAppearance" label="Pin theme appearance" />
      </Section>
    </>
  )
}

function WindowPane({ settings }: { settings: Settings }) {
  return (
    <>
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
        <TextField settings={settings} id="encoding" label="Default encoding" />
        <BoolField settings={settings} id="saveUTF8BOM" label="Save UTF-8 with BOM" />
        <BoolField settings={settings} id="referToEncodingTag" label="Read encoding declarations" />
        <TextField settings={settings} id="syntax" label="Default syntax" />
        <CsvField settings={settings} id="hiddenSyntaxes" label="Hidden syntaxes" />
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
        <TextField settings={settings} id="countEncoding" label="Byte count encoding" />
      </Section>
    </>
  )
}

function SnippetsPane({ settings: _settings }: { settings: Settings }) {
  return (
    <Section title="Snippets">
      <SnippetsEditorPane />
    </Section>
  )
}

function FileDropPane({ settings }: { settings: Settings }) {
  return (
    <Section title="File Drop">
      <BoolField settings={settings} id="fileBrowserShowsHiddenFiles" label="Show hidden files in file browser" />
      <FileDropEditorPane />
    </Section>
  )
}

const PRINT_INFO_OPTIONS: PrintInfoType[] = [
  'none',
  'syntaxName',
  'documentName',
  'filePath',
  'printDate',
  'pageNumber',
  'lastModifiedDate',
]
const PRINT_INFO_LABELS: Record<PrintInfoType, string> = {
  none: 'None',
  syntaxName: 'Syntax Name',
  documentName: 'Document Name',
  filePath: 'File Path',
  printDate: 'Print Date',
  pageNumber: 'Page Number',
  lastModifiedDate: 'Last Modified Date',
}
const ALIGN_OPTIONS: PrintAlignmentType[] = ['left', 'center', 'right']
const ALIGN_LABELS: Record<PrintAlignmentType, string> = {
  left: 'Left',
  center: 'Center',
  right: 'Right',
}

function PrintPane({ settings }: { settings: Settings }) {
  return (
    <Section title="Print">
      <NumberField settings={settings} id="printFontSize" label="Print font size" min={6} max={48} />
      <BoolField settings={settings} id="printBackground" label="Print background colors" />
      <BoolField settings={settings} id="printsLineNumbers" label="Print line numbers" />
      <BoolField settings={settings} id="printsInvisibles" label="Print invisible characters" />
      <BoolField settings={settings} id="printHeaderAndFooter" label="Print header and footer" />
      <SelectField<keyof Settings, PrintInfoType> settings={settings} id="primaryHeaderContent" label="Primary header" options={PRINT_INFO_OPTIONS} labels={PRINT_INFO_LABELS} />
      <SelectField<keyof Settings, PrintAlignmentType> settings={settings} id="primaryHeaderAlignment" label="Primary header alignment" options={ALIGN_OPTIONS} labels={ALIGN_LABELS} />
      <SelectField<keyof Settings, PrintInfoType> settings={settings} id="secondaryHeaderContent" label="Secondary header" options={PRINT_INFO_OPTIONS} labels={PRINT_INFO_LABELS} />
      <SelectField<keyof Settings, PrintAlignmentType> settings={settings} id="secondaryHeaderAlignment" label="Secondary header alignment" options={ALIGN_OPTIONS} labels={ALIGN_LABELS} />
      <SelectField<keyof Settings, PrintInfoType> settings={settings} id="primaryFooterContent" label="Primary footer" options={PRINT_INFO_OPTIONS} labels={PRINT_INFO_LABELS} />
      <SelectField<keyof Settings, PrintAlignmentType> settings={settings} id="primaryFooterAlignment" label="Primary footer alignment" options={ALIGN_OPTIONS} labels={ALIGN_LABELS} />
      <SelectField<keyof Settings, PrintInfoType> settings={settings} id="secondaryFooterContent" label="Secondary footer" options={PRINT_INFO_OPTIONS} labels={PRINT_INFO_LABELS} />
      <SelectField<keyof Settings, PrintAlignmentType> settings={settings} id="secondaryFooterAlignment" label="Secondary footer alignment" options={ALIGN_OPTIONS} labels={ALIGN_LABELS} />
    </Section>
  )
}

function FindPane({ settings }: { settings: Settings }) {
  return (
    <Section title="Find">
      <BoolField settings={settings} id="findUsesRegularExpression" label="Use regular expressions" />
      <BoolField settings={settings} id="findIgnoresCase" label="Ignore case" />
      <BoolField settings={settings} id="findInSelection" label="Find in selection" />
      <BoolField settings={settings} id="findIsWrap" label="Wrap around" />
      <BoolField settings={settings} id="findMatchesFullWord" label="Match full word" />
      <BoolField settings={settings} id="findSearchesIncrementally" label="Incremental search" />
      <BoolField settings={settings} id="findTextIsLiteralSearch" label="Literal Unicode search" />
      <BoolField settings={settings} id="findTextIgnoresDiacriticMarks" label="Ignore diacritic marks" />
      <BoolField settings={settings} id="findTextIgnoresWidth" label="Ignore full/half width" />
      <BoolField settings={settings} id="findRegexIsSingleline" label="Single-line regex dot" />
      <BoolField settings={settings} id="findRegexIsMultiline" label="Multiline regex anchors" />
      <BoolField settings={settings} id="findRegexUsesUnicodeBoundaries" label="Unicode word boundaries" />
      <BoolField settings={settings} id="findRegexUnescapesReplacementString" label="Unescape replacement strings" />
      <BoolField settings={settings} id="folderFindUsesRegularExpression" label="Folder find regex" />
      <BoolField settings={settings} id="folderFindIgnoresCase" label="Folder find ignore case" />
      <BoolField settings={settings} id="folderFindIncludesHiddenFiles" label="Folder find includes hidden files" />
      <BoolField settings={settings} id="folderFindIncludesOtherFileTypes" label="Folder find includes other file types" />
    </Section>
  )
}

function KeyBindingsPane() {
  return (
    <Section title="Key Bindings">
      <KeyBindingsEditorPane />
    </Section>
  )
}

function SyntaxPane({ settings }: { settings: Settings }) {
  return (
    <>
      <Section title="Syntax">
        <TextField settings={settings} id="syntax" label="Default syntax" />
        <NumberField settings={settings} id="maximumRecentSyntaxCount" label="Recent syntax count" min={0} max={30} />
        <BoolField settings={settings} id="usesTreeSitter" label="Use advanced highlighting (tree-sitter) where available" />
      </Section>
      <SyntaxEditorPane />
    </>
  )
}

function ThemePane({ settings }: { settings: Settings }) {
  return (
    <>
      <Section title="Theme">
        <BoolField settings={settings} id="pinsThemeAppearance" label="Pin theme appearance" />
        <TextField settings={settings} id="printTheme" label="Print theme" />
      </Section>
      <ThemeEditorPane />
    </>
  )
}

function MultipleReplacePane({ settings }: { settings: Settings }) {
  return (
    <Section title="Multiple Replace">
      <TextField settings={settings} id="selectedMultipleReplaceSettingName" label="Selected definition" />
      <NumberField settings={settings} id="findResultViewFontSize" label="Result font size" min={8} max={36} />
    </Section>
  )
}

function AboutPane() {
  return (
    <Section title="About CotEditor for Windows">
      <div className={styles.about}>
        <p>Unofficial private Windows port of CotEditor.</p>
        <p>The original CotEditor project is a lightweight plain-text editor for macOS.</p>
        <p>Source behavior is tracked against upstream CotEditor 7.x. macOS-only features are adapted for Windows.</p>
        <p>Original project: coteditor.com</p>
      </div>
    </Section>
  )
}
