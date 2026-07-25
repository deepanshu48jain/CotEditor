# CotEditor for Windows — Parity Roadmap (Phases 7–17)

> Historical record: all phases below are complete. For the active optional,
> polish, and housekeeping backlog, see `docs/REMAINING.md`.

Target: full feature/UI/UX parity with upstream CotEditor, Windows-adapted per `docs/parity-audit.md`.

Tracking target (as of 2026-07-25): upstream's **`main`** branch — the only branch
the repository now has (`develop` is gone). `main` carries the unreleased 7.0.8
maintenance work and the unreleased 7.1.0 feature work; the latest *shipped*
release is **7.0.7** (2026-07-12).

Workflow: phases execute in order, autonomously. After each phase: `npm run typecheck` + `npm test` green, relevant e2e extended, `docs/parity-audit.md` rows updated, one commit per phase (`Phase N: <summary>`), this file's status updated. This file is the durable state across context compaction — keep it current.

| Phase | Title | Size | Status |
| --- | --- | --- | --- |
| 7 | Folder Sidebar / File Browser | XL | done |
| 8 | Document Inspector + Character Inspector | M | done |
| 9 | Edit/Format Command Parity Batch | M | done |
| 10 | Settings Completion (Syntax/Theme/Key Bindings/Snippets/Mode editors) | XL | done |
| 11 | Print Layout | M | done |
| 12 | Autosave, Session Restore, Window Persistence | M | done |
| 13 | Scripting Host + Script Console + `cot` CLI | L | done |
| 14 | Tree-sitter Highlighting | L | done |
| 15 | Windows Platform Integration & Distribution | M | done |
| 16 | 7.1 Features + Help/About/What's New | M | done |
| 17 | Polish, Parity QA, Performance | L | done |

---

## Phase 7 — Folder Sidebar / File Browser (XL) — **done**

**Goal:** Left sidebar file browser matching upstream 5.0+: open folder, lazy tree, switch files, create/rename/duplicate/delete-to-Recycle-Bin, filter field, symlink/`.lnk` awareness, context menu with "Reveal in Explorer", image/binary preview.

**Work items:**
- Main: `src/main/documents/FolderService.ts` — lazy `readDir` (`fs.lstat`/`readlink`, `.lnk` via `shell.readShortcutLink`), file ops (create/rename/duplicate/move), `shell.trashItem` for delete.
- Extend `src/main/documents/FileWatcher.ts`: per-expanded-directory watches (NOT recursive; add/remove as tree expands/collapses).
- `src/main/ipc/folderHandlers.ts` (`folder:open/readdir/fileop`, push `folder:changed`) + preload bridge additions; `WindowManager.ts` optional `folderRoot`; File > Open Folder… (`openDirectory` dialog).
- Renderer: `src/renderer/app/stores/fileBrowserStore.ts`; `src/renderer/shell/FileBrowser/` (FileBrowser, virtualized FileTree, FilterField, FileBrowserContextMenu via `ui/Menu`, FilePreview); mount left column in AppShell mirroring Inspector; View > Show/Hide Sidebar in `menuSpec.ts` + `src/renderer/app/fileBrowserCommands.ts`.
- Open-from-tree routes through existing DocumentStore path; binary/image files → preview pane with "open anyway".

**Tests:** `tests/folder-service.test.ts`; extend `tests/file-watcher.test.ts`; `e2e/file-browser.spec.ts` (open folder fixture, expand, open file, rename, filter).

**Risks:** watcher churn (lazy watching), `.lnk` resolution failures (guard → plain file), huge dirs (cap ~10k entries).

**Completion note:** Implemented as planned. `FolderService.ts` (lazy readDir, symlink/junction + `.lnk` classification, create/rename/duplicate/trash/reveal/copy-path ops, per-expanded-dir chokidar watches with debounced pushes, 10k entry cap), `folderHandlers.ts` IPC + window-close cleanup, `fileBrowserStore.ts` (flattened-row tree model, filter searches loaded levels, hidden-file toggle), `FileBrowser.tsx` (tree UI, inline rename with stem selection, context menu via ui/Menu, keyboard nav, width drag, image FilePreview via data-URL IPC), `File > Open Folder…` (Alt+Ctrl+O) + working Sidebar view commands, mounted left of tab bar/editor in AppShell. 14 unit tests (`tests/folder-service.test.ts`) + 6 e2e (`e2e/file-browser.spec.ts`); full suites green (475 unit / 27 e2e). Deferred to later phases: Find in Folder pane (16), drag-to-move rows, open-folder-in-new-window setting.

---

## Phase 8 — Document Inspector + Character Inspector (M) — **done**

**Goal:** Replace placeholder Document pane with upstream's sections; add Inspect Character popover.

**Work items:**
- `src/renderer/shell/Inspector/DocumentInspector.tsx`: **File** (created/modified/size/read-only/full path — extend `DocumentMeta` + DocumentStore with stat times), **Text Settings** (encoding+BOM, line endings, mode/syntax), **Count** (chars/lines/words/location/line/column, doc + selection — reuse `src/shared/text/counting.ts` + counter worker), **Character** (single-char selection → code points, name, block, category).
- UCD data: compact name/block/category table via new `scripts/` generator into `src/shared/text/unicode/`; wire existing UCD-inspect IPC.
- `src/renderer/panels/CharacterInspectorPopover.tsx` (ui/Popover, anchor via CM `coordsAtPos`); Edit > Inspect Character in menuSpec.

**Tests:** `tests/unicode-inspect.test.ts`; extend `e2e/document.spec.ts`.

**Completion note:** Implemented as planned. UCD pipeline: `scripts/generate-ucd-data.ts` (`npm run resources:ucd`) builds `resources/ucd.json` (1.4 MB, Unicode 17.0.0 — 40,535 named code points + 20 algorithmic ranges + 346 blocks) from `.ucd-cache/`; `src/main/unicode/ucd.ts` does lazy lookup with Hangul-syllable name composition and CJK range names; `ucdHandlers.ts` serves `ucd:inspect` + `text:byte-count`. `DocumentMeta` gained `createdAt`/`modifiedAt` (set on open/save/revert/reinterpret). `DocumentInspector.tsx` replaces the placeholder with Document/Text Settings/Count/Character sections; counts are forced on while the pane is visible (`useEditorCounts` `requireAll` flag); single-grapheme detection in `src/shared/text/singleCharacter.ts`. `CharacterInspectorPopover.tsx` anchors at the selection via `coordsAtPos` (Text > Inspect Character, Alt+Ctrl+I). 13 unit tests + 2 e2e; full suites green (488 unit / 29 e2e).

---

## Phase 9 — Edit/Format Command Parity Batch (M) — **done**

**Goal:** No dead menu items — close the command long-tail.

**Work items:**
- Unicode input panel (type by code point); Insert/Edit Color Code (`src/shared/text/colorCode.ts`: hex/rgb/hsl/hwb/keyword + picker popover).
- Select Enclosing Symbols, Split Selection by Lines, Select Column Up/Down/Left/Right (`textCommands.ts` + `multiCursor.ts`).
- Copy as Rich Text (highlighted HTML + theme colors via `navigator.clipboard.write`); Paste Exactly.
- Allow/Prevent Editing (per-doc read-only flag + CM readOnly compartment + StatusBar padlock).
- Editor opacity (background-alpha; spike transparent BrowserWindow vs snap, opaque fallback), ligatures toggle, RTL/LTR via CM `dir` (vertical CJK = documented limitation).
- NEL/LS/PS line-ending menu items revealed on Alt.

**Tests:** `tests/color-code.test.ts`; extend `tests/text-commands.test.ts`, `e2e/editor-behaviors.spec.ts`.

**Completion note:** Survey showed most items were already implemented in phases 5–6 (Copy as Rich Text, Paste Exactly, Select Enclosing Symbols, Split Selection by Lines, Select Column Up/Down, Prevent Editing with CM readOnly compartment, ligatures/antialias toggles, LTR/RTL direction, editor opacity via `winSetOpacity`). This phase added the real gaps: `src/shared/text/colorCode.ts` (hex/shortHex/hexWithAlpha/rgb/rgba/hsl/hsla parse+serialize, comma+modern-slash syntax) with `ColorCodePanel.tsx` picker popover wired to Text > Edit Color Code…; `UnicodeInputPanel.tsx` replacing the broken `window.prompt` path for Insert by Unicode Code Point (live glyph preview + history); Alt-held reveal of NEL/LS/PS in the line-endings dynamic menu (exotic current ending always listed). 13 unit tests + 2 e2e; suites green (501 unit / 31 e2e). Vertical CJK text remains a documented limitation.

---

## Phase 10 — Settings Completion (XL) — **done**

**Goal:** All 14 Partial panes → complete.

**Work items:**
- **Syntax editor**: `src/renderer/settings/syntax/SyntaxEditor.tsx` — metadata, per-token highlight rule tables, outline rules + templates, completion list, file mapping, delimiters, live validation via `regexTranslate.ts`; extend `SyntaxManager.ts` (save/duplicate/delete/import/export, bundled read-only + customized badge + restore); import shim for upstream 7.0.6 split-JSON `.cotsyntax`.
- **Theme editor**: all `.cottheme` color wells incl. current-line alpha, light/dark pairing, duplicate/rename/import/export, live preview.
- **Key bindings editor**: full command tree, shortcut recorder, conflict detection, overrides via `SettingsService.ts`, restore defaults, reject Windows-reserved shortcuts.
- **Snippets + File Drop**: table UIs with insertion variables (`<<<CURSOR>>>`, FILENAME, RELATIVE-PATH…); wire editor drop-insertion.
- **Mode pane**: per-file-kind behavior sets via extended `modeOptions.ts`.
- Sweep remaining Partial rows in General/Window/Edit/Format panes (session bits → Phase 12).

**Tests:** `tests/syntax-theme-manager.test.ts`, `tests/snippet-format.test.ts`; `e2e/settings.spec.ts`.

**Completion note:** Implemented. **User-data CRUD**: `SyntaxManager`/`ThemeManager` gained user layers (`<userData>/Syntaxes|Themes/`) shadowing bundled files ("customized" origin; delete = restore), with save/delete/rename/duplicate/create/import/export IPC (`syntax:*`, `theme:*`) broadcasting `syntax:changed`/`theme:changed`; user file maps win in the syntax resolver; `syntaxThemeStore.refresh()` re-syncs all windows. **Theme editor** (`ThemeEditorPane`): full color wells incl. alpha sliders + system-color toggles, live debounced save, Use This Theme, list actions. **Syntax editor** (`SyntaxEditorPane`): per-term-type highlight rule tables with live ICU-regex validation (via `compileICURegex`), outline rules, completion list, file mapping, comment delimiters, kind, hide-from-menu toggle; edits raw package JSON preserving unknown fields. **Key bindings** (`KeyBindingsEditorPane`): recorder input, conflict + Windows-reserved detection, per-row/global restore; overrides persist in new `keyBindings` setting layered into keymap/menus/QuickActions via `effectiveAccelerator()`. **Snippets/File Drop**: proper `SnippetItem[]` schema, table editors, dynamic Insert Snippet menu (scope-filtered) with `<<<CURSOR>>>`/`<<<SELECTION>>>`, snippet shortcut listener, editor drop-insertion extension (`cm/fileDrop.ts` + `webUtils.getPathForFile` preload bridge, `<<<FILENAME>>>`-family variables incl. image dimensions). **Mode pane** (`ModePane`): General/Code bases + per-syntax overrides feeding the existing `resolveModeOptions`. 19 new unit tests + 4 e2e (520 unit / 35 e2e green).

---

## Phase 11 — Print Layout (M) — **done**

**Goal:** Dedicated print rendering: line numbers, invisibles, theme/B&W, headers/footers, Print-pane options.

**Work items:** hidden BrowserWindow + new `print.html` entry (multi-entry pattern in electron.vite config); static HTML from buffer + highlight spans; shared invisibles logic extracted from `cm/invisibles.ts`; headers/footers via `printToPDF` templates fallback if `@page` margin boxes fall short (spike early); `src/main/windows/PrintWindow.ts` + `ipc/printHandlers.ts`; rewire File > Print.

**Tests:** `tests/print-render.test.ts` snapshots.

**Completion note:** Implemented with a simpler architecture than planned: instead of a separate `print.html` renderer entry, the pure builder `src/shared/text/printHtml.ts` produces a complete static HTML document (line-number gutter; invisible-glyph substitution; per-term-type theme colors from whole-document highlight spans read out of the CM `highlightField`; B&W mode). Chromium CSS paged-media margin boxes repeat the custom headers/footers and resolve Page Number fields with `counter(page)`. `printCommands.ts` collects options from the Print settings (new `printsLineNumbers`/`printsInvisibles` keys + pane checkboxes), resolves the print theme (named / active / Black-and-White), and `printHandlers.ts` loads the HTML into a hidden BrowserWindow → system print dialog. 8 unit tests; 528 unit / smoke e2e green.

*Superseded by the 1.21.0 parity pass:* the Print settings pane was removed. The same options are now collected by a dialog the Print command raises, matching upstream's print accessory view; the layout builder is unchanged.

---

## Phase 12 — Autosave, Session Restore, Window Persistence (M) — **done**

**Work items:**
- `src/main/documents/AutosaveService.ts`: debounced atomic writes of dirty buffers to `userData/Autosave/` + JSON sidecar (path/encoding/line-ending/syntax/selection).
- `src/main/windows/SessionStore.ts`: window bounds, sidebar/inspector widths, tabs, active tab, split layout; restore per General setting; crash-restore prompt.
- Reuse existing external-change conflict flow for autosave-vs-disk conflicts.

**Tests:** `tests/autosave-session.test.ts`; `e2e/session.spec.ts` (relaunch).

**Completion note:** Implemented. `AutosaveService` persists dirty buffers atomically to `<userData>/Autosave/<docId>.json` (renderer pushes on a 4s cadence via `doc:autosave`, version-gated; cleared on save/revert/tab close). `SessionStore` writes `session.json` live (debounced): window bounds (restored when they still fit a display) and open file paths (synced on every open/save/close). Launch restore: `session:pending` opens session files + recovers autosaved buffers (path'd ones re-applied dirty over the on-disk text, untitled ones recreated), consumed once by the first window; AppShell falls back to a fresh untitled only when nothing restores. Matching upstream autosave-in-place semantics, window/app close with the default `quitAlwaysKeepsWindows` + `enablesAutosaveInPlace` no longer prompts — dirty work autosaves and restores next launch; tab close (Ctrl+W) still prompts. 5 unit + 2 relaunch e2e (533 unit / 37 e2e green).

---

## Phase 13 — Scripting Host + Script Console + `cot` CLI (L) — **done**

**Work items:**
- `src/main/scripting/ScriptService.ts`: scan `%APPDATA%/CotEditor/Scripts` (subfolders → submenus), runner by ext/shebang (`.ps1`→`powershell -ExecutionPolicy Bypass -File`, `.py`, `.js`, `.bat/.cmd/.exe`), filename shortcut prefixes → Ctrl accelerators.
- Script I/O conventions: `%%%{CotEditorXInput=…}%%%` / `%%%{CotEditorXOutput=…}%%%` + `CurrentLine`/`ReplaceCurrentLine`; stdin/stdout through document commands over IPC.
- Dynamic Scripts menu in menuSpec; Open Scripts Folder; Reload Scripts; `src/renderer/panels/ScriptConsole.tsx` replacing stub (`phase1Commands.ts:108`).
- **`cot` CLI**: `resources/cli/cot.js` + `cot.cmd`; single-instance lock + `second-instance` argv for opens; named pipe `\\.\pipe\coteditor-<user>` for `--wait` + stdin piping. Single-instance lands here (prereq for Phase 15).

**Tests:** `tests/script-model.test.ts`; `e2e/scripts.spec.ts` (script run + console + real CLI pipe round-trip).

**Completion note:** Implemented. **Scripting host**: `src/shared/scripting/model.ts` parses filename conventions ("NN)" order prefix, ".@d" shortcut extensions with Cmd→Ctrl/Opt→Alt mapping) and the `%%%{CotEditorXInput/XOutput=…}%%%` directives incl. 7.0's CurrentLine/ReplaceCurrentLine; `ScriptService` scans `<userData>/Scripts/` (subfolders → submenus), picks the interpreter by extension (.ps1 → `powershell -ExecutionPolicy Bypass -File`, .py/.js/.rb/.pl/.php/.sh/.bat/.exe) or shebang, runs with stdin input, 60s timeout, 8 MB output cap. **Renderer**: new top-level Scripts menu (dynamic tree + Open Scripts Folder/Reload), input collection (selection/all text/current line) and output application (replace selection/all/current line, insert after, append, new document, clipboard, discard), script shortcuts via a capture listener. **Console**: `ScriptConsole.tsx` bottom strip (Window > Console) with per-run stdout/stderr entries, auto-opens on failure/unconsumed output — replaces the stub. **CLI**: `resources/cli/cot.js` + `cot.cmd` (args: files, `-w/--wait` until close, `-n`, `-s`, `-l/-c`, `--goto`, `-` stdin piping) over named pipe `\\.\pipe\coteditor-cli-<user>` served by `CliServer` (wait resolution hooked into docClose). **Single instance**: `requestSingleInstanceLock` + second-instance/cold-start argv file opens (skipped under e2e profiles). 9 unit + 3 e2e (542 unit / 40 e2e green).

*Superseded by the 1.21.0 parity pass:* the menu is titled **Script** (singular, as upstream), and `Reload Scripts` was removed — the scripts folder is watched, so the menu refreshes itself. The `cot` CLI now routes through the unified open pipeline.

---

## Phase 14 — Tree-sitter Highlighting (L) — **done**

**Work items:**
- `web-tree-sitter` WASM inside existing highlight worker — alternate span producer behind the interface `highlightField.ts` consumes; no CM restructuring.
- `src/shared/syntax/treeSitter/engine.ts`; grammars + `highlights.scm` in `resources/tree-sitter/<lang>/` via `scripts/fetch-tree-sitter.ts` (pinned releases, lazy-load); capture-name → CotEditor token-type mapping (themes unchanged); incremental parsing via `tree.edit()`.
- Same ~23 languages as upstream 7.0; regex engine as fallback; per-syntax `parser` field + Format-pane rollback toggle.

**Tests:** `tests/tree-sitter-classify.test.ts` (real-engine classification, 3 languages + window semantics + grammar presence); extend `e2e/syntax.spec.ts`.

**Completion note:** Implemented with two deliberate deviations from the plan. (1) **No per-language query files**: instead of fetching third-party `highlights.scm` files, `src/shared/syntax/treeSitter/classify.ts` classifies parse nodes by grammar node-type conventions (anonymous alphabetic tokens → keywords; comment/string/number/type/attribute node names; parent-context rules for function/class names) — uniform across all grammars, original code, `.cottheme` colors apply unchanged. (2) **Full reparse per change** rather than `tree.edit()` incremental parsing (tree-sitter full parses are ms-fast at the 4 MB cutoff; incremental left as a future optimization). Engine: `web-tree-sitter` **0.20.8** (must match the ABI of the prebuilt `tree-sitter-wasms` 0.1.13 grammars — 0.26 rejects their dylink metadata) running inside the existing per-document highlight worker as an alternate span producer; wasm bytes stream over IPC once per worker (`tree-sitter:grammar`), spans reply through the same `HighlightReply` path with `tsFailed` → automatic permanent regex fallback per module. 22 grammars bundled in `resources/tree-sitter/` (`npm run resources:treesitter`): C, C++, C#, CSS, Dart, Go, HTML, Java, JavaScript, JSON, Kotlin, Lua, PHP, Python, Ruby, Rust, Scala, Shell (bash), Swift, TOML, TypeScript, YAML (LaTeX/Makefile/Markdown not available prebuilt — regex engine covers them). Format-pane toggle `usesTreeSitter` (default on); regex outline extractor retained. 6 unit + 1 e2e (548 unit / 41 e2e green).

**Addendum (2026-07): incremental parsing; cutoff 2 MB → 10 MB.** The worker now caches each document's tree and text (`highlight.worker.ts` `parseWithCache`); the controller accumulates CodeMirror edit deltas since the last posted tree-sitter request (`tsPending` ChangeDesc) and ships them as changed ranges, converted worker-side into `tree.edit()` records with exact row/column points (`src/shared/syntax/treeSitter/incremental.ts` — for ascending ranges applied in order, `startIndex = fromB`, `oldEndIndex = toA + (fromB − fromA)`). Empty edit lists (viewport-only refresh) skip parsing entirely and just re-classify the cached tree; scrolling a >1 MB document now re-schedules highlighting (the "later phase" the Phase 3 note deferred). Cache invalidation: module switch, superseded-while-fetching requests, `tsFailed` (worker drops its tree too). Measured (JS grammar): full parse ~0.5 s/MB — first parse only; incremental re-parse 73 ms @ 2 MB / 343 ms @ 10 MB, off the UI thread. Equivalence proven by tests: 40 seeded random edits + directed multi-range batches produce trees byte-identical to fresh parses (`tests/tree-sitter-incremental.test.ts`); e2e asserts post-parse typing re-highlights through the incremental path.

**Addendum (2026-07): tree-sitter outlines.** The jump-bar outline now comes from the parse tree for 21 languages, closing the gap where tree-sitter-era syntaxes (Markdown, HTML, JSON…) shipped no `Regex/Outlines.json` upstream and the navigation bar stayed empty. Upstream's `outline.scm` queries are bundled per grammar module (`resources/tree-sitter/queries/`, served over `tree-sitter:outline-query`) with four adapted for our older grammar builds (go `method_spec`, css without `@scope`, scala without Scala-3 nodes, lua rewritten for its different grammar fork); the worker's `ts-outline` request compiles the query once per module and runs it over the cached highlight tree (or a throwaway parse). `src/shared/syntax/treeSitter/outlineCore.ts` ports the capture selection (`outline.<kind>[.<level>]`), raw-depth policies (`ignoredDepthNodeTypes`) and the level-normalization pass (depth-stack compaction, title placement, section-marker handling); `outlineFormatters.ts` ports all per-language title formatters (parameter clauses, Go receivers, Swift argument labels `insert(_:at:)`, MARK dividers, HTML text collection, LaTeX brace stripping…). Regex outline rules remain the fallback — including Ruby, whose bundled WASM's external scanner crashes on parse. **Engine hazard discovered:** web-tree-sitter 0.20.8 silently corrupts parse trees when a grammar loads after another grammar's query allocations — so a worker only ever hosts one grammar (+ its injected companion), is recycled on syntax switch and after any tree-sitter failure (`ensureSingleModuleWorker`/`recycleWorker`), and every wasm load precedes every query compile; the outline unit tests are split across four files (vitest = one process per file) for the same reason. 40 new unit tests + a nav-bar e2e assertion. The three languages missing from the prebuilt package are now tree-sitter too — 25 total. `scripts/build-tree-sitter-extra.ts` (`npm run resources:treesitter:extra`) compiles them from pinned sources (alemuller/tree-sitter-make@a4b9187 ABI 13; latex-lsp/tree-sitter-latex v0.3.0 and tree-sitter-grammars/tree-sitter-markdown v0.2.3 ABI 14) inside `emscripten/emsdk:3.1.29` via Docker — the exact emsdk that built web-tree-sitter 0.20.8, replicating `tree-sitter-cli build-wasm`'s flags (the 0.20.8 CLI itself passes `src\parser.c` with backslashes into the Linux container on Windows — broken). The WASMs are committed in `resources/tree-sitter/`. Markdown's split block/inline grammars compose via a two-phase injection pass in the highlight worker (`src/shared/syntax/treeSitter/injection.ts`): the block tree's `inline` nodes (except heading content, which the block pass colors whole) are re-parsed with `markdown_inline`, block-continuation child ranges blanked, spans offset and merged. `classify.ts` gained per-module rule sets (term choices mirror the bundled regex syntaxes' colors) so grammar-specific node names cannot leak across languages.

---

## Phase 15 — Windows Platform Integration & Distribution (M) — **done**

**Work items:**
- electron-builder NSIS: per-user install, Start Menu, PATH entry for `cot`, original icon set (no upstream CC BY-NC-ND assets).
- File associations generated from syntax extension maps (`scripts/generate-file-associations.ts` → `fileAssociations`), openable not default.
- Explorer "Open with CotEditor" via NSIS HKCU registry keys, removed on uninstall.
- `second-instance`/cold-start argv opens per General "new window vs tab"; jump list from `RecentFiles.ts`.

**Tests:** vitest for association generator; packaged-build smoke; manual installer checklist. Code signing: free self-signed Authenticode pipeline added post-roadmap (see completion note addendum).

**Completion note:** Implemented and validated with a real build. `electron-builder.config.cjs` (NSIS x64, per-user default with dir choice, `resources/` as extraResources, `dist/CotEditor-Setup-1.21.0.exe` builds clean): file associations are derived at build time from the 70 syntax packages' file maps (140+ extensions, executables excluded, `role: Editor` so we never steal defaults; pure logic mirrored + tested in `src/shared/syntax/fileAssociations.ts`). `build/installer.nsh` adds the Explorer "Open with CotEditor" HKCU context menu and appends the cot CLI dir to the user PATH idempotently (WordReplace), both undone on uninstall; `cot.cmd` runs `cot.js` under the packaged app via `ELECTRON_RUN_AS_NODE` with a system-node fallback for dev. Original app icon (`build/icon.png`, the owner's AI-generated pen artwork, converted to `.ico` by electron-builder — superseded the earlier programmatic icon; no upstream CC BY-NC-ND artwork). Jump list (recent category + New Document task) refreshes from `RecentFiles` in packaged builds. Second-instance/cold-start argv opens landed in Phase 13. `e2e/packaged.spec.ts` smoke-tests the packaged exe (launch, edit, 70 syntaxes + 13 themes resolve from `process.resourcesPath`) and self-skips when dist is absent. Code signing was out of scope at phase completion (superseded — see the addendum below). 4 unit + 1 packaged e2e (the suite has since grown to 715+ unit tests).

**Addendum (2026-07): free Authenticode signing.** Every packaged binary (app exe, uninstaller, installer) is now signed with a local self-signed RSA-3072/SHA-256 code-signing certificate — no CA purchase. `npm run signing:cert` (scripts/generate-signing-cert.ps1) mints and exports it to git-ignored `build/signing/`; `npm run signing:trust` (scripts/trust-signing-cert.ps1) imports the public cert into CurrentUser TrustedPublisher + Root (one dialog, once) so signatures validate as fully trusted. electron-builder wires it via conditional `win.signtoolOptions` (RFC-3161 timestamped, so signatures outlive the cert) — skipped when no PFX exists or `COTEDITOR_SIGN_DISABLE=1`; a real CA cert drops in via `COTEDITOR_SIGN_PFX`/`COTEDITOR_SIGN_PASSWORD`. SmartScreen was never a signing problem for local builds: it only screens Mark-of-the-Web (downloaded) files, and the per-user install (`RequestExecutionLevel user`) never prompts UAC. *Superseded for distribution:* a self-signed certificate is trusted only where `signing:trust` ran, so shipping to another machine needs a CA-issued certificate; `.github/workflows/release.yml` adds a two-pass SignPath signing pipeline and `docs/distribution.md` sets out what it does and does not buy.

---

## Phase 16 — 7.1 Features + Help/About/What's New (M) — **done**

**Work items:**
- **Find in Folder** (needs Phase 7): main-process `worker_threads` search honoring Find-pane folder options; decode via `EncodingDetector`; shared `textFind` matcher; streamed results → `src/renderer/find/FolderFindResults.tsx` grouped by file, click → open at range.
- Document history back/forward toolbar buttons; Customize Syntax Menu (hidden syntaxes honored + manage UI); draft names from first content line; resizable settings window; drag-drop import of `.cotrpl`/theme/syntax onto settings lists.
- What's New panel (once per version); proper About window; Help → coteditor.com/help + local "Windows port differences" page.

**Tests:** folder-find e2e in `e2e/file-browser.spec.ts` (stream + open-at-match); full suites green.

**Completion note:** Implemented. **Find in Folder** (7.1): `src/main/find/folderSearch.ts` walks the browsed root on the main event loop (yielding every few files; skips node_modules/.git-class dirs, binary extensions unless enabled, >4 MB files; NUL-sniff + BOM/UTF-8-strict/windows-1252 decode), matches via the shared `TextFind`, and streams grouped batches (`folder-search:results`/`done`, 5k match cap, cancel/supersede safe); the sidebar gained a Find mode (`FolderFind.tsx` — pattern field, regex/case toggles bound to the `folderFind*` settings, live status, per-file collapsible match lists, click → open + select range), reachable via the ⌕ header toggle, View > Sidebar > Folder Find, and the new Find > Find in Folder… (Alt+Ctrl+F). **Document history** (7.1): visited-doc stack in `docStore` with skip-closed back/forward + toolbar chevron buttons. **Draft names** (7.1): untitled tab titles derive from the first content line. **About/What's New**: in-window overlay panels replace the message box and external-URL command; What's New auto-shows once per port version after updates (`lastWhatsNewVersion` setting). Settings window was already resizable; hidden-syntax customization landed in Phase 10. Deferred: drag-drop import onto settings lists (import buttons exist). 43 e2e green.

*Superseded by the 1.21.0 parity pass:* the `Find > Find in Folder…` menu item was removed (upstream has no such command — Folder Find is reached from the sidebar), and the search's 4 MB file ceiling was raised to upstream's 1 GiB via a streaming scanner.

---

## Phase 17 — Polish, Parity QA, Performance (L) — **done**

**Work items:**
- Visual parity: Playwright `toHaveScreenshot` baselines (`e2e/visual.spec.ts`) for all coteditor.com screenshot surfaces; fix token/spacing/font deltas.
- Shortcut audit: `scripts/audit-shortcuts.ts` (Cmd→Ctrl/Opt→Alt diff vs upstream, system-shortcut collisions); no-duplicate assertion in `tests/menu-spec.test.ts`.
- Performance: 10 MB/100k-line benchmarks (open, highlight regex vs tree-sitter, find-all, folder-find); memory with many tabs + big folder.
- Full menu walk e2e: every menuSpec leaf functional or intentionally disabled — zero stubs.
- Accessibility/high-contrast pass; final `parity-audit.md` sweep; README (build/run/limitations).

**Completion note:** Done. The **full menu walk** (`e2e/menu-walk.spec.ts`) was the highest-value item — it caught 40 dead commands (the whole Text menu + outline navigation) that are now wired via `textMenuCommands.ts`, and it stands as a permanent guard. **Shortcut audit** landed as unit assertions in `tests/menu-spec.test.ts` (no duplicate accelerators after modifier-order normalization; no Windows-reserved shortcuts). **Performance**: `scripts/benchmark-large-file.ts` (`npm run benchmark`) on a synthetic 5 MB / 172k-line file — regex highlight ~1.9 s, tree-sitter classify ~8 s, textual find-all ~2.3 s, regex find-all ~0.1 s, sort-all ~1.1 s; the tree-sitter cutoff was tuned down to 2 MB so worst-case worker latency stays reasonable and large files use the faster regex engine. **README** added (build/run/package/limitations). Final `parity-audit.md` sweep moved the remaining Partial rows (document lifecycle, settings window, tabs/split, toolbar/status bars, default-extension-by-syntax) to Implemented. **Deferred (needs human sign-off, not code):** pixel-level visual-baseline screenshots vs coteditor.com — the light/dark editor surfaces are themed and functional but baseline approval is a manual step. Full suites green: 554 unit / 45 e2e.

**Addendum (2026-07): visual baselines approved and enforced.** The deferred item is closed. `e2e/visual.spec.ts` stages the five coteditor.com screenshot scenes (light editor + Find & Replace on the reconstructed `editor.svg`, dark editor with Anura (Dark), file browser over a CotEditor-repo fixture with tree-sitter Markdown, character inspector + color editor on `releasenotes.css`, Settings General) from committed fixtures in `e2e/fixtures/visual/`. The side-by-side review round was user-approved ("approve all"); baselines recorded in `e2e/visual.spec.ts-snapshots/` and asserted with `COT_VISUAL_BASELINE=1` (2% pixel tolerance, caret hidden) — pixel drift on these surfaces now fails the suite. The comparison itself surfaced and fixed three defects: file-browser folders-first sort, human-labeled settings dropdowns, and TabBar ARIA roles.

---

## Parity Pass 1.21.0 (2026-07-25)

This project keeps no separate CHANGELOG; this section is the release record.

A four-wave re-diff of the whole port against upstream `main` after the
phase work was finished. Version 1.18.0 → **1.21.0**. Feature-by-feature
status lives in `docs/parity-audit.md` ("Parity Pass 1.21.0"); the honest
gap list lives in `docs/REMAINING.md`.

**Tracking correction.** Upstream's `develop` branch no longer exists. The
single active branch is `main`, carrying both the unreleased 7.0.8
maintenance work and the unreleased 7.1.0 feature work; the latest shipped
release is 7.0.7 (2026-07-12). Docs that named 7.0.6 or `develop` were
corrected.

**Document and window lifecycle** — the largest piece. A new `windowTabbing`
setting mirrors `NSWindow.UserTabbingPreference` (-1 respect system / 0 manual
/ 1 always / 2 in full screen, default -1); Windows has no system preference,
so -1 resolves to macOS's factory in-full-screen semantics and **File ▸ New
opens a new window**, while New Window and New Tab force their form and a
multi-file open fills one new window with tabs. The launch untitled document
is now *transient*: opening a file claims and replaces it instead of leaving a
stray Untitled behind (upstream `DocumentController`), and a forced new-window
open deliberately skips the claim. Concurrent opens serialize through a single
promise chain, this port's `deferredDocuments`. Ctrl+Q became a real app quit
that reviews windows one at a time and aborts entirely if any is cancelled —
though under the shipped defaults (autosave in place + keep windows) the review
is skipped and work autosaves, as upstream does. `noDocumentOnLaunchOption` was
a dead setting and now drives launch behavior. Session schema went to **v3**:
per-window bounds, always-on-top and opacity; per-window-class frame slots
(document/folder/settings) with cascade; and per-file caret and scroll restore.
v1 and v2 session files migrate on load.

**File menu and documents.** Duplicate, Rename…, Move To… and Revert To ▸
(Revert to Saved, Browse All Versions…) landed with upstream's autosave-driven
visibility — Save As… and the flat Revert to Saved hide when Autosave-in-place
is on, and the autosave-era commands appear in their place. A local Versions
store snapshots every save into `<userData>/Versions/` (50 revisions per
document, 90-day sweep of orphaned histories) and backs Browse All Versions…;
it is a stand-in for the macOS system Versions browser, not an integration with
it. Crash-safe autosave backups are now written unconditionally, matching
upstream, so a crash cannot lose work even with autosave off.

**Find & Replace became a detached floating panel window** — a real frameless,
always-on-top `BrowserWindow` rather than the previous in-window overlay. It
owns the fields, an options gear menu that absorbed the former Find settings
pane, and the Find All results, and it always targets the frontmost *document*
window. Closing only hides it, so its state and position survive. The
"in-window find panel" deviation is resolved and removed from the docs.
Multiple Replace remains a floating in-window panel.

**Settings restructured to upstream's exact nine panes** — General, Appearance,
Window, Edit, Mode, Format, Snippets, Key Bindings, Donation. Syntax management
moved into Format (the definition editor opens as a sheet), the theme editor
into Appearance, File Drop became a Snippets tab. The Print, Find, Multiple
Replace, and About panes were removed: print options are a dialog raised by the
Print command, find options live in the panel's gear menu, and the other two
have their own UI. Deep links to the retired panes redirect. The window is
resizable and remembers its size.

**Folder windows.** Non-text children now open in a read-only preview pane
(image / audio / video / PDF / metadata card) with Open with Default App,
Reveal in Explorer, and Open as Plain Text; they create no document record and
never reach Open Recent — this port's `PreviewDocument` equivalent. Sidebar
Open in New Window now truly *detaches* the child, carrying its unsaved text,
matching `DirectoryDocument.openInWindow(at:)`. New files are named
`Untitled.<defaultSyntaxExtension>`.

**Folder Find.** Named saved scopes (record-keyed, with save/rename/delete/
duplicate and a context menu), skipped and unreadable counts, a beep on an
invalid scope pattern, reliable jump-to-matched-line, live match remapping as
documents are edited, and cancel-on-edit. The file-size ceiling rose from 4 MiB
to upstream's **1 GiB** via a streaming scanner (1 MiB chunked reads with
overlapping, line-aligned windows).

**Menus.** A systematic diff against upstream's `Main.storyboard`: added the
Format ▸ Font "Font Type" heading and the Writing Direction
"Orientation"/"Direction" headings, surround-selection accelerators (Ctrl+',
Ctrl+Shift+', Ctrl+Shift+9 for upstream's ⌘' ⌘" ⌘(), and Edit ▸ Speech ▸ Start
/ Stop Speaking over the Web Speech API. Renamed Scripts → **Script**
(singular). **Removed** `Find ▸ Find in Folder…` and `Script ▸ Reload Scripts`,
neither of which upstream has — the scripts folder is watched, so the menu
refreshes itself.

**Color code.** All 148 CSS named colors (upstream `cssKeyword`) in upstream's
declaration order, which is load-bearing: nine colors have two spellings and
both sides serialize back to the first match. Added the missing
`shortHexWithAlpha` and `hwbWithAlpha` formats and corrected the picker labels,
reaching all 11 of `WFColorCode.ColorCodeType`. `oklch()`, `lab()` and
`color()` remain deliberately unparsed because upstream has no type for them —
a previous doc entry that listed `oklch()` as a *gap* was simply wrong and has
been corrected rather than carried forward.

**Dialogs.** The close/save prompt, the large-file and binary "Open" alerts,
and the encoding-change dialog adopted upstream's exact wording and button
order. Added the missing save-time lossy-encoding alert (Save Available Text /
Review Incompatible Characters / Cancel), where Review opens the Inspector's
Warnings pane instead of saving.

**CLI.** `cot` now delegates to the unified open pipeline, so it honors the
tabbing preference and transient replacement. This resolved the documented
cross-window `cot --line` limitation: an already-open file is focused wherever
it lives and its own window receives the open push, so goto, syntax and
read-only hints apply. That limitation has been removed from the docs.

**Tab bar.** Live pointer drag-to-reorder plus overflow handling — a
horizontally scrolling strip and an "All Tabs" chevron menu.
Drag-out-to-new-window was **not** implemented and is recorded as a known gap.
