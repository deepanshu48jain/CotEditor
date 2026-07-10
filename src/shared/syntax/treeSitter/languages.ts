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
  Lua: 'lua',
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

/** the grammar module for a syntax name, or null when regex should be used */
export function treeSitterModuleFor(syntaxName: string | null): string | null {
  if (syntaxName === null) return null
  return TREE_SITTER_LANGUAGES[syntaxName] ?? null
}
