/**
 * Copies the tree-sitter runtime and the grammar WASMs used by the app from
 * node_modules into resources/tree-sitter/ (bundled via extraResources).
 *
 * Usage: tsx scripts/copy-tree-sitter.ts
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SELF_BUILT_MODULES, TREE_SITTER_LANGUAGES } from '../src/shared/syntax/treeSitter/languages'

const projectRoot = resolve(__dirname, '..')
const outDir = join(projectRoot, 'resources', 'tree-sitter')
mkdirSync(outDir, { recursive: true })

// the core engine (0.20.x ships tree-sitter.wasm)
const core = join(projectRoot, 'node_modules', 'web-tree-sitter', 'tree-sitter.wasm')
copyFileSync(core, join(outDir, 'tree-sitter.wasm'))

// one grammar per mapped language; self-built ones (latex/make/markdown…) are
// compiled by scripts/build-tree-sitter-extra.ts and already live in outDir
const grammarDir = join(projectRoot, 'node_modules', 'tree-sitter-wasms', 'out')
const modules = [...new Set(Object.values(TREE_SITTER_LANGUAGES))]
let copied = 0
let selfBuilt = 0
for (const module of modules) {
  if (SELF_BUILT_MODULES.has(module)) {
    if (!existsSync(join(outDir, `tree-sitter-${module}.wasm`)))
      console.warn(`self-built grammar missing (run resources:treesitter:extra): ${module}`)
    else selfBuilt++
    continue
  }
  const source = join(grammarDir, `tree-sitter-${module}.wasm`)
  if (!existsSync(source)) {
    console.warn(`missing grammar: ${module}`)
    continue
  }
  copyFileSync(source, join(outDir, `tree-sitter-${module}.wasm`))
  copied++
}

console.log(
  `Copied tree-sitter core + ${copied} prebuilt grammars (${selfBuilt} self-built present) -> ${outDir}`,
)
