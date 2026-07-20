# Remaining Work

Status as of 2026-07-11. All 17 roadmap phases are complete; everything here
is polish, an intentional limitation, or housekeeping. Nothing
is in progress. See `docs/parity-audit.md` for the feature-by-feature status
and `docs/ROADMAP.md` for the porting history.

## Polish / verification leftovers

The remaining "Partial" rows in `docs/parity-audit.md` — all functional, not
yet exhaustively matched to upstream behavior:

None currently tracked.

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

## Housekeeping

- **Unpushed commits** — inspect `git status --branch` for the current distance
  between local `main` and `origin/main`; push when the remote matters.
- **Stale installed copy** — development runs use `dist\win-unpacked`. If the
  Start-Menu install (file associations, `cot` on PATH) is in use, re-run
  `dist\CotEditor-Setup-1.18.0.exe` to bring it up to date (also refreshes the
  pen icon and all recent fixes).
