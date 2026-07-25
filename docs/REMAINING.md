# Remaining Work

Status as of 2026-07-25, port version 1.21.0. All 17 roadmap phases and the
1.21.0 parity pass are complete; everything here is polish, an intentional
limitation, or housekeeping. Nothing is in progress. See
`docs/parity-audit.md` for the feature-by-feature status and
`docs/ROADMAP.md` for the porting history.

Tracking target: upstream's `main` branch (its only branch — `develop` is
gone), carrying the unreleased 7.0.8 and 7.1.0 work. Latest shipped upstream
release: 7.0.7 (2026-07-12).

## Known gaps

Small, genuinely unfinished items — not deliberate limitations.

- **Tab drag-out to a new window** — dragging a tab off the strip does not
  detach it into its own window. Reordering and the "All Tabs" overflow menu
  are the only tab-bar gestures. The detach machinery exists (it backs the file
  browser's Open in New Window), so this is wiring, not research.
- **Open Recent bypasses the unified open pipeline** — choosing a recent file
  in a non-folder window opens it directly as a tab of that window, so it
  neither claims the transient untitled document nor consults `windowTabbing`.
  Picking a recent file in a freshly launched window therefore leaves the
  "Untitled" placeholder open beside it.
- **Cold-start file arguments bypass it too** — files handed over by Explorer
  or argv at launch are folded into the primary session-restore window rather
  than routed through the tabbing preference. Second-instance argv opens do use
  the pipeline.
- **`hwb()` with alpha never parses as `hwbWithAlpha`** — `hwb(… / a)` is
  tagged `hwb` by the parser; `hwbWithAlpha` is reachable only as a picker and
  output format. Colors round-trip correctly either way, but the format the
  panel reports differs from upstream's.
- **Media and PDF previews in the folder preview pane do not render under
  `npm run dev`** — the dev renderer is served over HTTP, so the `file://`
  sources of `<audio>`, `<video>`, and the PDF frame are cross-origin and the
  pane falls back to its metadata card. Packaged builds load the renderer from
  `file://` and render normally. Images are unaffected (they arrive as data
  URLs over IPC). *Mechanism inferred from the dev/packaged load paths; not
  confirmed by a side-by-side run.*

## Permanent limitations (by design or out of reach)

- **Vertical CJK text layout** — CodeMirror 6 has no equivalent of the Cocoa
  text system's vertical orientation; the setting and menu item remain a visual
  fallback. This is the sole cause of the two remaining "Partial" rows in
  `docs/parity-audit.md`.
- **Ruby highlights/outlines via regex** — the bundled tree-sitter-ruby WASM's
  external scanner crashes under web-tree-sitter 0.20.8 (the ABI-pinned
  engine); the automatic per-module fallback handles it transparently.
- **Files > 10 MB use the regex engine** — deliberate: with incremental
  tree-sitter parsing only a document's first parse scales with size
  (~0.5 s/MB), and beyond the cutoff the windowed regex engine is the better
  fit for logs and dumps anyway.
- **macOS-only integrations stay out of scope** — the Services menu, Insert
  from iPhone or iPad, the system spelling/grammar and substitutions panels,
  and AppleScript have no Windows equivalent. The Windows scripting host (any
  PATH interpreter) plus the `cot` CLI cover the scripting need. Edit ▸ Speech
  is the exception: it is implemented over the Web Speech API.
- **Per-Mode "correct spelling automatically" is best-effort** — the per-Mode
  toggle maps to the Chromium spellcheck/autocorrect attributes on the editor
  element, the nearest Windows analog; there is no native correct-as-you-type
  engine equivalent to macOS's.
- **Browse All Versions… is a local snapshot store, not the system browser** —
  macOS's Versions browser is an OS service. This port snapshots each save into
  `<userData>/Versions/` (50 revisions per document, 90-day sweep of orphaned
  histories) and presents its own list/preview/restore UI over that.
- **Closing the last window quits the app** — a deliberate Windows convention.
  macOS keeps a document app alive with no windows open; on Windows there is no
  taskbar affordance to return from that state.
- **`File ▸ Open Folder…` exists as a separate command** — upstream's single
  Open… sets `canChooseDirectories`, but a native Windows dialog can offer
  files or directories, not both, so the one command is split in two.
- **Original app icon** — upstream's icon is licensed CC BY-NC-ND 4.0 and is not
  redistributable in a derivative work, so this port ships original artwork
  (`build/icon.png`). No upstream image assets are bundled.

## Housekeeping

- **Unpushed commits** — inspect `git status --branch` for the current distance
  between local `main` and `origin/main`; push when the remote matters.
- **Stale installed copy** — development runs use `dist\win-unpacked`. If the
  Start-Menu install (file associations, `cot` on PATH) is in use, re-run
  `dist\CotEditor-Setup-1.21.0.exe` to bring it up to date.
- **Dead code** — `SettingsWindow.tsx` still exports an unreferenced `FindPane`
  component, kept while the find panel's gear menu was landing. The gear menu
  has shipped; the component can go.
