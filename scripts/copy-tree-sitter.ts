/**
 * Copies the tree-sitter runtime and the grammar WASMs used by the app from
 * node_modules into resources/tree-sitter/ (bundled via extraResources).
 *
 * Usage: tsx scripts/copy-tree-sitter.ts
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { TREE_SITTER_LANGUAGES } from '../src/shared/syntax/treeSitter/languages'

const projectRoot = resolve(__dirname, '..')
const outDir = join(projectRoot, 'resources', 'tree-sitter')
mkdirSync(outDir, { recursive: true })

// the core engine (0.20.x ships tree-sitter.wasm)
const core = join(projectRoot, 'node_modules', 'web-tree-sitter', 'tree-sitter.wasm')
copyFileSync(core, join(outDir, 'tree-sitter.wasm'))

// one grammar per mapped language
const grammarDir = join(projectRoot, 'node_modules', 'tree-sitter-wasms', 'out')
const modules = [...new Set(Object.values(TREE_SITTER_LANGUAGES))]
let copied = 0
for (const module of modules) {
  const source = join(grammarDir, `tree-sitter-${module}.wasm`)
  if (!existsSync(source)) {
    console.warn(`missing grammar: ${module}`)
    continue
  }
  copyFileSync(source, join(outDir, `tree-sitter-${module}.wasm`))
  copied++
}

console.log(`Copied tree-sitter core + ${copied}/${modules.length} grammars -> ${outDir}`)
