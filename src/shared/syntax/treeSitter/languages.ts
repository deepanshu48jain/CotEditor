/**
 * CotEditor syntax name -> tree-sitter grammar module (the `tree-sitter-
 * <module>.wasm` file in resources/tree-sitter/). Syntaxes not listed here
 * keep the regex highlighting engine — it remains the universal fallback.
 */
export const TREE_SITTER_LANGUAGES: Record<string, string> = {
  C: 'c',
  'C++': 'cpp',
  'C#': 'c_sharp',
  CSS: 'css',
  Dart: 'dart',
  Go: 'go',
  HTML: 'html',
  Java: 'java',
  JavaScript: 'javascript',
  JSON: 'json',
  Kotlin: 'kotlin',
  LaTeX: 'latex',
  Lua: 'lua',
  Makefile: 'make',
  Markdown: 'markdown',
  PHP: 'php',
  Python: 'python',
  Ruby: 'ruby',
  Rust: 'rust',
  Scala: 'scala',
  'Shell Script': 'bash',
  Swift: 'swift',
  TOML: 'toml',
  TypeScript: 'typescript',
  YAML: 'yaml',
}

/**
 * Grammars whose highlighting needs a second, injected grammar: the host
 * grammar parses the document structure and the injected one re-parses the
 * content of `hostTypes` nodes (tree-sitter-markdown splits block and inline
 * syntax into two grammars). Hosts directly inside `excludeParents` are
 * skipped — e.g. heading content, which the block classifier already colors
 * whole (matching the bundled regex syntax).
 */
export interface TreeSitterInjection {
  /** grammar module re-parsing the host nodes' text */
  module: string
  /** node types whose text gets re-parsed */
  hostTypes: string[]
  /** parent node types whose hosts are skipped */
  excludeParents: string[]
}

export const TREE_SITTER_INJECTIONS: Record<string, TreeSitterInjection> = {
  markdown: {
    module: 'markdown_inline',
    hostTypes: ['inline'],
    excludeParents: ['atx_heading', 'setext_heading'],
  },
}

/**
 * Modules NOT in the prebuilt `tree-sitter-wasms` npm package: these are
 * compiled from pinned grammar sources by scripts/build-tree-sitter-extra.ts
 * (Docker + emscripten). Their WASMs are committed in resources/tree-sitter/.
 */
export const SELF_BUILT_MODULES = new Set(['latex', 'make', 'markdown', 'markdown_inline'])

/**
 * Modules with a bundled `outline.scm` query (resources/tree-sitter/queries/),
 * ported from upstream's Packages/Syntax SyntaxParsers/Queries. For these the
 * jump-bar outline comes from the parse tree; everything else (and any
 * tree-sitter failure) falls back to the regex outline extractor. Upstream's
 * SQL query is not ported — no SQL grammar is bundled here.
 */
export const TREE_SITTER_OUTLINE_MODULES = new Set([
  'bash',
  'c',
  'cpp',
  'c_sharp',
  'css',
  'go',
  'html',
  'java',
  'javascript',
  'kotlin',
  'latex',
  'lua',
  'make',
  'markdown',
  'php',
  'python',
  'ruby',
  'rust',
  'scala',
  'swift',
  'typescript',
])

/** the grammar module for a syntax name, or null when regex should be used */
export function treeSitterModuleFor(syntaxName: string | null): string | null {
  if (syntaxName === null) return null
  return TREE_SITTER_LANGUAGES[syntaxName] ?? null
}
