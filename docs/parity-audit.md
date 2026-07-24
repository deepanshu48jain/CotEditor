# CotEditor for Windows Parity Audit

Target: upstream CotEditor 7.x behavior, adapted for a private Windows Electron build.

Sources:

- CotEditor website: https://coteditor.com/
- Upstream repository: https://github.com/coteditor/CotEditor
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
| CotEditor > Settings | Multi-pane settings window | Implemented | All panes functional, including the Mode pane and the full syntax/theme/key-binding/snippet editors. |
| File > New/Open/Save/Close/Revert | Document lifecycle | Implemented | Full lifecycle with tabbed multi-open, autosave/session restore, external-change conflict handling, and default-extension-by-syntax on save. |
| File > Open Folder | Folder document | Implemented | Opens the folder in its own window (upstream DirectoryDocument) with the file-browser sidebar; closing that window closes the folder (no Close Folder command). A folder open at quit restores via the reopen-windows setting. |
| File > Open Recent | Recent documents | Implemented | Uses local recent-file manager and clear command. |
| File > Share | macOS Share sheet | Windows-adapted | Copies the current file path and reports completion. |
| File > Import/Export Settings | Settings archive transfer | Implemented | Uses `.cotsettings.json` JSON archive with validation. |
| File > Page Setup | Native page setup | Windows-adapted | Explains that page options live in the Windows print dialog. |
| File > Print | Print current document/window | Implemented | Dedicated print layout: line numbers, invisibles, theme/B&W syntax colors, and custom repeating headers/footers with document info and page numbers. |
| Edit > standard editing | Undo/redo/cut/copy/paste/select | Implemented | Styled copy, Paste Exactly, Unicode code-point input panel, substitutions, and the Select submenu (line/word/enclosing symbols/column/split-by-lines) are wired. |
| Format > encoding/syntax/theme | Dynamic menus | Implemented | Uses syntax/theme managers and document metadata. |
| Format > font controls | Font, antialias, ligatures | Implemented | Format commands target the active document's effective font: Standard/Monospaced creates a syntax override, and size, antialias, ligature, and reset actions update that active font live. |
| Format > writing direction | LTR/RTL/vertical | Partial | Settings and menu IDs exist; vertical writing remains a visual fallback. |
| View > toolbar/sidebar/inspector | Chrome and side panes | Implemented | Toolbar toggle, Quick Actions, inspector tabs, split editor, status/navigation toggles, and the file-browser sidebar all exist. The sidebar includes the Find in Folder mode. |
| Text menu | comments, indentation, line commands, transforms | Implemented | All commands wired: comment toggle/in/out, shift/convert indentation, surround, trim, move/sort/reverse/shuffle/dedupe/duplicate/delete/join lines, case/width/URL transforms, Unicode normalization, Inspect Character, Advanced Character Count, Edit Color Code. |
| Find menu | find/replace/multiple replace/outline/goto | Implemented | Find/replace, multiple replace, and Find in Folder (streamed sidebar results, open-at-match) are wired. |
| Window menu | window list and focus | Implemented | Lists document windows and focuses selected windows. |
| Help menu | help, release notes, issue links, website | Windows-adapted | Opens web references in the system browser. |

## Settings Panes

| Pane | Status | Notes |
| --- | --- | --- |
| General | Implemented | Launch/document conflict settings are editable; keep-windows relaunch restore and autosave-in-place are integrated. |
| Appearance | Implemented | Fonts, appearance, opacity, and theme settings are editable; the applied theme follows the window appearance with its paired (Dark)/(Light) variant, honoring "Pin theme appearance" (upstream ThemeManager semantics). Standard/monospaced font, antialias, ligature, and line-height changes apply live to every open editor pane (see the "Appearance pane live font application" row below). |
| Window | Implemented | View/status bar options apply live; window size/position persists and restores across launches. |
| Edit | Implemented | Indentation (incl. per-Mode indent style/width), trimming, comments, links, and brace/selection highlighting settings are editable and drive the editor live. |
| Format | Implemented | Default line ending, encoding, UTF-8 BOM, encoding-tag reading, syntax, hidden syntaxes, and the full advanced character-count options (unit, normalization form, whitespace/newline handling, byte-count encoding) are editable. |
| Snippets | Implemented | Table editor with name/scope/shortcut/format; Insert Snippet menu and shortcut insertion with CURSOR/SELECTION variables. |
| File Drop | Implemented | Table editor with extension/scope rules; editor drop-insertion with FILENAME/RELATIVE-PATH/IMAGEWIDTH-family variables. |
| Print | Implemented | Options (font size, background, line numbers, invisibles, header/footer content and alignment) drive the dedicated print layout. |
| Find | Implemented | Find options apply; folder-find options drive the sidebar Find in Folder pane. |
| Key Bindings | Implemented | Shortcut recorder per command with conflict/reserved detection and restore; overrides persist in settings and apply live to keymap/menus. |
| Syntax | Implemented | Full definition editor (highlight rules with live regex validation, outlines, completion, file mapping, comments, kind), user copies over bundled with restore, hide toggle, import/export. |
| Theme | Implemented | Full color editor with alpha/system toggles, duplicate/rename/delete/restore, import/export, live application. |
| Multiple Replace | Implemented | Saved definitions, ordered rule editing, validation, highlighting, one-step replacement, and TSV/JSON clipboard import are available. |
| Donation/About | Windows-adapted | Private build shows About/attribution instead of Store donation UI. |

## Website Screenshot Surfaces

| Surface | Status | Notes |
| --- | --- | --- |
| Light editor | Implemented | Approved visual baseline enforced by e2e/visual.spec.ts (COT_VISUAL_BASELINE=1). |
| Dark editor | Implemented | Anura (Dark) scene approved; baseline enforced by e2e/visual.spec.ts. |
| File browser | Implemented | Lazy sidebar tree with folder operations (create/rename/duplicate/Recycle-Bin delete), filter, hidden-file toggle, symlink/.lnk aliases, image preview, live external-change refresh. Approved visual baseline enforced (folders sort before files, matching upstream). |
| Tools/inspector | Implemented | Document pane (file info, text settings, live counts, character details), Outline, and Warnings panes are all functional. Character-inspector and color-editor baselines approved and enforced. |
| Vertical orientation | Partial | Setting/menu exists; full vertical text layout is not equivalent to Cocoa text system. |
| Settings window | Implemented | Nine-plus panes with full syntax/theme/key-binding/snippet/mode editors. |
| Toolbar/navigation/status bars | Implemented | Toolbar (syntax popup, inspector toggle), navigation bar (outline picker fed by tree-sitter or regex, honoring View > Navigation Bar), and status bar all functional; toolbar customization is a Windows-adapted no-op. The always-on back/forward buttons (commit 6803897) were replaced with folder-document history navigation — back/forward appear in the toolbar only while a folder is open, matching upstream 7.1.0. |
| Tabs and split editor | Implemented | Tabbed documents with draft names and horizontal/vertical split editors. |

## Recent Upstream 7.x Items To Track

| Upstream item | Status | Notes |
| --- | --- | --- |
| Tree-sitter-powered highlighting/outlines | Implemented | 25 bundled WASM grammars highlight via node-type classification in the highlight worker; regex engine is the automatic fallback. LaTeX/Makefile/Markdown compile from pinned sources (`resources:treesitter:extra`, Docker + emsdk 3.1.29); Markdown injects the inline grammar into block-level `inline` nodes. Re-parsing is incremental (worker-cached tree + `tree.edit`), classification is viewport-windowed with scroll-driven refresh; regex takes over above ~10 MB. Outlines: upstream's `outline.scm` queries run over the same cached tree for 21 languages, with ported per-language title formatters and depth policies (`src/shared/syntax/treeSitter/outline*.ts`); regex outline rules remain the fallback (and Ruby's, whose WASM crashes on parse). |
| Smarter syntax-specific indentation | Implemented | Syntax packages drive newline indentation, paired closer splitting, nested smart outdent for symbols and word tokens, and per-document indent-style detection. |
| File browser filter and symlink/alias behavior | Implemented | Filter over loaded tree levels; NTFS symlinks/junctions and Explorer `.lnk` shortcuts resolve as aliases with target badges. |
| Settings import/export stability | Implemented | Archive import/export added for this port. |
| Default extension by syntax | Implemented | The Save dialog leads with the active syntax's first mapped extension and file filter. |
| Unicode 17 character inspector data | Implemented | Bundled UCD 17.0.0 table (names/blocks/categories, Hangul + CJK algorithmic names); Document-inspector Character section and Inspect Character popover consume it. |
| Modern CSS color code editing | Partial | Hex (3/4/6/8), rgb()/rgba(), hsl()/hsla(), and hwb() (upstream 7.0.3) in comma and modern slash syntax; picker panel on Text > Edit Color Code…. Named keywords and oklch() not yet parsed. |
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
| Folder Find file scopes | Implemented | The sidebar Find in Folder pane has an include/exclude file-scope editor (glob patterns) alongside the pattern/regex/case options. |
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

## Windows Adaptations

- Finder commands map to Explorer.
- macOS Share sheet is replaced by copying the current file path.
- Page Setup is represented by the Windows print dialog.
- Services, Insert from iPhone, and native Speech are omitted. AppleScript is replaced by the Windows scripting host: a Scripts menu running any PATH interpreter (PowerShell/Python/Node/Ruby/Perl/PHP/batch) with CotEditor's stdin/stdout I/O directives, a script console, and a `cot` CLI over a named pipe (open/wait/goto/stdin piping).
- The app keeps explicit unofficial-port attribution. The installer ships an original AI-generated pen icon (`build/icon.png`, converted to `.ico` by electron-builder); no upstream CC BY-NC-ND image assets are bundled.
- Distribution: NSIS installer with per-user install (no UAC), Explorer "Open with CotEditor" context menu, file associations derived from the syntax file maps (openable, never default), the `cot` CLI on PATH, and taskbar jump-list recents. Binaries are Authenticode-signed with a free local self-signed certificate (`npm run signing:cert` once; `signing:trust` makes it fully trusted per user account). Locally built installers carry no Mark-of-the-Web, so SmartScreen never screens them; a CA certificate is only needed for public-distribution reputation and drops in via `COTEDITOR_SIGN_PFX`.
