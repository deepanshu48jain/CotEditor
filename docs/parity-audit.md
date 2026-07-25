# CotEditor for Windows Parity Audit

Target: upstream CotEditor 7.x behavior, adapted for a private Windows Electron build.

Tracking target (as of 2026-07-25): upstream's **`main`** branch, which is now the
repository's only branch — `develop` no longer exists. `main` carries the
unreleased 7.0.8 maintenance work and the unreleased 7.1.0 feature work; the
latest shipped release is **7.0.7** (2026-07-12). Port version: **1.21.0**.

Sources:

- CotEditor website: https://coteditor.com/
- Upstream repository: https://github.com/coteditor/CotEditor (branch `main`)
- Upstream changelog: https://github.com/coteditor/CotEditor/blob/main/CHANGELOG.md

Status values:

- Implemented: usable in this port.
- Partial: present, but behavior or UI is incomplete.
- Missing: not implemented yet.
- Windows-adapted: implemented differently because the original feature depends on macOS-only APIs.

## Menus And App Commands

| Area | Upstream target | Windows port status | Notes |
| --- | --- | --- | --- |
| CotEditor > About | About window with project info | Implemented | In-window About panel with version, attribution, and upstream links; What's New panel shows once per port version. |
| CotEditor > Settings | Multi-pane settings window | Implemented | Upstream's nine panes exactly (General, Appearance, Window, Edit, Mode, Format, Snippets, Key Bindings, Donation); syntax and theme editors live inside Format and Appearance. |
| CotEditor > Quit | Quit with unsaved review | Implemented | Ctrl+Q quits the app, reviewing windows one at a time; cancelling any window aborts the quit. With the shipped defaults (autosave in place + keep windows) the review is short-circuited — work autosaves and restores next launch. Closing the last window also quits (a deliberate Windows convention; macOS keeps the app running). |
| File > New/Open/Save/Close/Revert | Document lifecycle | Implemented | Full lifecycle with autosave/session restore, external-change conflict handling, and default-extension-by-syntax on save. New/New Window/New Tab follow the `windowTabbing` preference (see below); a multi-file open puts the batch in one new window as tabs. |
| File > New/New Window/New Tab | Window tabbing preference | Implemented | New `windowTabbing` setting mirrors `NSWindow.UserTabbingPreference` (-1 respect system / 0 manual / 1 always / 2 in full screen; default -1). Windows has no system preference, so -1 resolves to macOS's factory *in full screen* semantics: **File ▸ New opens a new window**. New Window and New Tab force their form. |
| File > Duplicate/Rename/Move To | Document file operations | Implemented | Duplicate mints an untitled copy of the buffer; Rename… validates the name and renames on disk; Move To… picks a directory and moves. All three are visible only while Autosave-in-place is on, matching upstream. |
| File > Revert To | Revert to Saved / Browse All Versions | Windows-adapted | The `Revert To ▸` submenu appears with Autosave on (the flat Revert to Saved item appears with it off), matching upstream's autosave-driven visibility. Browse All Versions… opens a **local** snapshot browser (see the Versions row below), not the macOS system Versions browser. |
| File > Open Folder | Folder document | Windows-adapted | Opens the folder in its own window (upstream DirectoryDocument) with the file-browser sidebar; closing that window closes the folder (no Close Folder command). A folder open at quit restores via the reopen-windows setting. Exists as a *separate* command only because a native Windows dialog cannot offer files and folders at once, where upstream's single Open… sets `canChooseDirectories`. It is this port's one added menu command. |
| File > Open Recent | Recent documents | Implemented | Uses local recent-file manager and clear command. Previewed (non-text) folder children never enter the list, matching upstream. Known gap: this route opens directly as a tab of the current window, so it neither claims the transient untitled document nor consults `windowTabbing`. |
| File > Share | macOS Share sheet | Windows-adapted | Copies the current file path and reports completion. |
| File > Import/Export Settings | Settings archive transfer | Implemented | Uses `.cotsettings.json` JSON archive with validation. |
| File > Page Setup | Native page setup | Windows-adapted | Paper size, orientation and scale live in CotEditor's own print panel rather than an OS page-setup sheet, so Page Setup raises that panel. Windows has no page-setup dialog to defer to. |
| File > Print | Print current document/window | Implemented | Print raises a CotEditor-owned print panel standing in for upstream's print accessory view: the same options (line numbers, invisibles, theme/B&W syntax colors, custom repeating headers and footers) beside a live preview of the paginated result, so the settings can be judged before printing. It drives a dedicated print layout, not the on-screen editor. |
| Edit > standard editing | Undo/redo/cut/copy/paste/select | Implemented | Styled copy, Paste Exactly, Unicode code-point input panel, substitutions, and the Select submenu (line/word/enclosing symbols/column/split-by-lines) are wired. |
| Edit > Speech | Start/Stop Speaking | Windows-adapted | Implemented over the Web Speech API (`speechSynthesis`) in place of `NSSpeechSynthesizer`: speaks the selection, or the whole document when nothing is selected. |
| Format > encoding/syntax/theme | Dynamic menus | Implemented | Uses syntax/theme managers and document metadata. |
| Format > font controls | Font, antialias, ligatures | Implemented | Format commands target the active document's effective font: Standard/Monospaced creates a syntax override, and size, antialias, ligature, and reset actions update that active font live. |
| Format > writing direction | LTR/RTL/vertical | Partial | Settings and menu IDs exist; vertical writing remains a visual fallback. |
| View > toolbar/sidebar/inspector | Chrome and side panes | Implemented | Toolbar toggle, Quick Actions, inspector tabs, split editor, status/navigation toggles, and the file-browser sidebar all exist. The sidebar includes the Find in Folder mode. |
| Text menu | comments, indentation, line commands, transforms | Implemented | All commands wired: comment toggle/in/out, shift/convert indentation, surround, trim, move/sort/reverse/shuffle/dedupe/duplicate/delete/join lines, case/width/URL transforms, Unicode normalization, Inspect Character, Advanced Character Count, Edit Color Code. |
| Find menu | find/replace/multiple replace/outline/goto | Implemented | Find & Replace is a detached floating panel window (see below) owning the fields, the options gear menu, and Find All results. Multiple Replace is a floating in-window panel. `Find ▸ Find in Folder…` was **removed** as non-upstream — Folder Find is reached from the sidebar (View ▸ Sidebar ▸ Folder Find). |
| Script menu | user scripts | Windows-adapted | Renamed to **Script** (singular), matching upstream. The scripts folder is watched, so the menu refreshes itself; `Reload Scripts` was **removed** as non-upstream. Runs any PATH interpreter instead of AppleScript. |
| Window menu | window list and focus | Implemented | Lists document windows and focuses selected windows. |
| Help menu | help, release notes, issue links, website | Windows-adapted | Opens web references in the system browser. |

## Settings Panes

The window carries upstream's nine panes exactly. Features that used to have a
pane of their own here moved to where upstream keeps them: syntax management
into **Format** (the definition editor opens as a sheet over it), the theme
editor into **Appearance**, File Drop into a **Snippets** tab, print options
into a dialog raised by File ▸ Print, and find options into the find panel's
gear menu. The old Print, Find, Multiple Replace, and About panes are gone;
deep links to them redirect to the surviving pane. The window is resizable and
remembers its size and position.

| Pane | Status | Notes |
| --- | --- | --- |
| General | Implemented | Launch/document conflict settings are editable; keep-windows relaunch restore and autosave-in-place are integrated. "When no document is open" (Create New Document / Show Open Dialog / Do Nothing) is honored at launch, unless a restorable session or a folder argument takes precedence. |
| Appearance | Implemented | Hosts the full **theme editor**. Fonts, appearance, opacity, and theme settings are editable; the applied theme follows the window appearance with its paired (Dark)/(Light) variant, honoring "Pin theme appearance" (upstream ThemeManager semantics). Standard/monospaced font, antialias, ligature, and line-height changes apply live to every open editor pane (see the "Appearance pane live font application" row below). |
| Window | Implemented | View/status bar options apply live; window size/position persists and restores across launches. |
| Edit | Implemented | Indentation (incl. per-Mode indent style/width), trimming, comments, links, and brace/selection highlighting settings are editable and drive the editor live. |
| Mode | Implemented | Per-file-kind behavior sets (General/Code bases plus per-syntax overrides) covering indentation style/width, completion, and spellcheck toggles. |
| Format | Implemented | Default line ending, encoding, UTF-8 BOM, encoding-tag reading, syntax, hidden syntaxes, and the full advanced character-count options (unit, normalization form, whitespace/newline handling, byte-count encoding) are editable. Also hosts **syntax management** and the full definition editor (highlight rules with live regex validation, outlines, completion, file mapping, comments, kind), which opens as a sheet; user copies shadow bundled ones with restore, hide toggle, and import/export. |
| Snippets | Implemented | Two tabs, matching upstream. **Command**: name/scope/shortcut/format table feeding the Insert Snippet menu and shortcut insertion with CURSOR/SELECTION variables. **File Drop**: extension/scope rules driving editor drop-insertion with FILENAME/RELATIVE-PATH/IMAGEWIDTH-family variables. |
| Key Bindings | Implemented | Shortcut recorder per command with conflict/reserved detection and restore; overrides persist in settings and apply live to keymap/menus. |
| Donation | Windows-adapted | No Store donation UI in an unofficial build: the pane explains that and points at upstream's own donation channels, alongside the port's attribution. The `donationBadgeType` key exists for schema fidelity. |

## Website Screenshot Surfaces

| Surface | Status | Notes |
| --- | --- | --- |
| Light editor | Implemented | Approved visual baseline enforced by e2e/visual.spec.ts (COT_VISUAL_BASELINE=1). |
| Dark editor | Implemented | Anura (Dark) scene approved; baseline enforced by e2e/visual.spec.ts. |
| File browser | Implemented | Lazy sidebar tree with folder operations (create/rename/duplicate/Recycle-Bin delete), hidden-file toggle, symlink/.lnk aliases (arrow badge over the row icon), live external-change refresh. No header row: as upstream, the sidebar opens straight onto the tree (the folder name is the window title) and its footer is the "+" menu button plus the filter field. Non-text children open in a read-only preview pane instead of becoming documents. Approved visual baseline enforced (folders sort before files, matching upstream). |
| Tools/inspector | Implemented | Document pane (file info, text settings, live counts, character details), Outline, and Warnings panes are all functional. Character-inspector and color-editor baselines approved and enforced. |
| Vertical orientation | Partial | Setting/menu exists; full vertical text layout is not equivalent to Cocoa text system. |
| Settings window | Implemented | Upstream's nine panes, resizable with remembered size; syntax editor as a sheet over Format, theme editor in Appearance, File Drop as a Snippets tab. |
| Toolbar/navigation/status bars | Implemented | Toolbar (syntax popup, inspector toggle), navigation bar (outline picker fed by tree-sitter or regex, honoring View > Navigation Bar; it carries upstream's three states — chevrons and picker with items, "Extracting Outline…" while a slow parse runs, nothing when a document has no outline), and status bar all functional; toolbar customization is a Windows-adapted no-op. The always-on back/forward buttons (commit 6803897) were replaced with folder-document history navigation — back/forward appear in the toolbar only while a folder is open, matching upstream 7.1.0. |
| Tabs and split editor | Implemented | Tabbed documents with draft names and horizontal/vertical split editors. |

## Recent Upstream 7.x Items To Track

| Upstream item | Status | Notes |
| --- | --- | --- |
| Tree-sitter-powered highlighting/outlines | Implemented | 25 bundled WASM grammars highlight via node-type classification in the highlight worker; regex engine is the automatic fallback. LaTeX/Makefile/Markdown compile from pinned sources (`resources:treesitter:extra`, Docker + emsdk 3.1.29); Markdown injects the inline grammar into block-level `inline` nodes. Re-parsing is incremental (worker-cached tree + `tree.edit`), classification is viewport-windowed with scroll-driven refresh; regex takes over above ~10 MB. Outlines: upstream's `outline.scm` queries run over the same cached tree for 21 languages, with ported per-language title formatters and depth policies (`src/shared/syntax/treeSitter/outline*.ts`); regex outline rules remain the fallback (and Ruby's, whose WASM crashes on parse). |
| Smarter syntax-specific indentation | Implemented | Syntax packages drive newline indentation, paired closer splitting, nested smart outdent for symbols and word tokens, and per-document indent-style detection. |
| File browser filter and symlink/alias behavior | Implemented | Both in upstream's own form, not as port additions. The **filter field** is upstream's `FilterSearchField` (`Views/SwiftUI/FilterField.swift`), installed by `FileBrowserViewController` in the sidebar footer *to the right of the "+" button*: always visible, placeholder "Filter", accent-tinted filter glyph while a query is active, a clear button, and "No Filter Results" when nothing matches; adding an item clears it, as upstream's `addFile`/`addFolder` do. It filters the loaded tree levels (upstream walks the folder off-disk and debounces 0.5 s; here the rows are already loaded, so it applies per keystroke). **Aliases** — NTFS symlinks/junctions and Explorer `.lnk` shortcuts — are marked the way upstream marks them, with an `arrow.alias.fill`-style arrow overlaid on the row icon (`aliasArrowView`, centered on the icon in the palette [labelColor, controlBackgroundColor]), *not* a trailing text badge; the alias target stays in the row tooltip. |
| Settings import/export stability | Implemented | Archive import/export added for this port. |
| Default extension by syntax | Implemented | The Save dialog leads with the active syntax's first mapped extension and file filter. |
| Unicode 17 character inspector data | Implemented | Bundled UCD 17.0.0 table (names/blocks/categories, Hangul + CJK algorithmic names); Document-inspector Character section and Inspect Character popover consume it. |
| Modern CSS color code editing | Implemented | All 11 `WFColorCode.ColorCodeType` formats: hex (3/4/6/8, short and long, with and without alpha), rgb()/rgba(), hsl()/hsla(), hwb() with and without alpha, and the 148 CSS keywords — in comma and modern slash syntax; picker panel on Text > Edit Color Code… with upstream's Hexadecimal/Stylesheet groups. The keyword table keeps upstream's declaration order, which is load-bearing: nine colors have two spellings and both sides serialize back to the first match (`#808080` → `gray`, not `grey`). Formats upstream has no type for — `oklch()`, `lab()`, `color()` — are deliberately unparsed, and always were; this port never claimed them. |
| Multiple replace TSV/JSON import polish | Implemented | Clipboard import accepts complete `.cotrpl` JSON definitions, JSON rule arrays/wrappers, and two-column TSV (BOM, LF/CRLF, conventional headers, and malformed-row reporting covered). |
| Incompatible-character warning sorting/rescan | Implemented | The Warnings inspector sorts by location, character, or conversion and preserves the selected order across live rescans. |
| Appearance pane live font application | Implemented | Standard and monospaced font settings, antialiasing, ligatures, line height, and syntax-mode overrides update every open editor pane live. |
| Per-Mode indentation style & width (7.1.0) | Implemented | Each Mode (and per-syntax override) can set spaces-vs-tabs and width via `ModeOptions.indentStyle`/`indentWidth`; `'inherit'`/`0` defer to the global Edit setting. The editor resolves the effective indent (detected per-document > Mode > global) for Tab, smart newline, tab-size display, indent guides, hanging indent, and the Text › Shift/Convert Indentation commands (`resolveIndentOptions`). |
| Folder-document history navigation (7.1.0) | Implemented | Toolbar back/forward appear only while a folder is open; history is path-keyed (folder children are released when clean, so back/forward re-open by path). `folderHistoryStore` + recording on activation in `documentCommands`. |
| Print applies per-document tab width (7.1.0 fix) | Implemented | The print layout emits CSS `tab-size` from the document's tab width so printed tabs match the editor. |
| Customize Syntax Menu (7.1.0) | Implemented | The Syntax settings pane reorders (↑/↓) and hides syntaxes; the Format › Syntax menu and toolbar popup honor the order and hidden set (`syntaxMenuNames`, `settings.syntaxOrder`). A "Customize Syntax Menu…" item at the foot of the menu deep-links to the pane. |
| Status bar toggle placement (7.1.0) | Implemented | The Show Status Bar toggle now lives in the Appearance settings pane, matching upstream 7.1.0. |

## Recently Landed Refinements (2026-07)

| Item | Status | Notes |
| --- | --- | --- |
| Folder Find file scopes | Implemented | The sidebar Find in Folder pane has an include/exclude file-scope editor (glob patterns) alongside the pattern/regex/case options. Scopes are **named and saved** (`folderFindSavedScopes`, keyed by name) with save/rename/delete/duplicate and a right-click context menu. |
| Sort Lines by Pattern | Implemented | Text › Sort dialog builds a column- or regex-keyed sort plan (numeric/case/descending options) over the shared sort core. |
| Custom Surround | Implemented | Text › Surround Selection dialog with begin/end fields that remember the last-used strings. |
| Unicode normalization submenu | Implemented | The normalization submenu offers all seven forms (NFD, NFC, NFKD, NFKC, NFKC Casefold, Modified NFD, Modified NFC). |
| Gutter line selection | Implemented | Clicking/dragging the line-number gutter selects whole lines and extends the selection on drag. |
| Syntax-colored rich copy | Implemented | Copy as Rich Text emits HTML carrying the active theme's per-token colors. |
| Per-Mode spellcheck toggles | Implemented | Each Mode can toggle check-spelling-while-typing and correct-spelling-automatically (best-effort via the Chromium spellcheck/autocorrect attributes). |
| Mode-list context menu | Implemented | The Mode settings list has a right-click context menu for its list actions. |
| Syntax-editor regex-error badge | Implemented | Invalid highlight-rule regexes surface an inline error badge in the syntax editor. |
| Advanced Character Count | Implemented | The Advanced Character Count panel honors the Format-pane count unit, normalization form, and whitespace/newline options. |
| Character-inspector polish | Implemented | The inspector shows a deprecated-code-point tag and grapheme-cluster phrasing for multi-scalar selections. |
| What's New release notes | Implemented | The What's New panel links out to the full release notes. |
| Open-dialog options | Implemented | The Open dialog exposes show-hidden-files and open-read-only options. |
| cot CLI background/read-only flags | Implemented | `cot -g/--background` opens without activating the window and `-r/--readonly` opens read-only; `--goto` is now long-only (repurposing `-g` from `--goto` to `--background` is a deliberate breaking change matching upstream). |
| Multiple Replace TSV export | Implemented | Multiple Replace definitions export to TSV, complementing the existing TSV/JSON clipboard import. |

## Parity Pass 1.21.0 (2026-07-25)

A systematic re-diff against upstream `main`. Rows below are the substantive
behavior changes; see `docs/ROADMAP.md` for the same list in narrative form.

| Item | Status | Notes |
| --- | --- | --- |
| Window tabbing preference | Implemented | `windowTabbing` (-1/0/1/2, default -1) mirrors `NSWindow.UserTabbingPreference`. -1 resolves to macOS's factory in-full-screen semantics, so File ▸ New opens a **window**; New Window / New Tab force their form; a multi-file open fills one new window with tabs. |
| Transient untitled documents | Implemented | The launch untitled document is transient: opening a file *claims and replaces* it rather than leaving a stray Untitled behind (`DocumentStore.transientDocument`, upstream `DocumentController`). A forced new-window open deliberately skips the claim. Concurrent opens serialize through one promise chain (upstream's `deferredDocuments`). Two routes still bypass the pipeline — see Known Gaps. |
| Quit with unsaved review | Implemented | Ctrl+Q reviews document windows one at a time and aborts the whole quit if any is cancelled. Under the shipped defaults (autosave in place + keep windows) the review is skipped and work autosaves, matching upstream's autosave behavior. |
| "When no document is open" honored | Implemented | `noDocumentOnLaunchOption` was a dead setting; it now drives launch (Create New Document / Show Open Dialog / Do Nothing). A restorable session or a folder argument still takes precedence. |
| Session schema v3 | Implemented | Adds per-window bounds, always-on-top and opacity; per-window-class frame slots (document/folder/settings) with cascade for repeat windows; and per-file caret and scroll restore. v1 and v2 files migrate on load. |
| Document file operations | Implemented | File ▸ Duplicate, Rename…, Move To…, and Revert To ▸ (Revert to Saved, Browse All Versions…), with upstream's autosave-driven visibility: Save As… and the flat Revert to Saved hide when Autosave-in-place is on, and the four autosave-era commands appear in their place. |
| Versions store | Windows-adapted | Every save snapshots the text to `<userData>/Versions/<hash>/`, 50 revisions per document, with a 90-day sweep of histories whose file is gone. Backs Browse All Versions… (list, read-only preview, restore). This is a **local stand-in** for the macOS system Versions browser, not an integration with it. |
| Unconditional crash-safe backups | Implemented | Autosave backups are now written regardless of the Autosave-in-place setting, matching upstream, so a crash never loses work even with autosave off. |
| Find & Replace as a floating panel window | Implemented | Now a real detached, frameless, always-on-top `BrowserWindow` instead of an in-window overlay. It owns the find/replace fields, the options gear menu (which absorbed the former Find settings pane), and the Find All results, and always targets the frontmost *document* window. Closing only hides it, so state and position survive. |
| Settings restructured to upstream's nine panes | Implemented | See the Settings Panes section. |
| Folder preview pane | Implemented | Non-text folder children open read-only in a preview pane (image / audio / video / PDF / metadata card) with Open with Default App, Reveal in Explorer, and Open as Plain Text. They create no document record and never reach Open Recent — this port's equivalent of upstream's `PreviewDocument`. |
| Sidebar Open in New Window detaches | Implemented | The child is released from the folder window and re-created in a new document window, carrying its unsaved text, matching `DirectoryDocument.openInWindow(at:)`. Previously it merely opened a second view. |
| Folder Find scale and robustness | Implemented | File ceiling raised from 4 MiB to upstream's **1 GiB** via a streaming scanner (1 MiB chunked reads with overlapping, line-aligned windows). Adds skipped/unreadable counts, a beep on an invalid scope pattern, reliable jump-to-matched-line, live match remapping as documents are edited, and cancel-on-edit. |
| Menu diff against `Main.storyboard` | Implemented | Added the Format ▸ Font "Font Type" heading and Writing Direction "Orientation"/"Direction" headings, surround accelerators (Ctrl+', Ctrl+Shift+', Ctrl+Shift+9 for upstream's ⌘' ⌘" ⌘(), and Edit ▸ Speech. Renamed Scripts → **Script**. Removed `Find ▸ Find in Folder…` and `Script ▸ Reload Scripts`, neither of which upstream has. |
| Dialog wording and button order | Implemented | The close/save prompt, the large-file and binary "Open" alerts, and the encoding-change dialog now use upstream's exact strings and button order. Adds the missing save-time lossy-encoding alert (Save Available Text / Review Incompatible Characters / Cancel), where Review opens the Inspector's Warnings pane instead of saving. |
| Tab bar drag and overflow | Implemented | Live pointer drag-to-reorder plus overflow handling (horizontally scrolling strip and an "All Tabs" chevron menu). Drag-out-to-new-window is **not** implemented — see Known Gaps. |
| CLI on the unified open pipeline | Implemented | `cot` now routes through the same open pipeline as every other route, so it honors the tabbing preference and transient replacement. This resolved the former cross-window `cot --line` limitation: an already-open file is focused wherever it lives and its own window receives the open push, so goto/syntax/read-only hints apply. |

### Known Gaps From This Pass

| Gap | Notes |
| --- | --- |
| Tab drag-out to a new window | Dragging a tab off the strip does not detach it into its own window; reorder and the overflow menu are the only tab-bar gestures. The detach machinery exists but is reachable only from the file browser's Open in New Window. |
| Open Recent bypasses the open pipeline | Choosing a recent file in a non-folder window opens it directly as a tab of that window: it neither claims the transient untitled document nor consults `windowTabbing`. So a recent file picked in a freshly launched window leaves the Untitled placeholder beside it. |
| Cold-start file arguments bypass the open pipeline | Files passed by Explorer or argv at launch are folded into the primary session-restore window rather than routed through the preference. Second-instance argv opens *do* use the pipeline. |
| `hwb()` alpha never parses as `hwbWithAlpha` | `hwb(… / a)` parses tagged as `hwb`; `hwbWithAlpha` is reachable only as a picker/output format. Round-tripping is correct either way, but the reported format differs from upstream's. |

## Windows Adaptations

- Finder commands map to Explorer.
- macOS Share sheet is replaced by copying the current file path.
- Page Setup raises the print panel. Upstream's NSPageLayout is a separate
  paper/orientation/scale sheet; those three controls sit in the print panel
  here, so a second sheet would only duplicate them.
- Services, Insert from iPhone or iPad, the native Spelling and Grammar submenu, and the native Substitutions toggles are omitted — they are AppKit panels with no Windows counterpart. Edit ▸ Speech is **kept**, backed by the Web Speech API instead of `NSSpeechSynthesizer`.
- AppleScript is replaced by the Windows scripting host: a Script menu running any PATH interpreter (PowerShell/Python/Node/Ruby/Perl/PHP/batch) with CotEditor's stdin/stdout I/O directives, a script console, and a `cot` CLI over a named pipe (open/wait/goto/stdin piping).
- `File ▸ Open Folder…` is this port's one added menu command. Upstream's single Open… sets `canChooseDirectories`, but a native Windows dialog can offer files or directories, never both, so the one command is split in two.
- Closing the last window quits the app. macOS keeps a document app running with no windows; on Windows that behavior has no taskbar affordance to return from, so the app exits.
- Browse All Versions… reads a local snapshot store this port maintains, not the macOS system Versions browser.
- The app keeps explicit unofficial-port attribution. The installer ships an original AI-generated pen icon (`build/icon.png`, converted to `.ico` by electron-builder); no upstream CC BY-NC-ND image assets are bundled.
- Distribution: NSIS installer with per-user install (no UAC), declared DPI-aware in `build/installer.nsh` (`ManifestDPIAware` / `ManifestDPIAwareness`, which electron-builder never emits) so the wizard text stays sharp on scaled displays instead of being bitmap-stretched, Explorer "Open with CotEditor" context menu, file associations derived from the syntax file maps (openable, never default), the `cot` CLI on PATH, and taskbar jump-list recents. Binaries are Authenticode-signed with a free local self-signed certificate (`npm run signing:cert` once; `signing:trust` makes it trusted for that user account only — no other machine has that root). The installer cannot elevate: `allowElevation: false` leaves the all-users option unselectable on an ordinary launch, and the unused `elevate.exe` helper is no longer packed. Distributing to another machine is a separate problem — SmartScreen engages only on Mark-of-the-Web files, and clearing it needs CA-backed reputation rather than a local certificate; see `docs/distribution.md` and the SignPath pipeline in `.github/workflows/release.yml`.
