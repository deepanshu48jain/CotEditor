# Remaining Work

Status as of 2026-07-11. Full parity was reached across all 17 roadmap phases;
everything here is either optional, polish, permanent, or housekeeping.
Nothing is in progress. See `docs/parity-audit.md` for the feature-by-feature
status and `docs/ROADMAP.md` for the porting history.

## Optional features (not yet requested)

1. **Print page numbers** — the page-number fields in print headers/footers
   render as a dash (the page count is not resolvable from the DOM at layout
   time). Fixable by switching to Chromium's native print header/footer, at
   the cost of the custom-styled header/footer bands. Waiting on a decision:
   real page numbers vs. upstream-styled bands.

## Polish / verification leftovers

The remaining "Partial" rows in `docs/parity-audit.md` — all functional, not
yet exhaustively matched to upstream behavior:

2. **Format > font controls** — font, antialias, and ligature settings exist
   in the Settings window, but the Format-menu command surface is not fully
   wired to live editor state.
3. **Multiple Replace: TSV/JSON import polish** — the manager and definition
   editor work; TSV import lacks tests against upstream's exact edge cases.
4. **Syntax-specific smart indentation** — basic smart indent and indent-style
   detection exist; upstream 7.x has richer per-language rules.
5. **Incompatible-character warnings** — the inspector pane works; sorting and
   rescan behavior need verification against upstream.
6. **Appearance pane: live font application** — per-document font changes
   apply, but deserve a broader verification pass.
7. **Stale audit row** — the View-menu row still claims "Folder finder (Find
   in Folder) is still missing," but Find in Folder shipped in Phase 16.
   One-line documentation fix.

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

- **Unpushed commits** — local `main` is ~27 commits ahead of `origin/main`;
  push when the remote matters.
- **Stale installed copy** — development runs use `dist\win-unpacked`. If the
  Start-Menu install (file associations, `cot` on PATH) is in use, re-run
  `dist\CotEditor-Setup-0.1.0.exe` to bring it up to date (also refreshes the
  pen icon and all recent fixes).
