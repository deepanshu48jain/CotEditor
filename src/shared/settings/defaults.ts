/**
 * Default setting values ported from CotEditor's DefaultSettings.swift.
 *
 * Windows adaptations: standard font Inter 13 / monospaced font Consolas 12
 * (instead of archived NSFont data), line ending 'lf'.
 */

import type { ModeOptions, Settings, SyntaxKind } from './types'

export const DEFAULT_MODE_OPTIONS: Record<SyntaxKind, ModeOptions> = {
  general: {
    fontType: 'standard',
    smartInsertDelete: true,
    automaticQuoteSubstitution: false,
    automaticDashSubstitution: false,
    automaticTextReplacement: true,
    automaticPeriodSubstitution: false,
    automaticSymbolBalancing: false,
    continuousSpellChecking: true,
    grammarChecking: false,
    automaticSpellingCorrection: false,
    completionWordTypes: ['standard', 'document'],
    automaticCompletion: false,
    indentStyle: 'inherit',
    indentWidth: 0,
  },
  code: {
    fontType: 'monospaced',
    smartInsertDelete: false,
    automaticQuoteSubstitution: false,
    automaticDashSubstitution: false,
    automaticTextReplacement: true,
    automaticPeriodSubstitution: false,
    automaticSymbolBalancing: true,
    continuousSpellChecking: false,
    grammarChecking: false,
    automaticSpellingCorrection: false,
    completionWordTypes: ['document', 'syntax'],
    automaticCompletion: false,
    indentStyle: 'inherit',
    indentWidth: 0,
  },
}

/**
 * Encoding candidates in CotEditor's default order (DefaultSettings+Encodings.swift),
 * expressed as WHATWG encoding labels; null = menu separator.
 *
 * One entry per unique WHATWG decoder; CF encodings folded into an already-listed
 * label or without any WHATWG equivalent are omitted:
 * - dosJapanese (cp932): WHATWG 'shift_jis' is windows-31j — covered by 'shift_jis'
 * - shiftJIS_X0213, macJapanese: no WHATWG equivalent
 * - big5_HKSCS_1999, dosChineseTrad (cp950): WHATWG 'big5' includes HKSCS — covered by 'big5'
 * - big5_E, macChineseTrad, macChineseSimp, EUC_TW: no WHATWG equivalent
 * - EUC_CN (GB 2312) kept as 'gbk' (WHATWG canonical; 'gb2312' is its alias);
 *   dosChineseSimplif (cp936) covered by the same 'gbk'
 * - macKorean: no WHATWG equivalent; dosKorean (cp949): WHATWG 'euc-kr' is
 *   windows-949 — covered by 'euc-kr'
 * - isoLatinThai (ISO 8859-11): WHATWG alias of 'windows-874' — covered
 * - macArabic, macGreek, macHebrew, macCentralEurRoman, macTurkish, macIcelandic:
 *   no WHATWG equivalent (only 'macintosh' and 'x-mac-cyrillic' exist)
 * - isoLatin1 and ASCII: WHATWG aliases of 'windows-1252' — covered
 * - isoLatin5 (ISO 8859-9) kept as its WHATWG canonical name 'windows-1254'
 * - dosLatinUS (cp437), nextStepLatin: no WHATWG equivalent
 * - 'utf-16'/'utf-32' are our own labels for the BOM-carrying variants
 */
export const DEFAULT_ENCODING_PRIORITY: (string | null)[] = [
  'utf-8',
  null,
  'shift_jis',
  'euc-jp',
  'iso-2022-jp',
  null,
  'macintosh',
  'windows-1252',
  null,
  'gb18030',
  'big5',
  'gbk',
  null,
  'euc-kr',
  null,
  'windows-874',
  null,
  'iso-8859-6',
  'windows-1256',
  'iso-8859-7',
  'windows-1253',
  'iso-8859-8',
  'windows-1255',
  'x-mac-cyrillic',
  'iso-8859-5',
  'windows-1251',
  'ibm866',
  null,
  'iso-8859-2',
  'iso-8859-3',
  'iso-8859-4',
  'windows-1254',
  'iso-8859-10',
  'iso-8859-13',
  'iso-8859-14',
  'iso-8859-15',
  'iso-8859-16',
  null,
  'windows-1250',
  null,
  'utf-16',
  'utf-16be',
  'utf-16le',
  'utf-32',
  'utf-32be',
  'utf-32le',
]

/** human-readable names matching CotEditor's encoding menu labels */
export const ENCODING_DISPLAY_NAMES: Record<string, string> = {
  'utf-8': 'Unicode (UTF-8)',
  shift_jis: 'Japanese (Shift JIS)',
  'euc-jp': 'Japanese (EUC)',
  'iso-2022-jp': 'Japanese (ISO 2022-JP)',
  macintosh: 'Western (Mac OS Roman)',
  'windows-1252': 'Western (Windows Latin 1)',
  gb18030: 'Chinese (GB18030)',
  big5: 'Traditional Chinese (Big 5)',
  gbk: 'Simplified Chinese (GB 2312)',
  'euc-kr': 'Korean (EUC)',
  'windows-874': 'Thai (Windows, DOS)',
  'iso-8859-6': 'Arabic (ISO 8859-6)',
  'windows-1256': 'Arabic (Windows)',
  'iso-8859-7': 'Greek (ISO 8859-7)',
  'windows-1253': 'Greek (Windows)',
  'iso-8859-8': 'Hebrew (ISO 8859-8)',
  'windows-1255': 'Hebrew (Windows)',
  'x-mac-cyrillic': 'Cyrillic (Mac OS)',
  'iso-8859-5': 'Cyrillic (ISO 8859-5)',
  'windows-1251': 'Cyrillic (Windows)',
  ibm866: 'Russian (DOS)',
  'iso-8859-2': 'Central European (ISO Latin 2)',
  'iso-8859-3': 'Western (ISO Latin 3)',
  'iso-8859-4': 'Central European (ISO Latin 4)',
  'windows-1254': 'Turkish (ISO Latin 5)',
  'iso-8859-10': 'Nordic (ISO Latin 6)',
  'iso-8859-13': 'Baltic (ISO Latin 7)',
  'iso-8859-14': 'Celtic (ISO Latin 8)',
  'iso-8859-15': 'Western (ISO Latin 9)',
  'iso-8859-16': 'Romanian (ISO Latin 10)',
  'windows-1250': 'Central European (Windows Latin 2)',
  'utf-16': 'Unicode (UTF-16)',
  'utf-16be': 'Unicode (UTF-16BE)',
  'utf-16le': 'Unicode (UTF-16LE)',
  'utf-32': 'Unicode (UTF-32)',
  'utf-32be': 'Unicode (UTF-32BE)',
  'utf-32le': 'Unicode (UTF-32LE)',
}

export const DEFAULT_SETTINGS: Settings = {
  // General
  quitAlwaysKeepsWindows: true,
  noDocumentOnLaunchOption: 'untitledDocument',
  enablesAutosaveInPlace: true,
  documentConflictOption: 'revert',
  suppressesInconsistentLineEndingAlert: false,

  // Appearance
  fontName: 'Inter',
  fontSize: 13,
  shouldAntialias: true,
  ligature: true,
  monospacedFontName: 'Consolas',
  monospacedFontSize: 12,
  monospacedShouldAntialias: true,
  monospacedLigature: false,
  lineHeight: 1.3,
  documentAppearance: 'system',
  prefersOpaqueBarBackground: false,
  windowAlpha: 1.0,
  theme: 'Anura',
  pinsThemeAppearance: false,

  // Window
  windowWidth: null,
  windowHeight: null,
  // -1 = respect the system tabbing preference (macOS factory default)
  windowTabbing: -1,
  showLineNumbers: true,
  showInvisibles: false,
  showInvisibleNewLine: true,
  showInvisibleTab: true,
  showInvisibleSpace: false,
  showInvisibleWhitespaces: true,
  showInvisibleControl: true,
  showIndentGuides: false,
  showPageGuide: false,
  pageGuideColumn: 80,
  highlightCurrentLine: false,
  wrapLines: true,
  enablesHangingIndent: true,
  hangingIndentWidth: 0,
  writingDirection: 'ltr',
  overscrollRate: 0,
  showStatusBarLines: true,
  showStatusBarChars: true,
  showStatusBarWords: false,
  showStatusBarLocation: true,
  showStatusBarLine: true,
  showStatusBarColumn: false,

  // Edit
  autoExpandTab: false,
  tabWidth: 4,
  detectsIndentStyle: true,
  autoIndent: true,
  indentWithTabKey: false,
  autoTrimsTrailingWhitespace: false,
  trimsWhitespaceOnlyLines: false,
  insertsCommentDelimitersAfterIndent: true,
  appendsCommentSpacer: true,
  autoLinkDetection: false,
  highlightBraces: true,
  highlightSelectionInstance: true,
  selectionInstanceHighlightDelay: 0.5,

  // Mode
  modes: {
    general: DEFAULT_MODE_OPTIONS.general,
    code: DEFAULT_MODE_OPTIONS.code,
  },

  // Format
  lineEnding: 'lf',
  encodingList: DEFAULT_ENCODING_PRIORITY,
  encoding: 'utf-8',
  saveUTF8BOM: false,
  referToEncodingTag: true,
  syntax: 'Plain Text',
  hiddenSyntaxes: [],
  syntaxOrder: [],
  usesTreeSitter: true,

  // Snippets
  snippets: [],
  fileDropArray: [
    {
      format: '![<<<FILENAME-NOSUFFIX>>>](<<<RELATIVE-PATH>>>)',
      extensions: ['jpg', 'jpeg', 'gif', 'png'],
      scope: 'Markdown',
    },
    {
      format: '[<<<FILENAME-NOSUFFIX>>>](<<<RELATIVE-PATH>>>)',
      scope: 'Markdown',
    },
    {
      format:
        '<img src="<<<RELATIVE-PATH>>>" alt="<<<FILENAME-NOSUFFIX>>>" title="<<<FILENAME-NOSUFFIX>>>" width="<<<IMAGEWIDTH>>>" height="<<<IMAGEHEIGHT>>>" />',
      extensions: ['jpg', 'jpeg', 'gif', 'png'],
      scope: 'HTML',
    },
    {
      format: '<script type="text/javascript" src="<<<RELATIVE-PATH>>>"></script>',
      extensions: ['js'],
      scope: 'HTML',
    },
    {
      format: '<a href="<<<RELATIVE-PATH>>>" title="<<<FILENAME-NOSUFFIX>>>"></a>',
      extensions: ['html', 'htm', 'php'],
      scope: 'HTML',
    },
    {
      format: 'url("<<<RELATIVE-PATH>>>")',
      scope: 'CSS',
    },
  ],

  // Print
  printFontSize: 13,
  printTheme: null,
  printBackground: false,
  printHeaderAndFooter: true,
  primaryHeaderContent: 'filePath',
  primaryHeaderAlignment: 'left',
  secondaryHeaderContent: 'printDate',
  secondaryHeaderAlignment: 'right',
  primaryFooterContent: 'none',
  primaryFooterAlignment: 'center',
  secondaryFooterContent: 'pageNumber',
  secondaryFooterAlignment: 'center',

  // Find panel
  findHistory: [],
  replaceHistory: [],
  findUsesRegularExpression: false,
  findIgnoresCase: false,
  findInSelection: false,
  findIsWrap: true,
  findMatchesFullWord: false,
  findSearchesIncrementally: true,
  findTextIsLiteralSearch: false,
  findTextIgnoresDiacriticMarks: false,
  findTextIgnoresWidth: false,
  findRegexIsSingleline: false,
  findRegexIsMultiline: true,
  findRegexUsesUnicodeBoundaries: false,
  findRegexUnescapesReplacementString: true,
  folderFindUsesRegularExpression: false,
  folderFindIgnoresCase: false,
  folderFindIncludesHiddenFiles: false,
  folderFindIncludesOtherFileTypes: false,
  folderFindSavedScopes: {},
  folderFindSelectedScope: null,

  // Custom surround
  beginCustomSurroundString: '',
  endCustomSurroundString: '',

  // Advanced character count
  countUnit: 'graphemeCluster',
  countNormalizationForm: 'nfc',
  countNormalizes: false,
  countIgnoresNewlines: false,
  countIgnoresWhitespaces: false,
  countTreatsConsecutiveWhitespaceAsSingle: false,
  countEncoding: 'utf-8',

  // File browser
  fileBrowserShowsHiddenFiles: false,
  openOptionsShowsHiddenFiles: false,

  // Outline inspector
  outlineViewWrapsLines: false,
  outlineViewFontSize: 11,

  // Settings not in the Settings window
  selectedInspectorPaneIndex: 0,
  colorCodeType: 1,
  recentSyntaxNames: [],
  showStatusBar: true,
  showNavigationBar: true,
  splitViewVertical: false,
  consoleFontSize: 11,
  findResultViewFontSize: 11,
  selectedMultipleReplaceSettingName: null,
  unicodeHistory: [],
  regexPatternSortHistory: [],
  keyBindings: {},
  lastWhatsNewVersion: '',
  donationBadgeType: 'mug',

  // Hidden settings
  largeFileAlertThreshold: 200 * 1024 * 1024,
  savesTextOrientation: true,
  maximumRecentSyntaxCount: 6,

  lastVersion: null,
}
