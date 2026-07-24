/**
 * Typed IPC contract shared between main, preload, and renderer.
 *
 * Invoke channels: renderer -> main request/response.
 * Push channels: main -> renderer one-way broadcasts.
 */

import type { DocumentMeta, LineEnding } from '@shared/documents/types'
import type { InconsistentLineEndingItem } from '@shared/text/lineEndingScan'
import type { IncompatibleCharacterItem } from '@shared/text/incompatibleScan'
import type { FileScope } from '@shared/find/fileScope'

export type Appearance = 'system' | 'light' | 'dark'

export interface WindowState {
  maximized: boolean
  focused: boolean
  fullscreen: boolean
  /** resolved from the per-window appearance + OS theme */
  effectiveDark: boolean
  appearance: Appearance
  alwaysOnTop: boolean
  opacity: number
}

/** renderer -> main */
export const Invoke = {
  winMinimize: 'win:minimize',
  winToggleMaximize: 'win:toggle-maximize',
  winClose: 'win:close',
  winGetState: 'win:get-state',
  winSetAppearance: 'win:set-appearance',
  winSetAlwaysOnTop: 'win:set-always-on-top',
  winSetOpacity: 'win:set-opacity',
  winToggleFullscreen: 'win:toggle-fullscreen',
  winNew: 'win:new',
  winList: 'win:list',
  winFocus: 'win:focus',
  /** files a freshly created document window should open on boot ( -> string[]), consumed once */
  winPendingOpenPaths: 'win:pending-open-paths',
  /** whether the pending-open-paths window should apply Prevent Editing ( -> boolean), consumed once */
  winPendingOpenReadOnly: 'win:pending-open-read-only',
  /** close for real, bypassing the dirty-documents interception */
  winDestroy: 'win:destroy',

  appShowAbout: 'app:show-about',
  appOpenSettings: 'app:open-settings',
  appShowMessage: 'app:show-message',
  /** system beep (Swift: NSSound.beep) */
  appBeep: 'app:beep',
  appPrint: 'app:print',
  /** print a renderer-built static print document ({ html } -> boolean; backgrounds via print-color-adjust CSS) */
  appPrintHtml: 'app:print-html',
  appPageSetup: 'app:page-setup',
  clipboardReadText: 'clipboard:read-text',
  clipboardWrite: 'clipboard:write',

  settingsGetAll: 'settings:get-all',
  settingsSet: 'settings:set',
  settingsExportDialog: 'settings:export-dialog',
  settingsImportDialog: 'settings:import-dialog',

  shellOpenExternal: 'shell:open-external',

  docNew: 'doc:new',
  /** show the open panel and open the chosen files (optional DocOpenDialogOptions payload) */
  docOpenDialog: 'doc:open-dialog',
  /** show the open panel, then open the chosen files in a NEW document window
   * (used from a folder window so the folder window stays dedicated to its folder);
   * optional DocOpenDialogOptions payload */
  docOpenDialogNewWindow: 'doc:open-dialog-new-window',
  /** open the given files in a NEW document window ({ paths: string[] }) */
  docOpenNewWindow: 'doc:open-new-window',
  docOpenPath: 'doc:open-path',
  /** document IDs whose file is `path` or a child of it ({ path } -> string[]) */
  docDocumentsAtPath: 'doc:documents-at-path',
  docSave: 'doc:save',
  docClose: 'doc:close',
  docSetDirty: 'doc:set-dirty',
  /** report the frontmost document tab for session persistence ({ docId: string | null }) */
  docSetActive: 'doc:set-active',
  docSetLineEnding: 'doc:set-line-ending',
  docRevert: 'doc:revert',
  /** re-read a document from disk, discarding buffer changes (external-change "Update") */
  docReloadFromDisk: 'doc:reload-from-disk',
  /** push the dirty buffer text for crash-safe autosave ({ docId, text }) */
  docAutosave: 'doc:autosave',
  /** documents to restore at launch: session files + autosaved buffers ( -> SessionRestoreItem[]) */
  sessionPending: 'session:pending',
  docRecents: 'doc:recents',
  docClearRecents: 'doc:clear-recents',
  docShowInExplorer: 'doc:show-in-explorer',
  docCopyPath: 'doc:copy-path',
  docConfirmClose: 'doc:confirm-close',
  /** open/save-time warnings for a document (inconsistent line endings + incompatible chars) */
  docWarnings: 'doc:warnings',
  /** live check of the current buffer text against a target encoding (incompatible chars) */
  encodingLossyCheck: 'encoding:lossy-check',
  /** re-read the file bytes and decode them with a different encoding */
  docReinterpret: 'doc:reinterpret',
  /** dry-run a Convert: report characters that cannot round-trip through an encoding */
  docPrepareConvert: 'doc:prepare-convert',
  /** update a document's encoding/BOM in place (Convert) */
  docSetEncoding: 'doc:set-encoding',
  /** the encoding menu list built from the user's encoding priority list */
  encodingsAvailable: 'encoding:available',

  /** list the bundled syntax display names */
  syntaxList: 'syntax:list',
  /** fetch a normalized Syntax by name ({ name } -> Syntax | null) */
  syntaxGet: 'syntax:get',
  /** resolve a syntax name for a document ({ filename?, firstLine? } -> string | null) */
  syntaxResolve: 'syntax:resolve',
  /** list syntaxes with their origin ( -> SyntaxListItem[]) */
  syntaxListDetailed: 'syntax:list-detailed',
  /** raw package JSON files of a syntax for the editor ({ name } -> SyntaxFilesPayload | null) */
  syntaxGetFiles: 'syntax:get-files',
  /** write a user syntax package ({ name, files } -> UserDataWriteResult) */
  syntaxSave: 'syntax:save',
  /** delete a user syntax; deleting a customized bundled one restores it ({ name } -> UserDataWriteResult) */
  syntaxDelete: 'syntax:delete',
  /** rename a user syntax ({ name, newName } -> UserDataWriteResult) */
  syntaxRename: 'syntax:rename',
  /** create a new empty user syntax ( -> UserDataCreateResult) */
  syntaxCreate: 'syntax:create',
  /** duplicate any syntax into a user copy ({ name } -> UserDataCreateResult) */
  syntaxDuplicate: 'syntax:duplicate',
  /** export a syntax package to a user-picked file ({ name } -> UserDataWriteResult) */
  syntaxExportDialog: 'syntax:export-dialog',
  /** import a .cotsyntax (or legacy single JSON) via dialog ( -> UserDataCreateResult) */
  syntaxImportDialog: 'syntax:import-dialog',

  /** list the bundled theme names */
  themeList: 'theme:list',
  /** fetch a raw .cottheme JSON string by name ({ name } -> string | null) */
  themeGet: 'theme:get',
  /** list themes with their origin ( -> ThemeListItem[]) */
  themeListDetailed: 'theme:list-detailed',
  /** write a user theme ({ name, json } -> UserDataWriteResult) */
  themeSave: 'theme:save',
  /** delete a user theme; deleting a customized bundled one restores it ({ name } -> UserDataWriteResult) */
  themeDelete: 'theme:delete',
  /** rename a user theme ({ name, newName } -> UserDataWriteResult) */
  themeRename: 'theme:rename',
  /** duplicate any theme into a user copy ({ name } -> UserDataCreateResult) */
  themeDuplicate: 'theme:duplicate',
  /** export a theme to a user-picked file ({ name } -> UserDataWriteResult) */
  themeExportDialog: 'theme:export-dialog',
  /** import a .cottheme via dialog ( -> UserDataCreateResult) */
  themeImportDialog: 'theme:import-dialog',

  /** list the saved multiple-replace definition names (-> string[]) */
  replacementsList: 'replacements:list',
  /** fetch a raw .cotrpl JSON string by name ({ name } -> string | null) */
  replacementsGet: 'replacements:get',
  /** write a .cotrpl definition ({ name, json } -> ReplacementsWriteResult) */
  replacementsSave: 'replacements:save',
  /** delete a definition ({ name } -> ReplacementsWriteResult) */
  replacementsDelete: 'replacements:delete',
  /** rename a definition ({ name, newName } -> ReplacementsWriteResult) */
  replacementsRename: 'replacements:rename',
  /** create a new untitled definition (-> ReplacementsCreateResult) */
  replacementsCreate: 'replacements:create',

  /** Unicode Character Database info for each scalar of a string ({ text } -> ScalarInfo[]) */
  ucdInspect: 'ucd:inspect',
  /** byte length of a text in a target encoding ({ text, encoding } -> number | null if unencodable) */
  textByteCount: 'text:byte-count',

  /** tree-sitter WASM bytes ({ module } -> Uint8Array | null; 'core' = the engine) */
  treeSitterGrammar: 'tree-sitter:grammar',
  /** a grammar's bundled outline.scm query source ({ module } -> string | null) */
  treeSitterOutlineQuery: 'tree-sitter:outline-query',

  /** the Scripts menu tree ( -> ScriptMenuItem[]) */
  scriptsList: 'scripts:list',
  /** a script's I/O directives ({ path } -> ScriptIO) */
  scriptsDescribe: 'scripts:describe',
  /** run a script with stdin input ({ path, input } -> ScriptRunResult) */
  scriptsRun: 'scripts:run',
  /** reveal the user Scripts folder in Explorer */
  scriptsOpenFolder: 'scripts:open-folder',

  /** pick a folder via dialog without opening it ( -> string | null) */
  folderChooseDialog: 'folder:choose-dialog',
  /** open a folder in its own new window (upstream DirectoryDocument) ({ path }) */
  folderNewWindow: 'folder:new-window',
  /** open a specific folder path as this window's browsing root ({ path } -> FolderOpenResult | null) */
  folderOpenPath: 'folder:open-path',
  /** the folder this window was created to browse, pulled once on boot ( -> string | null) */
  folderSessionRoot: 'folder:session-root',
  /** list a directory's entries, registering a live watch on it ({ path } -> FolderReadResult) */
  folderReadDir: 'folder:read-dir',
  /** drop the live watch of a collapsed directory ({ path }) */
  folderUnwatchDir: 'folder:unwatch-dir',
  /** file operation in the browsed folder ({ op, path, ... } -> FolderOpResult) */
  folderFileOp: 'folder:file-op',
  /** read an image file as a data URL for the preview pane ({ path } -> string | null) */
  folderReadImage: 'folder:read-image',
  /** start a Find in Folder search (FolderSearchRequest; results stream as pushes) */
  folderSearchStart: 'folder-search:start',
  /** cancel the running Find in Folder search */
  folderSearchCancel: 'folder-search:cancel',
} as const

/** main -> renderer */
export const Push = {
  winStateChanged: 'win:state-changed',
  settingsChanged: 'settings:changed',
  /** open the settings window on a specific pane ({ pane: string }) */
  settingsShowPane: 'settings:show-pane',
  menuCommand: 'menu:command',
  /** main opened a file targeted at this window (drag onto app, second instance, recents) */
  docOpenInWindow: 'doc:open-in-window',
  /** focus a document that is already open in this renderer window */
  docActivate: 'doc:activate',
  /** a filesystem operation removed a document that was still open */
  docClosed: 'doc:closed',
  docMetaChanged: 'doc:meta-changed',
  /** the document's raw text/encoding changed (open/save/revert): re-fetch docWarnings */
  docWarningsChanged: 'doc:warnings-changed',
  /** the OS/user asked to close the window; renderer confirms dirty docs then invokes winDestroy */
  winCloseRequested: 'win:close-requested',
  /** file changed on disk and the conflict policy is "revert": replace the buffer */
  docExternalUpdate: 'doc:external-update',
  /** file changed on disk and the conflict policy is "notify": ask the user Keep/Update */
  docExternalConflict: 'doc:external-conflict',
  /** file changed on disk and the conflict policy is "ignore": a subtle indicator hook */
  docExternalChanged: 'doc:external-changed',
  /** contents of a watched directory in the browsed folder changed: re-read it */
  folderDirChanged: 'folder:dir-changed',
  /** a folder was opened as this window's browsing root (dialog, CLI, drag) */
  folderOpened: 'folder:opened',
  /** a batch of Find in Folder results ({ searchId, files: FolderSearchFileResult[] }) */
  folderSearchResults: 'folder-search:results',
  /** the Find in Folder walk finished ({ searchId, fileCount, matchCount, error? }) */
  folderSearchDone: 'folder-search:done',
  /** the syntax library changed (user save/delete/rename): re-fetch lists and open syntaxes */
  syntaxesChanged: 'syntax:changed',
  /** the theme library changed (user save/delete/rename): re-fetch lists and re-apply */
  themesChanged: 'theme:changed',
} as const

/** payload of Push.docExternalUpdate: fresh on-disk contents to replace the buffer with */
export interface DocExternalUpdatePayload {
  docId: string
  text: string
  meta: DocumentMeta
}

/** payload of Push.docExternalConflict: prompt the user to Keep or Update */
export interface DocExternalConflictPayload {
  docId: string
  displayName: string
}

/**
 * Optional payload for Invoke.docOpenDialog / Invoke.docOpenDialogNewWindow.
 * Backward compatible: callers may pass nothing (behavior lands in package F).
 */
export interface DocOpenDialogOptions {
  /** show dotfiles/hidden files in the open panel */
  showHiddenFiles?: boolean
  /** open the chosen document(s) with editing prevented */
  readOnly?: boolean
}

/**
 * Payload of Push.docOpenInWindow: a freshly opened document plus optional
 * open-time hints. Extends DocumentOpenResult with ad-hoc fields set by the
 * opener (restoreText/goto/syntax) — typed loosely at the consumer.
 */
export interface DocOpenInWindowPayload {
  /** open the document with editing prevented (readOnly / --readonly) */
  readOnly?: boolean
  /** untitled buffer content forwarded by the CLI (piped stdin) */
  restoreText?: string
  /** place the caret at this 1-based line/column after opening (cot -l/-c/--goto) */
  goto?: { line: number; column: number }
  /** assign this syntax to the freshly opened document (cot -s/--syntax) */
  syntax?: string
}

export interface SettingsChangedPayload {
  key: string
  value: unknown
}

export interface WindowListItem {
  id: number
  title: string
  focused: boolean
}

export type SettingsFileDialogResult =
  | { ok: true; path: string; imported?: number; warnings?: string[] }
  | { ok: false; canceled?: boolean; error?: string }

export interface ClipboardWriteRequest {
  text: string
  html?: string
}

/** result of Invoke.docWarnings: the document's open/save-time warning data */
export interface DocumentWarnings {
  /** the majority (base) line ending the inconsistencies are measured against */
  base: LineEnding
  /** line endings differing from the base, from the last decoded file text */
  inconsistentLineEndings: InconsistentLineEndingItem[]
  /** characters incompatible with the document's encoding (empty for Unicode) */
  incompatibleCharacters: IncompatibleCharacterItem[]
}

/** payload of Push.docWarningsChanged */
export interface DocWarningsChangedPayload {
  docId: string
}

/** request for Invoke.encodingLossyCheck: live text scanned against a target encoding */
export interface EncodingLossyCheckRequest {
  text: string
  encoding: string
}

/** one row of the Text Encoding menu; `section` groups rows separated by nulls in the list */
export interface EncodingMenuItem {
  /** WHATWG encoding label, e.g. 'utf-8', 'shift_jis' */
  label: string
  /** human-readable name, e.g. 'Unicode (UTF-8)' */
  displayName: string
  /** section index; a separator is drawn wherever it changes between rows */
  section: number
}

/** a character that cannot round-trip through a target encoding */
export interface IncompatibleChar {
  /** the offending character (a full Unicode code point) */
  char: string
  /** its UTF-16 offset in the source text */
  index: number
}

/** result of a Convert dry-run (docPrepareConvert) */
export interface ConvertCheck {
  lossy: boolean
  incompatibles: IncompatibleChar[]
}

/** result of a Reinterpret (docReinterpret); failure carries the reason for the alert */
export type ReinterpretResult =
  | { ok: true; meta: DocumentMeta; text: string }
  | { ok: false; code: ReinterpretErrorCode }

export type ReinterpretErrorCode = 'noFile' | 'failed'

/** result of a multiple-replace definition write (save/delete/rename) */
export type ReplacementsWriteResult = { ok: true } | { ok: false; error: string }

/** result of creating a new untitled multiple-replace definition */
export type ReplacementsCreateResult =
  | { ok: true; name: string }
  | { ok: false; error: string }

/** one document to restore at launch (Invoke.sessionPending result rows) */
export interface SessionRestoreItem {
  meta: DocumentMeta
  /** the on-disk (or empty, for untitled) text the document record was created with */
  text: string
  /** unsaved buffer content recovered from autosave; apply over `text` and mark dirty */
  autosaveText: string | null
  /** the tab to select after all items are added; at most one item is marked */
  active: boolean
}

/** where a syntax/theme comes from: bundled read-only, bundled with a user override, or user-created */
export type UserDataOrigin = 'bundled' | 'customized' | 'user'

export interface SyntaxListItem {
  name: string
  kind: 'general' | 'code'
  origin: UserDataOrigin
}

export interface ThemeListItem {
  name: string
  origin: UserDataOrigin
}

/** raw JSON documents of a .cotsyntax package, as edited by the syntax editor */
export interface SyntaxFilesPayload {
  info: string
  edit?: string
  completion?: string
  highlights?: string
  outlines?: string
}

export type UserDataWriteResult = { ok: true } | { ok: false; error: string }

export type UserDataCreateResult = { ok: true; name: string } | { ok: false; error: string }

/** one Unicode scalar's Character Database details (Invoke.ucdInspect result rows) */
export interface ScalarInfo {
  char: string
  codePoint: number
  /** formatted 'U+0041' */
  display: string
  name: string
  block: string
  /** general category display name, e.g. 'Uppercase Letter' */
  category: string
  /** general category code, e.g. 'Lu' */
  categoryCode: string
  /** true when the scalar is a deprecated Unicode code point (UCD PropList Deprecated) */
  deprecated?: boolean
}

/** what a folder-browser row points at; symlinks/.lnk shortcuts carry their resolved kind */
export type FolderEntryKind = 'file' | 'directory'

export interface FolderEntry {
  /** entry name as shown (with extension) */
  name: string
  /** absolute path of the entry itself (for symlinks/.lnk: the link file) */
  path: string
  kind: FolderEntryKind
  /** true for NTFS symlinks/junctions and resolved .lnk shortcuts */
  isAlias: boolean
  /** absolute target path when isAlias (open/browse this instead) */
  aliasTarget: string | null
  /** dotfiles (hidden unless Show Hidden Files) */
  hidden: boolean
}

export interface FolderOpenResult {
  /** absolute root path of the browsed folder */
  root: string
  /** display name (folder base name) */
  name: string
}

export type FolderReadResult =
  | { ok: true; path: string; entries: FolderEntry[]; truncated: boolean }
  | { ok: false; path: string; error: string }

export type FolderFileOpRequest =
  | { op: 'createFile'; dir: string }
  | { op: 'createFolder'; dir: string }
  | { op: 'rename'; path: string; newName: string }
  | { op: 'duplicate'; path: string }
  | { op: 'trash'; path: string }
  | { op: 'reveal'; path: string }
  | { op: 'copyPath'; path: string }

export type FolderOpResult =
  | { ok: true; path?: string }
  | { ok: false; error: string }

/** payload of Push.folderDirChanged */
export interface FolderDirChangedPayload {
  /** absolute path of the directory whose direct children changed */
  dir: string
}

/** Find in Folder request (Invoke.folderSearchStart) */
export interface FolderSearchRequest {
  /** absolute folder to walk */
  root: string
  pattern: string
  usesRegex: boolean
  ignoresCase: boolean
  includesHiddenFiles: boolean
  /** search files with binary-looking extensions too */
  includesOtherFileTypes: boolean
  /** optional file scope narrowing which files are searched; null/undefined = no scope */
  scope?: FileScope | null
}

export interface FolderSearchMatch {
  from: number
  to: number
  /** 1-based */
  line: number
  column: number
  /** the matched line's text (trimmed to a sane length) */
  lineText: string
}

export interface FolderSearchFileResult {
  path: string
  matches: FolderSearchMatch[]
}

/** payload of Push.folderSearchResults */
export interface FolderSearchResultsPayload {
  searchId: number
  files: FolderSearchFileResult[]
}

/** payload of Push.folderSearchDone */
export interface FolderSearchDonePayload {
  searchId: number
  /** text files scanned */
  fileCount: number
  matchCount: number
  error?: string
}
