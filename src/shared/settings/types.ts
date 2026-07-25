/**
 * Settings schema ported from CotEditor's DefaultKeys.swift / DefaultSettings.swift.
 *
 * Field names follow the Swift `DefaultKeys` property names (camelCase), not the raw
 * UserDefaults string keys. Keys with no Windows counterpart (Sparkle updates, the
 * cot CLI install location) are intentionally omitted.
 */

import type { Appearance } from '../ipc/channels'
import type { FileScope } from '../find/fileScope'

export type NoDocumentOnLaunchOption = 'untitledDocument' | 'openPanel' | 'none'

export type DocumentConflictOption = 'ignore' | 'notify' | 'revert'

export type WritingDirection = 'ltr' | 'rtl' | 'vertical'

export type LineEnding = 'lf' | 'crlf' | 'cr'

/** content variants printable in a header/footer segment */
export type PrintInfoType =
  | 'none'
  | 'syntaxName'
  | 'documentName'
  | 'filePath'
  | 'printDate'
  | 'pageNumber'
  | 'lastModifiedDate'

export type PrintAlignmentType = 'left' | 'center' | 'right'

/** unit for the advanced character count feature */
export type CharacterCountUnit = 'graphemeCluster' | 'unicodeScalar' | 'utf16' | 'byte'

export type UnicodeNormalizationForm =
  | 'nfd'
  | 'nfc'
  | 'nfkd'
  | 'nfkc'
  | 'nfkcCaseFold'
  | 'modifiedNFD'
  | 'modifiedNFC'

export type FontType = 'standard' | 'monospaced'

/** sources drawn from for the completion word list (Swift: CompletionWordTypes OptionSet) */
export type CompletionWordType = 'standard' | 'document' | 'syntax'

/** per-mode editor behavior options (Swift: ModeOptions.swift) */
export interface ModeOptions {
  fontType: FontType
  /** delete adjacent whitespace when deleting a word */
  smartInsertDelete: boolean
  automaticQuoteSubstitution: boolean
  automaticDashSubstitution: boolean
  automaticTextReplacement: boolean
  /** insert a period on double-space */
  automaticPeriodSubstitution: boolean
  /** auto-insert the closing bracket/quote when typing the opening one */
  automaticSymbolBalancing: boolean
  continuousSpellChecking: boolean
  grammarChecking: boolean
  automaticSpellingCorrection: boolean
  completionWordTypes: CompletionWordType[]
  /** show the completion list automatically while typing */
  automaticCompletion: boolean
  /** indentation style for documents in this mode; 'inherit' defers to the global Edit setting */
  indentStyle: 'inherit' | 'space' | 'tab'
  /** indent width in spaces; 0 defers to the global tab width */
  indentWidth: number
}

export type SyntaxKind = 'general' | 'code'

/** mode options per syntax kind, with optional per-syntax overrides */
export interface Modes {
  general: ModeOptions
  code: ModeOptions
  syntaxes?: Record<string, Partial<ModeOptions>>
}

/** a text snippet insertable from the menu or by shortcut (Swift: Snippet) */
export interface SnippetItem {
  name: string
  /** syntax name the snippet applies to; undefined = all */
  scope?: string
  /** accelerator string, e.g. 'Ctrl+Shift+1'; undefined = menu-only */
  shortcut?: string
  /** insertion text; <<<CURSOR>>> marks the caret, <<<SELECTION>>> wraps the selection */
  format: string
}

/** an item of the file-drop insertion snippets (Swift: FileDropItem) */
export interface FileDropItem {
  format: string
  extensions?: string[]
  /** syntax name the item applies to; undefined = all */
  scope?: string
}

export interface Settings {
  // General
  /** restore open windows on relaunch */
  quitAlwaysKeepsWindows: boolean
  noDocumentOnLaunchOption: NoDocumentOnLaunchOption
  enablesAutosaveInPlace: boolean
  /** behavior when an open file is modified by another process */
  documentConflictOption: DocumentConflictOption
  suppressesInconsistentLineEndingAlert: boolean

  // Appearance
  fontName: string
  fontSize: number
  shouldAntialias: boolean
  ligature: boolean
  monospacedFontName: string
  monospacedFontSize: number
  monospacedShouldAntialias: boolean
  monospacedLigature: boolean
  /** line height as a multiple of the font size */
  lineHeight: number
  documentAppearance: Appearance
  prefersOpaqueBarBackground: boolean
  /** editor window opacity, 0.2–1.0 */
  windowAlpha: number
  theme: string
  /** keep the theme even when it mismatches the window appearance */
  pinsThemeAppearance: boolean

  // Window
  windowWidth: number | null
  windowHeight: number | null
  /**
   * where a newly opened document goes, mirroring `NSWindow.UserTabbingPreference`:
   * -1 = respect the system, 0 = manual, 1 = always, 2 = inFullScreen.
   * Windows has no system preference, so -1 resolves as inFullScreen
   * (the macOS factory default). See `shared/documents/tabbing.ts`.
   */
  windowTabbing: number
  showLineNumbers: boolean
  showInvisibles: boolean
  showInvisibleNewLine: boolean
  showInvisibleTab: boolean
  showInvisibleSpace: boolean
  /** show full-width and other non-standard whitespaces */
  showInvisibleWhitespaces: boolean
  /** show control characters (Swift raw key: showOtherInvisibleChars) */
  showInvisibleControl: boolean
  showIndentGuides: boolean
  showPageGuide: boolean
  pageGuideColumn: number
  highlightCurrentLine: boolean
  wrapLines: boolean
  enablesHangingIndent: boolean
  /** extra indent width for wrapped lines, in spaces */
  hangingIndentWidth: number
  writingDirection: WritingDirection
  /** rate of extra scroll space below the last line, 0–1 */
  overscrollRate: number
  showStatusBarLines: boolean
  showStatusBarChars: boolean
  showStatusBarWords: boolean
  /** show character location (offset from document start) */
  showStatusBarLocation: boolean
  showStatusBarLine: boolean
  showStatusBarColumn: boolean

  // Edit
  /** insert spaces instead of a tab character */
  autoExpandTab: boolean
  tabWidth: number
  /** detect the indent style from document content on open */
  detectsIndentStyle: boolean
  autoIndent: boolean
  /** indent the whole line with the Tab key when the cursor is at the line head */
  indentWithTabKey: boolean
  autoTrimsTrailingWhitespace: boolean
  trimsWhitespaceOnlyLines: boolean
  insertsCommentDelimitersAfterIndent: boolean
  /** add a space after inline comment delimiters when commenting out */
  appendsCommentSpacer: boolean
  /** Swift raw key: autoLinkDetectionKey */
  autoLinkDetection: boolean
  highlightBraces: boolean
  /** highlight other instances of the selected text */
  highlightSelectionInstance: boolean
  /** delay in seconds before instance highlight appears */
  selectionInstanceHighlightDelay: number

  // Mode
  modes: Modes

  // Format
  /** Swift raw key: defaultLineEndCharCode */
  lineEnding: LineEnding
  /** encoding candidates in detection/menu order; null = menu separator */
  encodingList: (string | null)[]
  /** WHATWG encoding label for new documents (Swift raw key: encodingInNew) */
  encoding: string
  saveUTF8BOM: boolean
  /** respect encoding declarations in the document content */
  referToEncodingTag: boolean
  /** default syntax name for new documents (Swift raw key: defaultColoringStyleName) */
  syntax: string
  hiddenSyntaxes: string[]
  /** custom syntax-menu order (names first, in this order); the rest follow alphabetically */
  syntaxOrder: string[]
  /** use the tree-sitter engine for supported syntaxes (regex is the fallback) */
  usesTreeSitter: boolean

  // Snippets
  snippets: SnippetItem[]
  fileDropArray: FileDropItem[]

  // Print
  printFontSize: number
  /** null = use the current editor theme */
  printTheme: string | null
  printBackground: boolean
  // Note: printsLineNumbers / printsInvisibles are deliberately absent. Their
  // Swift setters write only to the NSPrintInfo, never to UserDefaults; each
  // job seeds them from the document's current line-number / invisibles
  // visibility (Swift: Document.printOperation(withSettings:)).
  printHeaderAndFooter: boolean
  primaryHeaderContent: PrintInfoType
  primaryHeaderAlignment: PrintAlignmentType
  secondaryHeaderContent: PrintInfoType
  secondaryHeaderAlignment: PrintAlignmentType
  primaryFooterContent: PrintInfoType
  primaryFooterAlignment: PrintAlignmentType
  secondaryFooterContent: PrintInfoType
  secondaryFooterAlignment: PrintAlignmentType

  // Find panel
  findHistory: string[]
  replaceHistory: string[]
  findUsesRegularExpression: boolean
  findIgnoresCase: boolean
  findInSelection: boolean
  /** wrap search around the document end */
  findIsWrap: boolean
  findMatchesFullWord: boolean
  findSearchesIncrementally: boolean
  /** compare exact Unicode sequences instead of canonical equivalents */
  findTextIsLiteralSearch: boolean
  findTextIgnoresDiacriticMarks: boolean
  /** ignore full-/half-width form differences */
  findTextIgnoresWidth: boolean
  /** `.` matches newlines (Swift raw key: findRegexIsSingleline) */
  findRegexIsSingleline: boolean
  /** `^`/`$` match line boundaries (Swift raw key: findRegexIsMultiline) */
  findRegexIsMultiline: boolean
  /** Swift raw key: regexUsesUnicodeBoundaries */
  findRegexUsesUnicodeBoundaries: boolean
  /** interpret \n etc. in the replacement string (Swift raw key: regexUnescapesReplacementString) */
  findRegexUnescapesReplacementString: boolean
  folderFindUsesRegularExpression: boolean
  folderFindIgnoresCase: boolean
  folderFindIncludesHiddenFiles: boolean
  folderFindIncludesOtherFileTypes: boolean
  /** named file scopes available to Folder Find, keyed by scope name (Swift: folderFindSavedScopes) */
  folderFindSavedScopes: Record<string, FileScope>
  /** name of the currently selected Folder Find file scope; null = no scope */
  folderFindSelectedScope: string | null

  // Custom surround
  /** remembered Begin string for the Custom Surround dialog */
  beginCustomSurroundString: string
  /** remembered End string for the Custom Surround dialog (empty = reuse Begin) */
  endCustomSurroundString: string

  // Advanced character count
  /** Swift raw key: countOptionUnit */
  countUnit: CharacterCountUnit
  countNormalizationForm: UnicodeNormalizationForm
  countNormalizes: boolean
  countIgnoresNewlines: boolean
  countIgnoresWhitespaces: boolean
  countTreatsConsecutiveWhitespaceAsSingle: boolean
  /** WHATWG encoding label used for byte counting */
  countEncoding: string

  // File browser
  fileBrowserShowsHiddenFiles: boolean
  /** default "Show hidden files" state of the document open dialog accessory */
  openOptionsShowsHiddenFiles: boolean

  // Outline inspector
  outlineViewWrapsLines: boolean
  outlineViewFontSize: number

  // Settings not in the Settings window
  selectedInspectorPaneIndex: number
  /** color code format last used in the color code panel */
  colorCodeType: number
  /** Swift raw key: recentStyleNames */
  recentSyntaxNames: string[]
  /** Swift raw key: showStatusArea */
  showStatusBar: boolean
  showNavigationBar: boolean
  splitViewVertical: boolean
  consoleFontSize: number
  findResultViewFontSize: number
  selectedMultipleReplaceSettingName: string | null
  unicodeHistory: string[]
  regexPatternSortHistory: string[]
  /** user shortcut overrides: commandId -> accelerator ('' removes the default) */
  keyBindings: Record<string, string>
  /** last port version whose What's New panel was shown ('' = never) */
  lastWhatsNewVersion: string
  /** badge shown after a donation (Swift: BadgeType raw value, e.g. 'mug', 'invisible') */
  donationBadgeType: string

  // Hidden settings
  /** file size in bytes above which opening shows an alert */
  largeFileAlertThreshold: number
  savesTextOrientation: boolean
  maximumRecentSyntaxCount: number

  lastVersion: string | null
}

export type SettingsKey = keyof Settings
