# Remaining Work

Status as of 2026-07-24. All 17 roadmap phases are complete; everything here
is polish, an intentional limitation, or housekeeping. Nothing
is in progress. See `docs/parity-audit.md` for the feature-by-feature status
and `docs/ROADMAP.md` for the porting history.

## Polish / verification leftovers

The remaining "Partial" rows in `docs/parity-audit.md` — all functional, not
yet exhaustively matched to upstream behavior:

- **Modern CSS color code editing** — the Edit Color Code panel parses hex
  (3/4/6/8), `rgb()`/`rgba()`, `hsl()`/`hsla()`, and `hwb()` in comma and
  modern slash syntax; `oklch()` and named color keywords are not yet parsed.

The audit's other Partial rows — "Format › writing direction" and "Vertical
orientation" — are the vertical-CJK layout limitation below, not open
verification work.

## Permanent limitations (by design or out of reach)

- **Vertical CJK text layout** — CodeMirror 6 has no equivalent of the Cocoa
  text system's vertical orientation; the setting/menu remains a visual
  fallback.
- **Files > 10 MB use the regex engine** — deliberate: with incremental
  tree-sitter parsing only a document's first parse scales with size
  (~0.5 s/MB), and beyond the cutoff the windowed regex engine is the better
  fit for logs/dumps anyway.
- **Ruby highlights/outlines via regex** — the bundled tree-sitter-ruby WASM's
  external scanner crashes under web-tree-sitter 0.20.8 (the ABI-pinned
  engine); the automatic per-module fallback handles it transparently.
- **Per-Mode "correct spelling automatically" is best-effort** — the per-Mode
  toggle maps to the Chromium spellcheck/autocorrect attributes on the editor
  element, the nearest Windows analog; there is no native
  correct-as-you-type engine equivalent to macOS's.
- **macOS-only integrations stay out of scope** — the Services menu semantics
  and AppleScript have no Windows equivalent (unchanged from before); the
  Windows scripting host plus the `cot` CLI cover the scripting need.
- **`cot --line` cannot reach a document open in another window** — when the
  target file is already open in a *different* window, the CLI focuses that
  document but does not forward the caret hint (that path never reaches the
  per-window open push). Same-window opens, including already-open ones,
  apply goto/syntax hints correctly.

## Housekeeping

- **Unpushed commits** — inspect `git status --branch` for the current distance
  between local `main` and `origin/main`; push when the remote matters.
- **Stale installed copy** — development runs use `dist\win-unpacked`. If the
  Start-Menu install (file associations, `cot` on PATH) is in use, re-run
  `dist\CotEditor-Setup-1.18.0.exe` to bring it up to date (also refreshes the
  pen icon and all recent fixes).
